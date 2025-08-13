#!/usr/bin/env node

const { program } = require("commander");
const chalk = require("chalk");
const inquirer = require("inquirer");
const ora = require("ora");
const qrcode = require("qrcode-terminal");
const ip = require("ip");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { exec, spawn } = require("child_process");
const open = require("open");
const portfinder = require("portfinder");
const express = require("express");
const bodyParser = require("body-parser");
const { createProxyServer } = require("./proxy-server");
const { createUDPProxy } = require("./udp-proxy");
const { detectVRDevices, createCertificateIfNeeded } = require("./utilities");
const CONFIG = require("./config");
const { createTransparentProxy } = require("./transparent-proxy");

// 版本信息
const packageJson = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../package.json"), "utf8")
);

// 设置commander
program
  .name("vr-proxy")
  .description("VR眼镜网络代理优化工具 (支持UDP转发)")
  .version(packageJson.version);

// 重启服务函数
function restartService(
  proxyServer,
  udpProxy,
  httpPort,
  httpsPort,
  udpPort,
  dashboardPort
) {
  console.log(chalk.yellow("正在重启代理服务..."));

  // 关闭当前服务
  proxyServer.stop();
  udpProxy.stop();

  // 使用子进程重新启动服务
  const args = [
    path.join(__dirname, "index.js"),
    "start",
    "--http-port",
    httpPort,
    "--https-port",
    httpsPort,
    "--udp-port",
    udpPort,
  ];

  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "inherit",
  });

  // 分离子进程，让它独立运行
  child.unref();

  // 退出当前进程
  process.exit(0);
}

