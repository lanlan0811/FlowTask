# FlowTask 更新服务 Nginx 部署文档

> 服务器侧 Nginx 静态文件服务部署指南，提供 `latest.json` 和安装包的 HTTPS 访问。

## 1. 概述

更新服务架构：

```
开发者 → 构建安装包 → 计算 SHA256 → 更新 latest.json
                                            ↓
                                    部署到 Nginx 静态目录
                                            ↓
                                    /var/www/flowtask/releases/
                                            ↓
                    桌面端 ← HTTPS GET ← Nginx (443)
```

- **服务器目录**：`/var/www/flowtask/releases/`
- **Nginx 配置**：[`server/config/nginx/flowtask-updates.conf`](../../server/config/nginx/flowtask-updates.conf)
- **初始化脚本**：[`server/config/nginx/setup-releases-dir.sh`](../../server/config/nginx/setup-releases-dir.sh)

## 2. 前置条件

- Linux 服务器（推荐 Ubuntu 22.04 / Debian 12 / CentOS 8+）
- 已安装 Nginx（≥ 1.18）
- 已配置域名解析（A 记录指向服务器 IP）
- 具备 root 或 sudo 权限
- 服务器开放 80 和 443 端口

## 3. 部署步骤

### 3.1 安装 Nginx（如未安装）

```bash
# Ubuntu / Debian
sudo apt update
sudo apt install -y nginx

# CentOS / RHEL
sudo dnf install -y nginx
sudo systemctl enable nginx
```

### 3.2 初始化发布目录

```bash
# 进入项目根目录
cd /path/to/FlowTask

# 执行初始化脚本
sudo bash server/config/nginx/setup-releases-dir.sh
```

脚本会：
- 创建 `/var/www/flowtask/releases/` 目录
- 创建占位 `latest.json`
- 设置正确的文件权限（目录 755，文件 644）
- 所有者设为 `root:nginx`（或 `root:www-data`）

### 3.3 申请 SSL 证书（Let's Encrypt）

```bash
# 安装 certbot
sudo apt install -y certbot python3-certbot-nginx

# 申请证书（替换 your-domain.com 为实际域名）
sudo certbot --nginx -d updates.your-domain.com

# 按提示完成证书申请，certbot 会自动修改 Nginx 配置
```

证书路径示例：
- 证书：`/etc/letsencrypt/live/updates.your-domain.com/fullchain.pem`
- 私钥：`/etc/letsencrypt/live/updates.your-domain.com/privkey.pem`

### 3.4 部署 Nginx 配置

```bash
# 复制配置文件
sudo cp server/config/nginx/flowtask-updates.conf /etc/nginx/conf.d/

# 编辑配置，修改以下字段：
sudo vim /etc/nginx/conf.d/flowtask-updates.conf
```

**必须修改的字段**：

| 字段 | 原值 | 修改为 |
|---|---|---|
| `server_name` | `updates.flowtask.app` | 实际域名（如 `updates.your-domain.com`） |
| `ssl_certificate` | `/etc/letsencrypt/live/updates.flowtask.app/...` | 实际证书路径 |
| `ssl_certificate_key` | `/etc/letsencrypt/live/updates.flowtask.app/...` | 实际私钥路径 |

### 3.5 测试并重载 Nginx

```bash
# 测试配置语法
sudo nginx -t

# 重载配置（不中断服务）
sudo nginx -s reload
```

### 3.6 验证服务可用性

```bash
# 验证 latest.json 可访问（替换域名）
curl -I https://updates.your-domain.com/releases/latest.json

# 预期输出：
# HTTP/2 200
# content-type: application/json; charset=utf-8
# access-control-allow-origin: *

# 验证 CORS 头
curl -I -X OPTIONS https://updates.your-domain.com/releases/latest.json

# 预期输出：
# HTTP/2 204
# access-control-allow-origin: *
# access-control-allow-methods: GET, HEAD, OPTIONS

# 验证 HTTP 重定向到 HTTPS
curl -I http://updates.your-domain.com/releases/latest.json

# 预期输出：
# HTTP/1.1 301 Moved Permanently
# location: https://updates.your-domain.com/releases/latest.json

# 验证非 GET 请求被拒绝
curl -X POST https://updates.your-domain.com/releases/latest.json

# 预期输出：
# HTTP/2 405
```

## 4. 上传新版本

### 4.1 手动上传

```bash
# 上传安装包（替换域名和版本号）
scp FlowTask-Setup-v1.2.0.exe user@server:/tmp/

# 在服务器上移动到发布目录并设置权限
sudo mv /tmp/FlowTask-Setup-v1.2.0.exe /var/www/flowtask/releases/
sudo chown root:nginx /var/www/flowtask/releases/FlowTask-Setup-v1.2.0.exe
sudo chmod 644 /var/www/flowtask/releases/FlowTask-Setup-v1.2.0.exe

# 计算并校验 SHA256
sha256sum /var/www/flowtask/releases/FlowTask-Setup-v1.2.0.exe

# 更新 latest.json（见 A1.4 发布流程文档）
sudo vim /var/www/flowtask/releases/latest.json

# 校验 latest.json 格式
node server/scripts/validate-latest-json.mjs /var/www/flowtask/releases/latest.json
```

### 4.2 自动化部署

通过 webhook 自动化部署见 [A1.4 发布流程文档](./release-workflow.md)。

## 5. 目录结构

部署完成后的服务器目录结构：

```
/var/www/flowtask/releases/
├── latest.json                          # 版本清单（必须）
├── FlowTask-Setup-v1.0.0.exe            # v1.0.0 安装包
├── FlowTask-Setup-v1.0.1.exe            # v1.0.1 安装包
├── FlowTask-Setup-v1.2.0.exe            # v1.2.0 安装包
└── .gitkeep                             # 占位文件
```

