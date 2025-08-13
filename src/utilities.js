const fs = require('fs');
const path = require('path');
const selfsigned = require('selfsigned');
const { exec } = require('child_process');
const nodeDNSSD = require('node-dns-sd');
const { networkInterfaces } = require('os');
const child_process = require('child_process');
const ip = require('ip');

// 创建证书（如果需要）
async function createCertificateIfNeeded() {
  const certPath = path.join(__dirname, '../certs/server.crt');
  const keyPath = path.join(__dirname, '../certs/server.key');
  
  // 检查证书是否存在
  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    console.log('正在生成自签名证书...');
    
    // 创建certs目录（如果不存在）
    if (!fs.existsSync(path.join(__dirname, '../certs'))) {
      fs.mkdirSync(path.join(__dirname, '../certs'));
    }
    
    // 生成自签名证书
    const attrs = [{ name: 'commonName', value: 'vr-proxy.local' }];
    const pems = selfsigned.generate(attrs, { days: 365 });
    
    // 保存证书
    fs.writeFileSync(keyPath, pems.private);
    fs.writeFileSync(certPath, pems.cert);
    
    console.log('自签名证书已生成');
  }
}

// 增强版检测VR设备函数
async function detectVRDevices() {
  console.log('正在使用多种方法检测VR设备...');
  
  try {
    // 获取本地网络信息
    const localIp = ip.address();
    const subnet = localIp.substring(0, localIp.lastIndexOf('.')) + '.';
    
    let devices = [];
    
    // 方法1: 使用node-dns-sd检测
    try {
      console.log('尝试使用mDNS检测设备...');
      const dnssdDevices = await nodeDNSSD.discover({
        name: '_oculus._tcp.local',  // Oculus服务名称
        timeout: 5000 // 超时时间
      });
      
      dnssdDevices.forEach(device => {
        devices.push({
          name: device.name || 'Oculus 设备',
          ip: device.address,
          type: 'VR',
          mac: device.address,
          source: 'mDNS'
        });
      });
      
      console.log(`通过mDNS发现了 ${dnssdDevices.length} 个设备`);
    } catch (err) {
      console.warn('mDNS探测错误:', err.message);
    }
    
    // 方法2: ARP扫描
    try {
      console.log('正在执行ARP扫描...');
      const platform = process.platform;
      let arpOutput = '';
      
      if (platform === 'win32') {
        // Windows
        arpOutput = child_process.execSync('arp -a').toString();
      } else if (platform === 'darwin' || platform === 'linux') {
        // macOS 或 Linux
        arpOutput = child_process.execSync('arp -an').toString();
      } else {
        throw new Error(`不支持的操作系统: ${platform}`);
      }
      
      // 解析ARP输出
      const lines = arpOutput.split('\n');
      const arpDevices = [];
      
      // 正则表达式适配不同系统的ARP输出格式
      const ipRegex = /(\d+\.\d+\.\d+\.\d+)/;
      const macRegex = /([0-9A-Fa-f]{1,2}[:-][0-9A-Fa-f]{1,2}[:-][0-9A-Fa-f]{1,2}[:-][0-9A-Fa-f]{1,2}[:-][0-9A-Fa-f]{1,2}[:-][0-9A-Fa-f]{1,2})/;
      
      for (const line of lines) {
        const ipMatch = line.match(ipRegex);
        const macMatch = line.match(macRegex);
        
        if (ipMatch && macMatch) {
          const deviceIp = ipMatch[1];
          const mac = macMatch[1].toUpperCase();
          
          // 检查是否在同一子网
          if (deviceIp.startsWith(subnet)) {
            // 检查Mac地址是否匹配VR设备制造商
            // Oculus/Meta设备的MAC前缀
            const vrManufacturerPrefixes = [
              '74:C2:46', // Meta/Oculus
              '28:FB:D3', // Meta/Oculus
              '64:5D:F4', // Meta/Oculus
              'D4:7C:44', // Meta/Oculus 
              'AC:ED:5C', // Meta/Oculus
              'F4:8C:50', // 另一种可能的HTC Vive
              '84:C5:A6'  // Sony (PSVR)
            ];
            
            const isVRDevice = vrManufacturerPrefixes.some(prefix => 
              mac.replace(/[:-]/g, '').startsWith(prefix.replace(/:/g, ''))
            );
            
            if (isVRDevice) {
              arpDevices.push({
                name: `VR设备(${getManufacturerFromMac(mac)})`,
                ip: deviceIp,
                mac: mac,
                type: 'VR',
                source: 'ARP'
              });
            }
          }
        }
      }
      
      // 合并结果
      arpDevices.forEach(device => {
        // 避免重复
        if (!devices.some(d => d.ip === device.ip)) {
          devices.push(device);
        }
      });
      
      console.log(`通过ARP发现了 ${arpDevices.length} 个可能的VR设备`);
    } catch (err) {
      console.warn('ARP扫描错误:', err.message);
    }
    
    // 方法3: 直接扫描常用端口
    try {
      console.log('正在扫描常用VR设备端口...');
      const potentialVRPorts = [3891, 7668, 8080, 9000, 9001, 9943, 44400, 44401];
      
      // 构建要扫描的IP列表：重点扫描整个子网
      const scanTargets = [];
      
      // 只扫描最后一部分是1-254的地址
      for (let i = 1; i < 255; i++) {
        scanTargets.push(`${subnet}${i}`);
      }
      
      // 这里为了效率，只在主机扫描检测
      const hostScanResults = await scanHostsAndPorts(scanTargets, potentialVRPorts);
      console.log(`端口扫描发现了 ${hostScanResults.length} 个可能的设备`);
      
      hostScanResults.forEach(result => {
        if (!devices.some(d => d.ip === result.ip)) {
          devices.push({
            name: `未知VR设备`,
            ip: result.ip,
            type: 'Unknown VR',
            ports: result.openPorts,
            source: 'PortScan'
          });
        }
      });
    } catch (err) {
      console.warn('端口扫描错误:', err.message);
    }
    
    // 去除重复设备
    const uniqueDevices = [];
    const ips = new Set();
    
    for (const device of devices) {
      if (!ips.has(device.ip)) {
        ips.add(device.ip);
        uniqueDevices.push(device);
      }
    }
    
    return uniqueDevices;
  } catch (error) {
    console.error('检测VR设备出错:', error);
    return [];
  }
}