// 主要入口函数
async function main(options = {}) {
  // 标题
  if (!options.quiet) {
    console.log(chalk.blue.bold("==================================="));
    console.log(chalk.blue.bold("    VR眼镜网络代理优化工具"));
    console.log(chalk.blue.bold("==================================="));
    console.log("");
  }

  // 确保证书
  await createCertificateIfNeeded();

  // 查找可用端口
  const spinner = ora("正在查找可用端口...").start();

  try {
    portfinder.basePort = options.httpPort || CONFIG.httpPort;
    const httpPort = await portfinder.getPortPromise();

    portfinder.basePort = options.httpsPort || CONFIG.httpsPort;
    const httpsPort = await portfinder.getPortPromise();

    portfinder.basePort = options.udpPort || CONFIG.udpPort;
    const udpPort = await portfinder.getPortPromise();

    // 设置控制面板端口
    portfinder.basePort = 8090;
    const dashboardPort = await portfinder.getPortPromise();

    spinner.succeed("已找到可用端口");

    // 创建服务器实例
    const proxyServer = createProxyServer({
      httpPort,
      httpsPort,
      configPath: options.config,
    });

    const udpProxy = createUDPProxy({
      port: udpPort,
      configPath: options.config,
    });

    // 启动代理服务
    const spinnerServer = ora("启动代理服务...").start();
    await proxyServer.start();
    await udpProxy.start();
    spinnerServer.succeed("代理服务已成功启动");

    // 自动检测局域网内的VR设备
    const spinnerDetect = ora("正在检测局域网内的VR设备...").start();
    let vrDevices = await detectVRDevices();

    if (vrDevices.length > 0) {
      spinnerDetect.succeed(`检测到 ${vrDevices.length} 台VR设备`);
      vrDevices.forEach((device, index) => {
        console.log(`${index + 1}. ${device.name} (${device.ip})`);
      });
    } else {
      spinnerDetect.info("未检测到VR设备，请确保设备已连接到同一网络");
    }

    // 启动控制面板
    const app = express();
    app.use(bodyParser.json());
    app.use(express.static(path.join(__dirname, "../ui")));

    // API端点
    app.get("/api/status", (req, res) => {
      res.json({
        http: proxyServer.getStatus(),
        udp: udpProxy.getStatus(),
        system: {
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          cpu: os.loadavg(),
        },
        vrDevices,
        httpPort,
        httpsPort,
        udpPort,
      });
    });

    // 配置API
    app.get("/api/config", (req, res) => {
      res.json(CONFIG);
    });

    app.post("/api/config", (req, res) => {
      // 保存配置
      const newConfig = req.body;
      Object.assign(CONFIG, newConfig);
      fs.writeFileSync(
        options.config || CONFIG.configPath,
        JSON.stringify(CONFIG, null, 2)
      );
      res.json({ success: true });
    });

    // 新增API: 扫描VR设备
    app.get("/api/scan-devices", async (req, res) => {
      try {
        console.log("正在扫描局域网中的VR设备...");
        vrDevices = await detectVRDevices();
        console.log(`扫描完成，发现 ${vrDevices.length} 台设备`);
        res.json({
          success: true,
          devices: vrDevices,
        });
      } catch (error) {
        console.error("扫描设备出错:", error);
        res.status(500).json({
          success: false,
          error: error.message,
        });
      }
    });

    // 新增API: 重启服务
    app.post("/api/restart", async (req, res) => {
      try {
        console.log("收到重启请求");
        // 先发送成功响应，然后重启服务
        res.json({
          success: true,
          message: "代理服务正在重启",
        });

        // 延迟1秒后重启，确保响应已发送
        setTimeout(() => {
          restartService(
            proxyServer,
            udpProxy,
            httpPort,
            httpsPort,
            udpPort,
            dashboardPort
          );
        }, 1000);
      } catch (error) {
        console.error("重启服务出错:", error);
        res.status(500).json({
          success: false,
          error: error.message,
        });
      }
    });

    // 在API中增加透明代理状态端点
    app.get("/api/transparent-status", (req, res) => {
      if (transparentProxy) {
        res.json(transparentProxy.getStatus());
      } else {
        res.json({ running: false, enabled: false });
      }
    });

    // 添加设置目标设备端点
    app.post("/api/set-target-devices", (req, res) => {
      if (transparentProxy) {
        const devices = req.body.devices || [];
        const result = transparentProxy.setTargetDevices(devices);
        res.json({ success: result });
      } else {
        res.json({ success: false, error: "透明代理未启用" });
      }
    });

    // 添加手动设备API
    app.post("/api/add-device", (req, res) => {
      try {
        const { name, ip, type } = req.body;

        if (!ip || !ip.match(/^\d+\.\d+\.\d+\.\d+$/)) {
          return res.status(400).json({
            success: false,
            error: "无效的IP地址",
          });
        }

        // 检查是否已存在
        const exists = vrDevices.some((device) => device.ip === ip);

        if (!exists) {
          vrDevices.push({
            name: name || "手动添加的设备",
            ip,
            type: type || "Unknown",
            source: "Manual",
          });
        } else {
          // 更新现有设备
          const index = vrDevices.findIndex((device) => device.ip === ip);
          vrDevices[index] = {
            ...vrDevices[index],
            name,
            type,
            source: "Manual",
          };
        }

        res.json({ success: true });
      } catch (error) {
        console.error("添加设备出错:", error);
        res.status(500).json({
          success: false,
          error: error.message,
        });
      }
    });

    // 添加网络诊断API
    app.get("/api/network-diagnostics", async (req, res) => {
      try {
        const diagResults = await diagnosePotentialNetworkIssues();
        res.json(diagResults);
      } catch (error) {
        console.error("网络诊断出错:", error);
        res.status(500).json({
          success: false,
          error: error.message,
        });
      }
    });
    // 在其他路由定义之后，通常在设置完app.use(express.static(...))之后添加

    // 添加VR设置向导页面路由
    app.get("/vr-setup", (req, res) => {
      res.sendFile(path.join(__dirname, "../ui/vr-setup.html"));
    });

    // 添加UDP测试API
    app.post("/api/test-udp", async (req, res) => {
      try {
        const { targetIp, targetPort, packetType, udpPort } = req.body;

        console.log(
          `执行UDP测试: 目标=${targetIp}:${targetPort}, 类型=${packetType}`
        );

        // 创建测试UDP客户端
        const dgram = require("dgram");
        const client = dgram.createSocket("udp4");

        // 准备测试数据
        let testData;

        if (packetType === "standard") {
          // 标准格式：前6个字节是目标信息
          const ipParts = targetIp.split(".").map((part) => parseInt(part));
          const portHigh = (targetPort >> 8) & 0xff;
          const portLow = targetPort & 0xff;

          // 创建一个简单的负载
          const payload = Buffer.from("VR-PROXY-TEST-PACKET");

          // 组合完整的消息
          testData = Buffer.concat([
            Buffer.from([
              ipParts[0],
              ipParts[1],
              ipParts[2],
              ipParts[3],
              portHigh,
              portLow,
            ]),
            payload,
          ]);
        } else if (packetType === "oculus") {
          // Oculus协议格式
          testData = Buffer.from([
            0x00,
            0x00,
            0x00,
            0x0c, // 特征头
            0x00,
            0x00,
            0x00,
            0x00, // 常量
            0x01,
            0x01,
            0x01,
            0x01, // 随机数据
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
          ]);
        } else if (packetType === "stun") {
          // STUN协议格式
          testData = Buffer.from([
            0x00,
            0x01, // 消息类型 (Binding Request)
            0x00,
            0x08, // 消息长度
            0x21,
            0x12,
            0xa4,
            0x42, // 魔术字节
            0x42,
            0x42,
            0x42,
            0x42, // 事务ID
            0x42,
            0x42,
            0x42,
            0x42,
            0x42,
            0x42,
            0x42,
            0x42,
            0x00,
            0x03,
            0x00,
            0x04, // 属性
            0xc0,
            0xa8,
            0x01,
            0x01, // IP (192.168.1.1)
          ]);
        } else {
          // 原始数据
          testData = Buffer.from("RAW-VR-PROXY-TEST-PACKET");
        }

        const testPromise = new Promise((resolve, reject) => {
          let isResolved = false;
          const timeout = setTimeout(() => {
            if (!isResolved) {
              isResolved = true;
              client.close();
              reject(new Error("测试超时，未收到响应"));
            }
          }, 5000);

          client.on("message", (response, rinfo) => {
            if (!isResolved) {
              isResolved = true;
              clearTimeout(timeout);
              client.close();
              resolve({
                response:
                  response.toString("hex").substring(0, 50) +
                  (response.length > 50 ? "..." : ""),
                responseLength: response.length,
                from: rinfo,
              });
            }
          });

          client.on("error", (err) => {
            if (!isResolved) {
              isResolved = true;
              clearTimeout(timeout);
              client.close();
              reject(err);
            }
          });

          // 发送测试数据到UDP代理
          client.send(
            testData,
            0,
            testData.length,
            udpPort,
            ip.address(),
            (err) => {
              if (err && !isResolved) {
                isResolved = true;
                clearTimeout(timeout);
                client.close();
                reject(err);
              }
              console.log(`已发送${testData.length}字节的测试数据`);
            }
          );
        });

        const result = await testPromise;
        res.json({
          success: true,
          result: {
            ...result,
            sentData:
              testData.toString("hex").substring(0, 50) +
              (testData.length > 50 ? "..." : ""),
            sentLength: testData.length,
            target: `${targetIp}:${targetPort}`,
          },
        });
      } catch (error) {
        console.error("UDP测试失败:", error);
        res.json({
          success: false,
          error: error.message,
          details: {
            stack: error.stack,
            code: error.code,
          },
        });
      }
    });
    // 添加上游代理配置API

    // 获取上游代理配置
    app.get("/api/upstream-config", (req, res) => {
      res.json({
        upstreamProxy: CONFIG.upstreamProxy || {
          enabled: false,
          http: {
            host: "127.0.0.1",
            port: 1080,
            protocol: "socks5",
          },
          https: {
            host: "127.0.0.1",
            port: 1080,
            protocol: "socks5",
          },
          udp: {
            enabled: false,
            host: "127.0.0.1",
            port: 1080,
            protocol: "socks5",
          },
        },
      });
    });

    // 设置上游代理配置
    app.post("/api/upstream-config", (req, res) => {
      try {
        const { upstreamProxy } = req.body;

        if (!upstreamProxy) {
          return res.status(400).json({
            success: false,
            error: "配置无效",
          });
        }

        // 更新配置
        CONFIG.upstreamProxy = upstreamProxy;

        // 保存到配置文件 (如果有)
        if (options.config) {
          const configPath = path.resolve(options.config);

          // 读取现有配置
          let existingConfig = {};
          if (fs.existsSync(configPath)) {
            try {
              existingConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
            } catch (e) {
              console.warn("配置文件格式无效，将被覆盖");
            }
          }

          // 合并并保存配置
          const newConfig = { ...existingConfig, upstreamProxy };
          fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
        }

        // 需要重启服务以应用新配置
        // 这里可以触发一个软重启

        res.json({
          success: true,
          message: "上游代理配置已更新",
        });
      } catch (error) {
        console.error("设置上游代理配置失败:", error);
        res.status(500).json({
          success: false,
          error: error.message,
        });
      }
    });

    const dashboard = app.listen(dashboardPort, () => {
      if (!options.quiet) {
        console.log("");
        console.log(chalk.green("代理服务已启动!"));
        console.log("");
        console.log(chalk.yellow("代理设置信息:"));
        console.log(
          `HTTP代理: ${chalk.cyan(ip.address())}:${chalk.cyan(httpPort)}`
        );
        console.log(
          `HTTPS代理: ${chalk.cyan(ip.address())}:${chalk.cyan(httpsPort)}`
        );
        console.log(
          `UDP代理: ${chalk.cyan(ip.address())}:${chalk.cyan(udpPort)}`
        );
        console.log(
          `控制面板: ${chalk.cyan(`http://${ip.address()}:${dashboardPort}`)}`
        );
        console.log("");

        // 生成QR码
        console.log(chalk.yellow("扫描以下QR码快速配置:"));
        qrcode.generate(
          JSON.stringify({
            httpProxy: `${ip.address()}:${httpPort}`,
            httpsProxy: `${ip.address()}:${httpsPort}`,
            udpProxy: `${ip.address()}:${udpPort}`,
          }),
          { small: true }
        );
        console.log("");

        console.log(chalk.yellow("使用说明:"));
        console.log("1. 在VR设备上，进入网络设置");
        console.log("2. 设置HTTP代理为上述地址");
        console.log("3. 对于UDP应用，请在应用内指向UDP代理");
        console.log("");
        console.log(chalk.yellow("按 Ctrl+C 停止代理服务"));

        // 自动打开控制面板
        if (options.dashboard) {
          open(`http://localhost:${dashboardPort}`);
        }
      }
    });

    // 优雅退出
    const cleanup = () => {
      console.log(chalk.yellow("\n正在关闭代理服务..."));
      proxyServer.stop();
      udpProxy.stop();
      if (transparentProxy) transparentProxy.stop();
      dashboard.close();
      console.log(chalk.green("代理服务已关闭"));
      process.exit(0);
    };

    process.on("SIGINT", cleanup);
    process.on("SIGTERM", cleanup);
  } catch (error) {
    spinner.fail(`启动失败: ${error.message}`);
    console.error(chalk.red(error.stack));
    process.exit(1);
  }
}

