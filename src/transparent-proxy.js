const dgram = require('dgram');
const net = require('net');
const arp = require('node-arp');
const ip = require('ip');
const os = require('os');
const pcap = require('pcap');
const { detectVRDevices } = require('./utilities');
const { createUDPProxy } = require('./udp-proxy');

function createTransparentProxy(options = {}) {
  // 配置项
  const config = {
    autoDetect: true,            // 自动检测VR设备
    enableArpSpoof: false,       // 是否启用ARP欺骗
    targetDevices: [],           // 目标设备列表
    dnsInterception: true,       // 是否启用DNS拦截
    forwardDNS: '8.8.8.8',       // 转发DNS
    gatewayIP: null,             // 本地网关IP
    udpRedirectPort: options.udpPort || 8200, // UDP重定向端口
    ...options
  };

  let arpSpoofInterval = null;
  let dnsServer = null;
  let interfaceName = null;
  let localIp = null;
  let localMac = null;
  let isRunning = false;
  let detectedDevices = [];
  
  // 状态信息
  const stats = {
    startTime: 0,
    redirectedPackets: 0,
    activeDevices: 0,
    errors: []
  };
  
  // 查找网络接口
  function findNetworkInterface() {
    const interfaces = os.networkInterfaces();
    for (const [name, nets] of Object.entries(interfaces)) {
      for (const net of nets) {
        // 跳过内部回环接口和非IPv4接口
        if (!net.internal && net.family === 'IPv4') {
          return { name, ip: net.address, mac: net.mac };
        }
      }
    }
    throw new Error('无法找到有效的网络接口');
  }
  
  // 自动检测网关
  async function detectGateway() {
    return new Promise((resolve, reject) => {
      const platform = os.platform();
      let cmd = '';
      
      switch (platform) {
        case 'win32':
          cmd = 'netstat -rn | findstr 0.0.0.0';
          break;
        case 'darwin': // macOS
          cmd = 'netstat -rn | grep default';
          break;
        case 'linux':
          cmd = 'ip route | grep default';
          break;
        default:
          reject(new Error(`不支持的操作系统: ${platform}`));
          return;
      }
      
      require('child_process').exec(cmd, (err, stdout) => {
        if (err) {
          reject(new Error(`无法检测网关: ${err.message}`));
          return;
        }
        
        let gatewayIP = null;
        const lines = stdout.split('\n');
        
        if (platform === 'win32') {
          // Windows格式: 0.0.0.0 0.0.0.0 192.168.1.1 ...
          for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 3 && parts[0] === '0.0.0.0') {
              gatewayIP = parts[2];
              break;
            }
          }
        } else if (platform === 'darwin') {
          // macOS格式: default 192.168.1.1 ...
          for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 2 && parts[0] === 'default') {
              gatewayIP = parts[1];
              break;
            }
          }
        } else { // linux
          // Linux格式: default via 192.168.1.1 dev eth0 ...
          for (const line of lines) {
            const match = line.match(/default via (\d+\.\d+\.\d+\.\d+)/);
            if (match) {
              gatewayIP = match[1];
              break;
            }
          }
        }
        
        if (gatewayIP) {
          resolve(gatewayIP);
        } else {
          reject(new Error('无法从路由表识别默认网关'));
        }
      });
    });
  }
  
  // ARP欺骗实现
  function startArpSpoofing() {
    if (!config.enableArpSpoof) return;
    
    console.log('正在启动ARP欺骗...');
    const targetDevices = config.targetDevices.length > 0 ? 
      config.targetDevices : detectedDevices;
    
    if (targetDevices.length === 0) {
      console.warn('未指定目标设备，ARP欺骗将不会启动');
      return;
    }
    
    // 获取网关MAC地址
    arp.getMAC(config.gatewayIP, (err, gatewayMac) => {
      if (err) {
        console.error('获取网关MAC地址失败:', err);
        return;
      }
      
      // 创建发送ARP数据包的函数
      function sendArpPackets() {
        for (const device of targetDevices) {
          if (!device.ip) continue;
          
          // 向设备发送ARP响应，声称我们是网关
          const arpRequest = { 
            op: 'reply', 
            src_ip: config.gatewayIP,
            src_mac: localMac,
            dst_ip: device.ip,
            dst_mac: device.mac || 'ff:ff:ff:ff:ff:ff' // 广播MAC
          };
          
          try {
            // 注：这里需要使用底层库发送原始ARP包
            // 实际代码需要使用如pcap、raw-socket等库
            
            // 这是一个模拟的例子
            console.log(`向设备 ${device.ip} 发送ARP欺骗包`);
            
            // 在实际实现中，您需要使用如下代码：
            /*
            const packetBuffer = createArpPacket(arpRequest);
            pcapSession.inject(packetBuffer);
            */
          } catch (error) {
            console.error(`ARP欺骗错误:`, error);
          }
        }
      }
      
      // 定期发送ARP包
      arpSpoofInterval = setInterval(sendArpPackets, 5000);
      sendArpPackets(); // 立即发送一次
    });
  }
  
  // 启动DNS拦截
  function startDnsInterception() {
    if (!config.dnsInterception) return;
    
    console.log('正在启动DNS拦截...');
    const dns = require('dns2');
    
    // 创建DNS服务器
    dnsServer = dns.createServer({
      udp: true,
      handle: (request, send) => {
        const response = new dns.Packet(request);
        response.header.qr = 1;
        response.header.ra = 1;
        
        for (const question of request.questions) {
          const domain = question.name.toLowerCase();
          
          // 检查是否需要拦截的域名
          if (shouldInterceptDomain(domain)) {
            console.log(`拦截DNS请求: ${domain}`);
            
            // 返回本地代理IP
            response.answers.push({
              name: domain,
              type: dns.Packet.TYPE.A,
              class: dns.Packet.CLASS.IN,
              ttl: 300,
              address: localIp
            });
          } else {
            // 转发到真实DNS服务器
            dns.query({
              questions: [question],
              server: { address: config.forwardDNS, port: 53, type: 'udp' }
            }).then(result => {
              send(result);
            }).catch(err => {
              console.error(`DNS转发错误:`, err);
              send(response);
            });
            return; // 异步处理，这里返回
          }
        }
        
        send(response);
      }
    });
    
    // 启动DNS服务器
    dnsServer.listen({ udp: { port: 53, address: '0.0.0.0' } });
  }
  
  // 判断域名是否需要拦截
  function shouldInterceptDomain(domain) {
    // 您可以根据需要添加需要拦截的域名
    const interceptDomains = [
      'oculus.com',
      'meta.com',
      'facebook.com'
      // 添加更多需要拦截的域名
    ];
    
    return interceptDomains.some(d => domain.includes(d));
  }
  
  // 重定向IP流量
  function setupIpForwarding() {
    const platform = os.platform();
    let cmd = '';
    
    switch (platform) {
      case 'linux':
        // 在Linux上启用IP转发
        cmd = 'sysctl -w net.ipv4.ip_forward=1';
        break;
      case 'darwin': // macOS
        // 在macOS上启用IP转发
        cmd = 'sysctl -w net.inet.ip.forwarding=1';
        break;
      case 'win32':
        // Windows需要以管理员权限运行，并使用不同命令
        cmd = 'netsh interface ipv4 set global forwarding=enabled';
        break;
    }
    
    if (cmd) {
      require('child_process').exec(cmd, (err) => {
        if (err) {
          console.error(`启用IP转发失败: ${err.message}`);
          return;
        }
        console.log('IP转发已启用');
      });
    }
  }
  
  // 启动透明代理
  async function start() {
    console.log('正在启动透明代理...');
    
    try {
      // 获取网络信息
      const netInfo = findNetworkInterface();
      interfaceName = netInfo.name;
      localIp = netInfo.ip;
      localMac = netInfo.mac;
      
      console.log(`使用网络接口: ${interfaceName}, IP: ${localIp}`);
      
      // 检测网关
      if (!config.gatewayIP) {
        config.gatewayIP = await detectGateway();
        console.log(`检测到网关IP: ${config.gatewayIP}`);
      }
      
      // 自动检测设备
      if (config.autoDetect) {
        console.log('正在检测VR设备...');
        detectedDevices = await detectVRDevices();
        console.log(`检测到 ${detectedDevices.length} 台VR设备`);
        
        if (detectedDevices.length > 0) {
          detectedDevices.forEach((device, i) => {
            console.log(`设备 ${i+1}: ${device.name || 'Unknown'} (${device.ip})`);
          });
        }
      }
      
      // 设置IP转发
      setupIpForwarding();
      
      // 启动ARP欺骗
      startArpSpoofing();
      
      // 启动DNS拦截
      startDnsInterception();
      
      // 更新状态
      isRunning = true;
      stats.startTime = Date.now();
      stats.activeDevices = detectedDevices.length;
      
      return true;
    } catch (error) {
      console.error('启动透明代理失败:', error);
      stats.errors.push({
        time: new Date(),
        message: error.message
      });
      return false;
    }
  }
  
  // 停止透明代理
  function stop() {
    console.log('正在停止透明代理...');
    
    // 停止ARP欺骗
    if (arpSpoofInterval) {
      clearInterval(arpSpoofInterval);
      arpSpoofInterval = null;
    }
    
    // 停止DNS拦截
    if (dnsServer) {
      dnsServer.close();
      dnsServer = null;
    }
    
    isRunning = false;
    
    console.log('透明代理已停止');
  }
  
  // 返回API
  return {
    start,
    stop,
    getStatus: () => ({
      running: isRunning,
      ...stats,
      detectedDevices,
      localIp,
      gatewayIp: config.gatewayIP,
      arpSpoofEnabled: config.enableArpSpoof,
      dnsInterceptionEnabled: config.dnsInterception
    }),
    
    setTargetDevices: (devices) => {
      config.targetDevices = devices;
      if (isRunning && config.enableArpSpoof) {
        // 重新启动ARP欺骗
        if (arpSpoofInterval) {
          clearInterval(arpSpoofInterval);
          arpSpoofInterval = null;
        }
        startArpSpoofing();
      }
      return true;
    }
  };
}

module.exports = { createTransparentProxy };