// 获取MAC地址对应的制造商
function getManufacturerFromMac(mac) {
  const prefix = mac.substring(0, 8).toUpperCase();
  
  const manufacturers = {
    '74:C2:46': 'Meta/Oculus',
    '28:FB:D3': 'Meta/Oculus',
    '64:5D:F4': 'Meta/Oculus',
    'D4:7C:44': 'Meta/Oculus',
    'AC:ED:5C': 'Meta/Oculus',
    'F4:8C:50': 'HTC Vive',
    '84:C5:A6': 'Sony PSVR'
  };
  
  for (const [key, value] of Object.entries(manufacturers)) {
    if (prefix.startsWith(key.replace(/:/g, ''))) {
      return value;
    }
  }
  
  return 'Unknown VR';
}

// 扫描主机和端口
async function scanHostsAndPorts(hosts, ports) {
  const results = [];
  
  // 简单实现的端口扫描
  async function checkPort(host, port) {
    return new Promise(resolve => {
      const socket = require('net').createConnection(port, host);
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve(false);
      }, 300); // 快速超时
      
      socket.on('connect', () => {
        clearTimeout(timeout);
        socket.destroy();
        resolve(true);
      });
      
      socket.on('error', () => {
        clearTimeout(timeout);
        resolve(false);
      });
    });
  }
  
  // 限制并发请求数量
  const concurrency = 10;
  let activeHosts = 0;
  let hostIndex = 0;
  
  // 创建可用主机列表
  while (hostIndex < hosts.length) {
    if (activeHosts >= concurrency) {
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    
    activeHosts++;
    
    const host = hosts[hostIndex++];
    scanHost(host).then(() => {
      activeHosts--;
    });
  }
  
  // 等待所有扫描完成
  while (activeHosts > 0) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  async function scanHost(host) {
    const openPorts = [];
    
    for (const port of ports) {
      const isOpen = await checkPort(host, port);
      if (isOpen) {
        openPorts.push(port);
      }
    }
    
    if (openPorts.length > 0) {
      results.push({
        ip: host,
        openPorts
      });
    }
  }
  
  return results;
}

