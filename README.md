# VR Proxy - VR眼镜网络代理优化工具

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D16.0.0-brightgreen.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](https://github.com/peterfont/vr-proxy)

一个专为VR眼镜设计的网络代理优化工具，支持UDP转发和网络延迟优化，为VR游戏和流媒体提供最佳的网络体验。

## ✨ 特性

- 🎮 **VR游戏优化** - 针对VR游戏的网络延迟优化
- 📡 **UDP转发支持** - 完整的UDP协议支持
- 🌐 **多协议代理** - HTTP/HTTPS/SOCKS5代理支持
- 🔒 **SSL证书生成** - 自动生成自签名SSL证书
- 📱 **跨平台支持** - Windows、macOS、Linux全平台支持
- 🚀 **高性能** - 基于Node.js的高性能网络代理
- 🎯 **低延迟** - 专为VR应用设计的低延迟网络优化

## 🚀 快速开始

### 安装

```bash
# 克隆仓库
git clone https://github.com/peterfont/vr-proxy.git
cd vr-proxy

# 安装依赖
pnpm install

# 生成SSL证书
pnpm run generate-cert
```

### 使用

```bash
# 开发模式
pnpm run dev

# 生产模式
pnpm start

# 构建可执行文件
pnpm run build
```

## 📦 构建

项目支持构建为跨平台的可执行文件：

```bash
# 构建所有平台
pnpm run build

# 构建特定平台
pnpm run build:win    # Windows
pnpm run build:mac    # macOS
pnpm run build:linux  # Linux
```

## 🏗️ 项目结构

```
vr-proxy/
├── bin/                 # 可执行文件入口
├── certs/              # SSL证书相关
├── src/                # 源代码
│   ├── config.js       # 配置文件
│   ├── index.js        # 主入口文件
│   ├── proxy-server.js # 代理服务器
│   ├── transparent-proxy.js # 透明代理
│   ├── udp-proxy.js    # UDP代理
│   └── utilities.js    # 工具函数
├── ui/                 # 用户界面
│   ├── index.html      # 主界面
│   └── vr-setup.html   # VR设置界面
├── package.json        # 项目配置
└── README.md          # 项目说明
```

## 🔧 配置

主要配置文件位于 `src/config.js`，你可以根据需要调整：

- 代理端口设置
- UDP转发配置
- 网络优化参数
- SSL证书路径

## 📋 系统要求

- **Node.js**: >= 16.0.0
- **操作系统**: Windows 10+, macOS 10.14+, Ubuntu 18.04+
- **内存**: 建议 4GB+
- **网络**: 稳定的网络连接

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 开启 Pull Request

## 📄 许可证

本项目采用 MIT 许可证 - 查看 [LICENSE](LICENSE) 文件了解详情。

## 🙏 致谢

感谢所有为VR网络优化做出贡献的开发者和用户！

## 📞 支持

如果你遇到问题或有建议，请：

- 提交 [Issue](https://github.com/peterfont/vr-proxy/issues)
- 查看 [Wiki](https://github.com/peterfont/vr-proxy/wiki)
- 联系维护者

---

**VR Proxy** - 让VR体验更流畅！ 🎮✨