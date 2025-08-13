#!/bin/bash

# 证书生成脚本
# 为VR眼镜网络代理优化工具生成自签名SSL证书

CERT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEY_FILE="$CERT_DIR/server.key"
CERT_FILE="$CERT_DIR/server.crt"
DAYS=365
SUBJECT="/C=CN/ST=State/L=City/O=VRProxy/OU=Dev/CN=vr-proxy.local"

# 检查是否安装了openssl
if ! command -v openssl &> /dev/null; then
    echo "错误: 未找到openssl命令。请先安装openssl。"
    exit 1
fi

# 检查证书是否已存在
if [ -f "$KEY_FILE" ] && [ -f "$CERT_FILE" ]; then
    echo "证书文件已存在。是否要重新生成？ (y/n)"
    read -r answer
    if [ "$answer" != "y" ] && [ "$answer" != "Y" ]; then
        echo "操作已取消。"
        exit 0
    fi
fi

# 创建私钥和证书
echo "正在生成自签名SSL证书..."
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$KEY_FILE" -out "$CERT_FILE" -days $DAYS -subj "$SUBJECT"

# 检查生成是否成功
if [ -f "$KEY_FILE" ] && [ -f "$CERT_FILE" ]; then
    echo "证书生成成功!"
    echo "私钥: $KEY_FILE"
    echo "证书: $CERT_FILE"
else
    echo "证书生成失败。"
    exit 1
fi

# 设置适当的权限
chmod 600 "$KEY_FILE"
chmod 644 "$CERT_FILE"

echo "完成!"