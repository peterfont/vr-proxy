const dgram = require('dgram');
const os = require('os');
const ip = require('ip');
const CONFIG = require('./config'); // 添加这行导入

function createUDPProxy(options = {}) {
  const port = options.port || 8200;
  const server = dgram.createSocket('udp4');
  
  // 客户端映射: 客户端ID -> 目标信息
  const clientMappings = new Map();
  
  // 目标Socket缓存
  const targetSockets = new Map();
  
  // 活跃连接的最后活动时间
  const lastActive = new Map();
  
  // 统计信息
  const stats = {
    startTime: Date.now(),
    bytesIn: 0,
    bytesOut: 0,
    packetsIn: 0,
    packetsOut: 0,
    activeConnections: 0,
    clients: new Map(),
  };
  
  // 定期清理不活跃的连接
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    const expiredTime = now - 60000; // 1分钟超时
    
    for (const [clientId, lastTime] of lastActive.entries()) {
      if (lastTime < expiredTime) {
        console.log(`清理不活跃的连接: ${clientId}`);
        clientMappings.delete(clientId);
        lastActive.delete(clientId);
        stats.activeConnections = Math.max(0, stats.activeConnections - 1);
      }
    }
  }, 30000); // 每30秒清理一次

  // 判断是否可能是VR设备特有格式
  function detectVRPacketFormat(msg) {
    // Oculus UDP包特征检测
    if (msg.length >= 20) {
      // 检查Oculus协议特征
      // 1. 检查常见的Oculus握手包格式
      if (msg.readUInt32BE(0) === 0x0000000C && 
          msg.readUInt32BE(4) === 0x00000000) {
        return {
          type: 'oculus',
          targetIp: '157.240.8.35',  // Oculus服务器IP
          targetPort: 3478           // Oculus服务器端口
        };
      }
      
      // 2. 检查另一种Oculus协议
      if (msg[0] === 0x01 && msg[1] === 0x00 && 
          msg[2] === 0x00 && msg[3] === 0x00) {
        return {
          type: 'oculus-alt',
          targetIp: '31.13.72.9',  // 另一个Meta服务器
          targetPort: 3478
        };
      }
    }
    
    // 检查STUN协议格式(VR设备常用)
    if (msg.length >= 20) {
      // STUN消息以两个0位开始，消息类型接下来
      const firstByte = msg[0];
      if ((firstByte & 0xC0) === 0) { // 首两位是0
        const messageType = (firstByte & 0x3F) << 8 | msg[1];
        // STUN Binding请求类型是0x0001
        if (messageType === 0x0001 || messageType === 0x0101) {
          return {
            type: 'stun',
            targetIp: '142.250.186.95', // Google STUN服务器
            targetPort: 19302
          };
        }
      }
    }
    
    // 检查可能的WebRTC流媒体
    if (msg.length >= 12 && (msg[0] & 0x80) === 0x80) {
      return {
        type: 'webrtc',
        targetIp: '157.240.8.35',
        targetPort: 19305
      };
    }
    
    return null;
  }
  
  // 解析包含目标地址的第一个包
  function parseDestination(msg) {
    try {
      // 标准格式：前4个字节是IP，接下来2个字节是端口
      if (msg.length >= 6) {
        const ip = `${msg[0]}.${msg[1]}.${msg[2]}.${msg[3]}`;
        const port = (msg[4] << 8) + msg[5];
        
        // 验证IP和端口合法性
        if (isValidIp(ip) && port > 0 && port < 65536) {
          return { ip, port, format: 'standard' };
        }
      }
      
      // 尝试其他格式
      // VR设备特殊格式检测
      const vrFormat = detectVRPacketFormat(msg);
      if (vrFormat) {
        return { 
          ip: vrFormat.targetIp, 
          port: vrFormat.targetPort, 
          format: vrFormat.type 
        };
      }
      
      // 默认返回VR设备常用目标
      return { 
        ip: '157.240.8.35', // Meta服务器
        port: 3478,
        format: 'default'
      };
    } catch (e) {
      console.error('解析目标地址出错:', e);
      return null;
    }
  }
  
  // 判断IP是否有效
  function isValidIp(ip) {
    return /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) &&
           ip.split('.').every(part => parseInt(part) >= 0 && parseInt(part) <= 255) &&
           ip !== '0.0.0.0' &&
           !ip.startsWith('127.');
  }

  // 设置消息处理函数
  server.on('message', (msg, rinfo) => {
    stats.packetsIn++;
    stats.bytesIn += msg.length;
    
    // 详细记录所有收到的UDP数据包(仅开发阶段使用，生产环境请注释掉)
    console.log(`收到来自 ${rinfo.address}:${rinfo.port} 的UDP数据包，长度: ${msg.length}`);
    
    try {
      // 创建客户端标识符
      const clientId = `${rinfo.address}:${rinfo.port}`;
      
      // 检查这个客户端是否已经有一个映射
      if (!clientMappings.has(clientId)) {
        // 解析目标地址
        const destination = parseDestination(msg);
        
        if (destination) {
          const { ip: targetIp, port: targetPort, format } = destination;
          
          console.log(`新连接: ${clientId} -> ${targetIp}:${targetPort} (${format}格式)`);
          
          // 为此客户端创建映射
          const targetKey = `${targetIp}:${targetPort}`;
          clientMappings.set(clientId, { targetIp, targetPort, targetKey, format });
          
          // 增加活跃连接计数
          stats.activeConnections++;
          
          // 记录客户端信息
          stats.clients.set(clientId, {
            ip: rinfo.address,
            port: rinfo.port,
            firstSeen: Date.now(),
            lastSeen: Date.now(),
            bytesSent: 0,
            bytesReceived: msg.length,
            target: `${targetIp}:${targetPort}`,
            format
          });
        } else {
          console.error(`无法确定目标地址，丢弃数据包`);
          return;
        }
      }
      
      // 获取该客户端的映射信息
      const mapping = clientMappings.get(clientId);
      const targetKey = mapping.targetKey;
      
      // 更新客户端的最后活动时间
      lastActive.set(clientId, Date.now());
      
      // 更新客户端信息
      if (stats.clients.has(clientId)) {
        const client = stats.clients.get(clientId);
        client.lastSeen = Date.now();
        client.bytesReceived += msg.length;
      }
      
      // 寻找或创建到目标的socket
      let targetSocket;
      if (targetSockets.has(targetKey)) {
        targetSocket = targetSockets.get(targetKey);
      } else {
        targetSocket = dgram.createSocket('udp4');
        
        // 处理来自目标的响应
        targetSocket.on('message', (response, targetRinfo) => {
          // 查找哪些客户端映射到了这个目标
          for (const [cId, m] of clientMappings.entries()) {
            if (m.targetKey === targetKey) {
              // 找到了映射到这个目标的客户端
              const [cIp, cPort] = cId.split(':');
              
              // 更新统计信息
              if (stats.clients.has(cId)) {
                const client = stats.clients.get(cId);
                client.bytesSent += response.length;
              }
              
              stats.packetsOut++;
              stats.bytesOut += response.length;
              
              // 向客户端发送响应
              server.send(response, 0, response.length, parseInt(cPort), cIp, (err) => {
                if (err) {
                  console.error(`向客户端 ${cId} 发送响应时出错:`, err);
                }
              });
            }
          }
        });
        
        // 处理错误
        targetSocket.on('error', (err) => {
          console.error(`与目标 ${mapping.targetIp}:${mapping.targetPort} 通信时出错:`, err);
        });
        
        // 存储socket以供复用
        targetSockets.set(targetKey, targetSocket);
      }
      
      // 根据协议格式决定如何转发数据
      let dataToSend;
      
      if (mapping.format === 'standard' && msg.length >= 6) {
        // 标准格式：去掉前6个字节的目标信息
        dataToSend = msg.slice(6);
      } else {
        // VR专有格式或者未知格式：保持原样转发
        dataToSend = msg;
      }
      
      // 发送数据到目标
      targetSocket.send(dataToSend, 0, dataToSend.length, mapping.targetPort, mapping.targetIp, (err) => {
        if (err) {
          console.error(`向目标 ${mapping.targetIp}:${mapping.targetPort} 发送数据时出错:`, err);
        }
      });
      
    } catch (error) {
      console.error('处理UDP消息时出错:', error);
    }
  });
  
  // 处理错误
  server.on('error', (err) => {
    console.error('UDP代理服务器错误:', err);
  });
  
  // 公开API
  return {
    start: () => {
      return new Promise((resolve, reject) => {
        server.bind(port, () => {
          console.log(`UDP代理服务器运行在端口 ${port}`);
          stats.startTime = Date.now();
          resolve(true);
        });
        
        server.on('error', (err) => {
          reject(err);
        });
      });
    },
    
    stop: () => {
      clearInterval(cleanupInterval);
      server.close();
      
      // 关闭所有目标sockets
      for (const socket of targetSockets.values()) {
        socket.close();
      }
    },
    
    getStatus: () => {
      return {
        ...stats,
        uptime: Date.now() - stats.startTime,
        activeConnections: stats.activeConnections,
        clients: Array.from(stats.clients.values())
      };
    }
  };
}

module.exports = { createUDPProxy };