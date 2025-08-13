# SSL证书目录

此目录存放VR眼镜网络代理优化工具所需的SSL证书。

## 自动生成证书

运行以下命令生成自签名证书:

```bash
# 添加执行权限
chmod +x generate-cert.sh

# 运行生成脚本
./generate-cert.sh