// 在现有代码后添加网络诊断功能
async function diagnosePotentialNetworkIssues() {
  const results = {
    networkInterfaces: [],
    firewallStatus: 'unknown',
    multicastSupport: false,
    possibleIsolation: false,
    recommendations: []
  };
  
  try {
    // 检查网络接口
    const interfaces = networkInterfaces();
    for (const [name, nets] of Object.entries(interfaces)) {
      for (const net of nets) {
        if (!net.internal && net.family === 'IPv4') {
          results.networkInterfaces.push({
            name,
            address: net.address,
            netmask: net.netmask,
            mac: net.mac
          });
        }
      }
    }
    
    // 没有可用的网络接口
    if (results.networkInterfaces.length === 0) {
      results.recommendations.push('没有发现可用的网络接口。请确保您已连接到网络。');
      results.possibleIsolation = true;
    }
    
    // 检查防火墙状态
    const platform = process.platform;
    if (platform === 'win32') {
      try {
        const firewallOutput = child_process.execSync('netsh advfirewall show allprofiles').toString();
        if (firewallOutput.includes('ON')) {
          results.firewallStatus = 'enabled';
          results.recommendations.push('Windows防火墙已启用，可能阻止了设备发现。尝试临时禁用防火墙或添加例外。');
        } else {
          results.firewallStatus = 'disabled';
        }
      } catch (err) {
        console.warn('无法检查Windows防火墙状态:', err.message);
      }
    } else if (platform === 'darwin') {
      try {
        const firewallOutput = child_process.execSync('defaults read /Library/Preferences/com.apple.alf globalstate').toString();
        if (firewallOutput.includes('1')) {
          results.firewallStatus = 'enabled';
          results.recommendations.push('macOS防火墙已启用，可能阻止了设备发现。尝试在系统偏好设置中临时禁用防火墙。');
        } else {
          results.firewallStatus = 'disabled';
        }
      } catch (err) {
        console.warn('无法检查macOS防火墙状态:', err.message);
      }
    }
    
    // 检查是否能接收多播数据包（mDNS依赖于此）
    try {
      const dgram = require('dgram');
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      
      await new Promise((resolve, reject) => {
        socket.on('error', reject);
        
        socket.bind(5353, () => {
          try {
            socket.addMembership('224.0.0.251');
            results.multicastSupport = true;
            resolve();
          } catch (err) {
            results.recommendations.push('无法添加多播成员资格。mDNS发现可能不起作用。');
            resolve();
          } finally {
            socket.close();
          }
        });
        
        // 设置超时
        setTimeout(() => {
          try {
            socket.close();
          } catch (e) {}
          resolve();
        }, 1000);
      });
    } catch (err) {
      results.recommendations.push(`测试多播时出错: ${err.message}`);
    }
    
    // 添加一般建议
    results.recommendations.push('确保VR设备和运行此工具的电脑在同一个网络中，且没有网络隔离。');
    results.recommendations.push('部分路由器可能阻止局域网设备之间的通信，检查路由器设置中是否启用了AP隔离。');
    results.recommendations.push('如果使用手机热点，可能默认启用了AP隔离，无法发现设备。');
    
    return results;
  } catch (error) {
    console.error('网络诊断出错:', error);
    results.recommendations.push(`诊断过程出错: ${error.message}`);
    return results;
  }
}

// 导出新函数
module.exports = {
  createCertificateIfNeeded,
  detectVRDevices,
  diagnosePotentialNetworkIssues
};