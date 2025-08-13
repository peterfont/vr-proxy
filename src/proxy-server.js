const http = require('http');
const https = require('https');
const httpProxy = require('http-proxy');
const fs = require('fs');
const path = require('path');
const net = require('net');
const url = require('url');
const ws = require('ws');
const CONFIG = require('./config');

// 修改导入方式
const { SocksProxyAgent } = require('socks-proxy-agent');
const { HttpProxyAgent } = require('http-proxy-agent');
const { HttpsProxyAgent } = require('https-proxy-agent');

// 创建代理服务器
function createProxyServer(options = {}) {
  const httpPort = options.httpPort || CONFIG.httpPort;
  const httpsPort = options.httpsPort || CONFIG.httpsPort;
  
  // 状态追踪
  const stats = {
    startTime: Date.now(),
    httpRequests: 0,
    httpsRequests: 0,
    wsConnections: 0,
    activeConnections: 0,
    errors: [],
    bandwidthUsed: 0
  };
  
  // 获取SSL证书
  const getCertificates = () => {
    try {
      return {
        key: fs.readFileSync(path.join(__dirname, '../certs/server.key')),
        cert: fs.readFileSync(path.join(__dirname, '../certs/server.crt'))
      };
    } catch (e) {
      console.error('无法读取SSL证书：', e.message);
      return null;
    }
  };
  
  // 创建代理实例
  const proxy = httpProxy.createProxyServer({
    xfwd: true
  });
  
  // 错误处理
  proxy.on('error', (err, req, res) => {
    console.error('代理错误:', err);
    stats.errors.push({
      time: Date.now(),
      error: err.message
    });
    
    if (res && res.writeHead) {
      res.writeHead(500, {
        'Content-Type': 'text/plain'
      });
      res.end('代理错误: ' + err.message);
    }
  });
  
  // 创建HTTP服务器
  const httpServer = http.createServer((req, res) => {
    stats.httpRequests++;
    stats.activeConnections++;
    
    // 请求处理
    const parsedUrl = url.parse(req.url);
    
    // 监控流量
    let bytesSent = 0;
    const oldWrite = res.write;
    res.write = function(data) {
      bytesSent += Buffer.byteLength(data);
      stats.bandwidthUsed += Buffer.byteLength(data);
      return oldWrite.apply(this, arguments);
    };
    
    res.on('finish', () => {
      stats.activeConnections--;
    });
    
    // 在转发请求前检查上游代理配置
    if (CONFIG.upstreamProxy && CONFIG.upstreamProxy.enabled && CONFIG.upstreamProxy.http) {
      const upstreamConfig = CONFIG.upstreamProxy.http;
      
      // 创建适当的代理Agent
      let agent;
      try {
        if (upstreamConfig.protocol === 'socks5' || upstreamConfig.protocol === 'socks') {
          // Shadowsocks使用SOCKS5
          const socksOptions = {
            hostname: upstreamConfig.host,
            port: upstreamConfig.port
          };
          agent = new SocksProxyAgent(socksOptions);
          console.log(`使用SOCKS5上游代理: ${upstreamConfig.host}:${upstreamConfig.port}`);
        } else if (upstreamConfig.protocol === 'http') {
          // HTTP代理
          const httpOptions = {
            host: upstreamConfig.host,
            port: upstreamConfig.port
          };
          agent = new HttpProxyAgent(httpOptions);
          console.log(`使用HTTP上游代理: ${upstreamConfig.host}:${upstreamConfig.port}`);
        }
        
        // 设置代理Agent
        options.agent = agent;
      } catch (error) {
        console.error('创建代理Agent时出错:', error);
      }
    }
    
    // 代理转发
    proxy.web(req, res, {
      target: req.url,
      changeOrigin: true,
      autoRewrite: true,
      agent: options.agent
    });
  });
  
  // 处理CONNECT请求 (用于HTTPS隧道)
  httpServer.on('connect', (req, socket, head) => {
    stats.httpsRequests++;
    stats.activeConnections++;
    
    const parsedUrl = url.parse('https://' + req.url);
    
    const srvSocket = net.connect(parsedUrl.port || 443, parsedUrl.hostname, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n' +
                  'Proxy-agent: VR-Proxy\r\n' +
                  '\r\n');
      
      srvSocket.pipe(socket);
      socket.pipe(srvSocket);
    });
    
    srvSocket.on('error', (err) => {
      console.error('HTTPS目标错误:', err);
      stats.errors.push({
        time: Date.now(),
        error: `HTTPS连接错误: ${err.message}`
      });
      socket.end();
    });
    
    socket.on('close', () => {
      stats.activeConnections--;
      srvSocket.end();
    });
    
    socket.on('error', (err) => {
      console.error('HTTPS客户端错误:', err);
      srvSocket.end();
    });
  });
  
  // 创建HTTPS服务器 (如果证书可用)
  let httpsServer = null;
  const certificates = getCertificates();
  
  if (certificates) {
    httpsServer = https.createServer(certificates, (req, res) => {
      stats.httpsRequests++;
      stats.activeConnections++;
      
      // 监控流量
      let bytesSent = 0;
      const oldWrite = res.write;
      res.write = function(data) {
        bytesSent += Buffer.byteLength(data);
        stats.bandwidthUsed += Buffer.byteLength(data);
        return oldWrite.apply(this, arguments);
      };
      
      res.on('finish', () => {
        stats.activeConnections--;
      });
      
      // 检查上游代理配置
      if (CONFIG.upstreamProxy && CONFIG.upstreamProxy.enabled && CONFIG.upstreamProxy.https) {
        const upstreamConfig = CONFIG.upstreamProxy.https;
        
        // 创建适当的代理Agent
        let agent;
        if (upstreamConfig.protocol === 'socks5' || upstreamConfig.protocol === 'socks') {
          const socksOptions = `socks5://${upstreamConfig.host}:${upstreamConfig.port}`;
          agent = new SocksProxyAgent(socksOptions);
        } else if (upstreamConfig.protocol === 'http') {
          const httpsOptions = `http://${upstreamConfig.host}:${upstreamConfig.port}`;
          agent = new HttpsProxyAgent(httpsOptions);
        }
        
        // 设置代理Agent
        options.agent = agent;
      }
      
      // 代理转发
      proxy.web(req, res, {
        target: req.url,
        changeOrigin: true,
        secure: false,
        agent: options.agent
      });
    });
    
    // WebSocket支持
    httpsServer.on('upgrade', (req, socket, head) => {
      stats.wsConnections++;
      proxy.ws(req, socket, head, {
        target: req.url,
        changeOrigin: true
      });
    });
  }
  
  // 公开API
  return {
    start: () => {
      return new Promise((resolve, reject) => {
        try {
          httpServer.listen(httpPort, () => {
            console.log(`HTTP代理服务器运行在端口 ${httpPort}`);
            
            if (httpsServer) {
              httpsServer.listen(httpsPort, () => {
                console.log(`HTTPS代理服务器运行在端口 ${httpsPort}`);
                resolve();
              });
            } else {
              console.warn('HTTPS服务器未启动 - 缺少证书');
              resolve();
            }
          });
        } catch (error) {
          reject(error);
        }
      });
    },
    
    stop: () => {
      httpServer.close();
      if (httpsServer) {
        httpsServer.close();
      }
    },
    
    getStatus: () => {
      return {
        ...stats,
        uptime: Date.now() - stats.startTime,
        certificates: !!certificates
      };
    }
  };
}

module.exports = { createProxyServer };