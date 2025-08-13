
# VR眼镜网络代理优化工具

一款专为VR设备设计的网络代理优化工具，支持HTTP、HTTPS和UDP代理转发，能够有效解决VR眼镜（如Oculus Quest）的网络连接限制问题。

## 主要功能

- **HTTP/HTTPS代理**: 支持所有基于Web的应用
- **UDP代理转发**: 针对VR设备的UDP连接限制提供解决方案
- **智能优化**: 自适应调整连接参数，提供低延迟体验
- **可视化界面**: 直观的数据监控和设置管理
- **VR设备自动发现**: 自动检测局域网中的VR设备
- **QR码快速配置**: 扫描生成的QR码轻松设置设备代理

## 系统要求

- Node.js 12.0 或更高版本
- 支持Windows、macOS和Linux系统
- 与VR设备在同一局域网内的计算机

## 安装

### 通过NPM安装（推荐）

```bash
# 全局安装
npm install -g vr-proxy

# 启动服务
vr-proxy start
```

### 从源代码安装

```bash
# 克隆仓库
git clone https://github.com/yourusername/vr-proxy.git
cd vr-proxy

# 安装依赖
npm install

# 生成SSL证书
npm run generate-cert

# 启动服务
npm start
```

## 使用方法

### 基本用法

```bash
# 使用默认设置启动
vr-proxy start

# 指定端口启动
vr-proxy start --http-port 8080 --https-port 8443 --udp-port 8200

# 启动时打开控制面板
vr-proxy start --dashboard
```

### 在VR设备上配置

1. 启动代理服务后，记下显示的IP地址和端口
2. 在VR设备上，进入网络设置
3. 找到代理服务器设置（通常在高级选项中）
4. 输入代理服务器地址和端口
5. 保存设置并测试连接

### UDP代理配置

对于需要UDP代理的应用程序：

1. 在应用的网络设置中找到"服务器"或"代理"选项
2. 输入UDP代理的IP地址和端口（如显示在工具启动信息中）
3. 某些应用可能需要特殊的配置方式，请参考控制面板中的"使用指南"

## UDP代理的工作原理

VR设备的UDP连接通常受到以下限制：

1. 连接数量限制
2. 特定端口的阻塞
3. 流量节流
4. NAT穿透问题

本工具通过以下方式解决这些问题：

- **UDP劫持转发**: 将UDP流量通过优化的通道重新路由
- **连接池管理**: 有效管理UDP连接资源
- **动态端口分配**: 自动选择可用端口绕过限制
- **报文优化**: 优化UDP数据包结构提升性能

## 控制面板

工具提供了直观的Web控制面板，可以：

- 监控网络流量和连接状态
- 查看和管理活跃连接
- 调整优化参数
- 重启服务
- 查看使用指南

默认情况下，控制面板运行在 `http://[本机IP]:8090`

## 故障排除

如果遇到问题，请尝试以下步骤：

1. 确保代理服务器和VR设备在同一网络下
2. 检查防火墙是否阻止了相应端口
3. 尝试重启代理服务和VR设备
4. 查看控制面板中的日志获取详细错误信息

## 开发

```bash
# 安装开发依赖
npm install

# 运行开发模式
npm run dev

# 构建
npm run build
```

## 贡献

欢迎提交问题报告和功能请求。如果您想贡献代码，请遵循以下步骤：

1. Fork项目
2. 创建您的特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交您的更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 打开Pull Request

## 许可证

本项目采用MIT许可证