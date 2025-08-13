const path = require('path');
const os = require('os');
const fs = require('fs');

// 默认配置文件路径
const defaultConfigPath = path.join(os.homedir(), '.vr-proxy', 'config.json');

// 确保配置目录存在
const configDir = path.dirname(defaultConfigPath);
if (!fs.existsSync(configDir)) {
  fs.mkdirSync(configDir, { recursive: true });
}

// 默认配置
const defaultConfig = {
  httpPort: 8080,
  httpsPort: 8443,
  udpPort: 8200,
  configPath: defaultConfigPath,
  logLevel: 'info',
  optimization: {
    enableLatencyOptimization: true,
    enableBandwidthOptimization: true,
    connectionPoolSize: 10,
    tcpKeepAlive: true,
    udpTimeout: 60000
  },
  rules: [
    {
      urlPattern: '.*oculus.*',
      optimization: 'low-latency'
    },
    {
      urlPattern: '.*meta.*',
      optimization: 'high-bandwidth'
    }
  ],
  // 添加上游代理配置
  upstreamProxy: {
    enabled: true,
    http: {
      host: '127.0.0.1',
      port: 8119,  // Shadowsocks默认本地端口，请根据实际配置调整
      protocol: 'socks5'  // Shadowsocks使用SOCKS5协议
    },
    https: {
      host: '127.0.0.1',
      port: 8119,  // Shadowsocks默认本地端口
      protocol: 'socks5'
    },
    // UDP流量也需要转发，但Shadowsocks支持情况不同
    udp: {
      enabled: true,
      host: '127.0.0.1',
      port: 8119
    }
  }
};

// 加载现有配置或创建新配置
let config;

try {
  if (fs.existsSync(defaultConfigPath)) {
    const fileConfig = JSON.parse(fs.readFileSync(defaultConfigPath, 'utf8'));
    config = { ...defaultConfig, ...fileConfig };
  } else {
    config = defaultConfig;
    fs.writeFileSync(defaultConfigPath, JSON.stringify(config, null, 2));
  }
} catch (error) {
  console.error('加载配置文件出错:', error);
  config = defaultConfig;
}

module.exports = config;