// 启动命令
program
  .command("start")
  .description("启动VR代理服务")
  .option("-p, --http-port <number>", "HTTP代理端口", CONFIG.httpPort)
  .option("-s, --https-port <number>", "HTTPS代理端口", CONFIG.httpsPort)
  .option("-u, --udp-port <number>", "UDP代理端口", CONFIG.udpPort)
  .option("-c, --config <path>", "配置文件路径", CONFIG.configPath)
  .option("-d, --dashboard", "启动时打开控制面板", false)
  .option("-q, --quiet", "安静模式，减少输出", false)
  .option("-t, --transparent", "启用透明代理模式", false)
  .option("--arp-spoof", "启用ARP欺骗（需要管理员权限）", false)
  .option("--no-dns", "禁用DNS拦截", false)
  .action(async (options) => {
    await main(options);

    // 在创建常规代理服务后，添加透明代理
    let transparentProxy = null;
    if (options.transparent) {
      const spinnerTransparent = ora("正在启动透明代理...").start();

      transparentProxy = createTransparentProxy({
        udpPort: udpPort,
        enableArpSpoof: options.arpSpoof,
        dnsInterception: options.dns,
        targetDevices: vrDevices, // 使用已检测的VR设备
      });

      const result = await transparentProxy.start();
      if (result) {
        spinnerTransparent.succeed("透明代理已启动");
      } else {
        spinnerTransparent.fail("透明代理启动失败");
      }
    }
  });