## 6. Nginx 配置说明

### 6.1 关键配置点

| 配置项 | 值 | 说明 |
|---|---|---|
| 监听端口 | 443 (HTTPS) | 强制 HTTPS，避免中间人攻击 |
| HTTP (80) | 301 重定向到 HTTPS | 强制使用 HTTPS |
| 默认文档 | latest.json | 访问 `/releases/` 时返回 latest.json |
| 请求方法 | 仅允许 GET/HEAD/OPTIONS | POST/PUT/DELETE 返回 405 |
| 目录浏览 | 关闭 (autoindex off) | 防止目录遍历 |

### 6.2 CORS 配置

```nginx
add_header Access-Control-Allow-Origin "*" always;
add_header Access-Control-Allow-Methods "GET, HEAD, OPTIONS" always;
add_header Access-Control-Allow-Headers "Content-Type" always;
add_header Access-Control-Max-Age 86400 always;
```

- `Access-Control-Allow-Origin: *`：允许任意来源跨域请求（桌面端无固定 origin）
- OPTIONS 预检请求返回 204
- `Access-Control-Max-Age: 86400`：预检结果缓存 24 小时

### 6.3 缓存策略

| 资源 | Cache-Control | 说明 |
|---|---|---|
| latest.json | `public, max-age=300` | 短缓存 5 分钟，确保及时获取最新版本 |
| .exe 安装包 | `public, max-age=2592000, immutable` | 长缓存 30 天，同版本文件内容不变 |

### 6.4 安全配置

- **HTTPS 强制**：所有 HTTP 请求重定向到 HTTPS
- **HSTS**：`Strict-Transport-Security: max-age=63072000`
- **TLS 协议**：仅允许 TLS 1.2 和 1.3
- **方法限制**：仅允许 GET/HEAD/OPTIONS，其他返回 405
- **目录浏览**：关闭 autoindex

### 6.5 性能优化

- **gzip 压缩**：latest.json 启用 gzip（comp_level 6）
- **sendfile**：开启 sendfile 提升文件传输性能
- **tcp_nopush**：开启 tcp_nopush 优化大文件传输
- **HTTP/2**：启用 HTTP/2 提升并发性能

## 7. 日志

- **访问日志**：`/var/log/nginx/flowtask-updates-access.log`
- **错误日志**：`/var/log/nginx/flowtask-updates-error.log`

```bash
# 实时查看访问日志
sudo tail -f /var/log/nginx/flowtask-updates-access.log

# 统计最新版本下载次数
sudo grep "FlowTask-Setup-v1.2.0.exe" /var/log/nginx/flowtask-updates-access.log | wc -l

# 查看错误日志
sudo tail -f /var/log/nginx/flowtask-updates-error.log
```

## 8. 常见问题

### Q1: CORS 请求失败

**现象**：桌面端请求 latest.json 报 CORS 错误

**排查**：
```bash
# 检查 CORS 头是否生效
curl -I https://updates.your-domain.com/releases/latest.json
# 应包含 access-control-allow-origin: *

# 检查 OPTIONS 预检请求
curl -I -X OPTIONS https://updates.your-domain.com/releases/latest.json
# 应返回 204，并包含 CORS 头
```

**解决**：
- 确认 Nginx 配置中 `add_header ... always` 已添加
- 确认 `location = /releases/latest.json` 块中也添加了 CORS 头（嵌套 location 不会继承父级 add_header）
- 重载 Nginx：`sudo nginx -s reload`

### Q2: latest.json 缓存不刷新

**现象**：更新 latest.json 后客户端仍获取旧版本

**解决**：
- 等待 5 分钟缓存过期（max-age=300）
- 临时使用 `?v=时间戳` 参数绕过缓存：`latest.json?v=20260704120000`
- 长期方案：降低 max-age 或使用 ETag

### Q3: SSL 证书过期

**解决**：
```bash
# 检查证书到期时间
sudo certbot certificates

# 续期（certbot 已配置自动续期，手动续期用以下命令）
sudo certbot renew

# 重载 Nginx 使新证书生效
sudo nginx -s reload
```

### Q4: 安装包下载速度慢

**解决**：
- 确认 sendfile 和 tcp_nopush 已开启
- 考虑使用 CDN 加速
- 限制单 IP 下载速度防止带宽占用过大（取消 `limit_rate` 注释）

## 9. 监控建议

建议配置以下监控项：

| 监控项 | 阈值 | 说明 |
|---|---|---|
| HTTPS 可用性 | 每分钟检查 | 监控 latest.json 可访问性 |
| SSL 证书到期 | 提前 30 天告警 | 防止证书过期导致服务不可用 |
| 磁盘空间 | 使用率 < 80% | 安装包会累积，需定期清理旧版本 |
| 错误日志 4xx/5xx | 每小时 > 100 次告警 | 异常请求可能是攻击或配置错误 |

## 10. 维护操作

### 清理旧版本安装包

```bash
# 查看当前所有安装包
ls -lh /var/www/flowtask/releases/FlowTask-Setup-*.exe

# 仅保留最近 3 个版本（按修改时间排序）
cd /var/www/flowtask/releases
ls -t FlowTask-Setup-*.exe | tail -n +4 | xargs sudo rm -f

# 验证 latest.json 引用的版本未被删除
cat latest.json | grep url
```

### 备份配置

```bash
# 备份 Nginx 配置和发布目录
sudo tar -czf flowtask-updates-backup-$(date +%Y%m%d).tar.gz \
    /etc/nginx/conf.d/flowtask-updates.conf \
    /var/www/flowtask/releases/
```