// 处理直接运行情况
if (require.main === module) {
  const args = process.argv.slice(2);

  // 如果没有传入start命令，但有其他参数，我们认为是直接运行模式
  if (args.length > 0 && args[0] !== "start") {
    const options = {};

    // 解析直接运行的参数
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];

      if (arg === "--dashboard" || arg === "-d") {
        options.dashboard = true;
      } else if (arg === "--quiet" || arg === "-q") {
        options.quiet = true;
      } else if (
        (arg === "--http-port" || arg === "-p") &&
        i + 1 < args.length
      ) {
        options.httpPort = parseInt(args[++i]);
      } else if (
        (arg === "--https-port" || arg === "-s") &&
        i + 1 < args.length
      ) {
        options.httpsPort = parseInt(args[++i]);
      } else if (
        (arg === "--udp-port" || arg === "-u") &&
        i + 1 < args.length
      ) {
        options.udpPort = parseInt(args[++i]);
      } else if ((arg === "--config" || arg === "-c") && i + 1 < args.length) {
        options.config = args[++i];
      }
    }

    // 直接启动主函数
    main(options);
  } else {
    // 使用Commander解析命令
    program.parse(process.argv);

    // 如果没有提供命令，显示帮助
    if (!args.length) {
      program.outputHelp();
    }
  }
}

module.exports = { main };
