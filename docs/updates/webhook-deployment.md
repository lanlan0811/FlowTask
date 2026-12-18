# FlowTask Webhook 自动部署文档

> 服务器侧 webhook 自动部署链路使用指南，git push 后自动更新 Nginx 静态目录下的 `latest.json` 和安装包。

## 1. 概述

webhook 自动部署链路架构：

```
开发者 → git push 到 release 分支 / 发布 release
                ↓
        Git 平台（GitHub/Gitea/GitLab）触发 webhook
                ↓
        POST /webhook/flowtask-release
                ↓
        webhook-server.mjs（签名校验 + IP 白名单）
                ↓
        deploy-release.sh（git pull → 复制文件 → 验证 → 部署）
                ↓
        /var/www/flowtask/releases/（latest.json + 安装包）
                ↓
        Nginx 静态服务（HTTPS 访问）
```

- **webhook 接收端**：[`electron/scripts/webhook-server.mjs`](../../electron/scripts/webhook-server.mjs)
- **部署脚本**：[`electron/scripts/deploy-release.sh`](../../electron/scripts/deploy-release.sh)
- **回滚脚本**：[`electron/scripts/rollback-release.sh`](../../electron/scripts/rollback-release.sh)

## 2. 前置条件

- 已完成 Nginx 静态文件服务部署（见 [`nginx-deployment.md`](./nginx-deployment.md)）
- 服务器已安装 Node.js（≥ 18）
- 服务器已安装 `git`、`jq`、`curl`
- Git 仓库已克隆到服务器（默认路径 `/opt/flowtask`）
- Git 平台已配置 webhook（GitHub/Gitea/GitLab）

## 3. 部署步骤

### 3.1 克隆仓库到服务器

```bash
# 创建目录
sudo mkdir -p /opt/flowtask
sudo chown $USER:$USER /opt/flowtask

# 克隆仓库
cd /opt
git clone https://github.com/your-org/FlowTask.git flowtask
```

### 3.2 配置环境变量

创建配置文件 `/etc/flowtask/webhook.env`：

```bash
sudo mkdir -p /etc/flowtask

sudo tee /etc/flowtask/webhook.env <<'EOF'
# Webhook 服务配置
WEBHOOK_PORT=7777
WEBHOOK_SECRET=your-webhook-secret-here
WEBHOOK_DEPLOY_SCRIPT=/path/to/FlowTask/electron/scripts/deploy-release.sh
WEBHOOK_LOG_FILE=/var/log/flowtask-webhook.log
WEBHOOK_REPO_DIR=/opt/flowtask

# 通知配置（可选，企业微信示例）
# WEBHOOK_NOTIFY_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=your-key

# IP 白名单（可选，逗号分隔，留空则仅依赖签名校验）
# WEBHOOK_IP_WHITELIST=192.30.252.0/22,185.199.108.0/22

# 部署脚本配置
RELEASES_DIR=/var/www/flowtask/releases
BACKUP_DIR=/var/www/flowtask/backups
PUBLIC_URL=https://updates.your-domain.com
EOF

sudo chmod 600 /etc/flowtask/webhook.env
```

**重要**：`WEBHOOK_SECRET` 必须与 Git 平台配置的 webhook 密钥一致。

### 3.3 创建 systemd 服务

```bash
sudo tee /etc/systemd/system/flowtask-webhook.service <<'EOF'
[Unit]
Description=FlowTask Release Webhook Server
After=network.target

[Service]
Type=simple
User=root
EnvironmentFile=/etc/flowtask/webhook.env
ExecStart=/usr/bin/node /opt/flowtask/electron/scripts/webhook-server.mjs
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

# 启动并设置开机自启
sudo systemctl daemon-reload
sudo systemctl enable flowtask-webhook
sudo systemctl start flowtask-webhook

# 查看状态
sudo systemctl status flowtask-webhook
```

### 3.4 配置 Nginx 反向代理（可选）

将 webhook 端点集成到现有 Nginx 配置：

```nginx
# 在现有 server 块中添加
location /webhook/ {
    proxy_pass http://127.0.0.1:7777;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # 允许 POST 请求
    proxy_method $request_method;
}
```

重载 Nginx：

```bash
sudo nginx -t && sudo nginx -s reload
```

### 3.5 配置 Git 平台 Webhook

#### GitHub

1. 进入仓库 Settings → Webhooks → Add webhook
2. **Payload URL**：`https://updates.your-domain.com/webhook/flowtask-release`
3. **Content type**：`application/json`
4. **Secret**：与 `WEBHOOK_SECRET` 一致
5. **触发事件**：
   - 选择 "Let me select individual events"
   - 勾选 "Releases" 和 "Pushes"
6. 点击 "Add webhook"

#### Gitea

1. 进入仓库 Settings → Webhooks → Add Webhook → Gitea
2. **Target URL**：`https://updates.your-domain.com/webhook/flowtask-release`
3. **HTTP method**：POST
4. **Content-Type**：application/json
5. **Secret**：与 `WEBHOOK_SECRET` 一致
6. **Trigger On**：Release Events, Push Events
7. 勾选 "Active"

#### GitLab

1. 进入仓库 Settings → Webhooks
2. **URL**：`https://updates.your-domain.com/webhook/flowtask-release`
3. **Secret Token**：与 `WEBHOOK_SECRET` 一致
4. **Trigger**：勾选 "Release events" 和 "Push events"
5. 勾选 "Enable SSL verification"
6. 点击 "Add webhook"

## 4. 仓库目录结构要求

为了让 `deploy-release.sh` 能正确识别源文件，仓库中应包含以下结构之一：

### 方式一：标准结构（推荐）

```
FlowTask/
├── releases/
│   ├── latest.json                    # 版本清单
│   └── FlowTask-Setup-v1.2.0.exe      # 安装包
├── electron/
│   └── scripts/
│       ├── webhook-server.mjs
│       ├── deploy-release.sh
│       └── rollback-release.sh
└── docs/
    └── updates/
        └── ...
```

### 方式二：使用 docs/updates 目录

部署脚本会自动查找 `docs/updates/latest.json`，安装包则查找 `releases/`、`dist/`、`build/` 目录。

## 5. 发布新版本流程

### 5.1 标准发布流程

```bash
# 1. 构建安装包
npm run build:electron

# 2. 计算安装包 SHA256
sha256sum dist/FlowTask-Setup-v1.2.0.exe
# 输出: a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0

# 3. 更新 releases/latest.json
vim releases/latest.json
# 填入新版本号、URL、SHA256、releaseNotes 等

# 4. 校验 latest.json 格式
node electron/scripts/validate-latest-json.mjs releases/latest.json

# 5. 复制安装包到 releases 目录
cp dist/FlowTask-Setup-v1.2.0.exe releases/

# 6. 提交并推送
git add releases/
git commit -m "release: v1.2.0"
git push origin release
```

### 5.2 自动部署流程

推送后：

1. Git 平台触发 webhook
2. webhook-server.mjs 接收请求
3. 校验签名 + IP 白名单
4. 触发 deploy-release.sh
5. 脚本执行：
   - 备份当前 release
   - git pull 最新代码
   - 校验源文件 SHA256
   - 复制文件到 Nginx 目录
   - 设置权限
   - 验证部署（latest.json 可访问 + SHA256 校验）
6. 部署成功 → 通知发送
7. 部署失败 → 自动回滚 + 通知发送

## 6. 日志

### 6.1 Webhook 服务日志

```bash
# 实时查看 webhook 服务日志
sudo journalctl -u flowtask-webhook -f

# 查看最近 100 行
sudo journalctl -u flowtask-webhook -n 100

# 查看今天的日志
sudo journalctl -u flowtask-webhook --since today
```

### 6.2 Webhook 请求日志

```bash
# 实时查看 webhook 请求日志
sudo tail -f /var/log/flowtask-webhook.log

# 查看最近 50 条请求
sudo tail -n 50 /var/log/flowtask-webhook.log

# 统计今日部署次数
sudo grep "$(date +%Y-%m-%d)" /var/log/flowtask-webhook.log | grep -c "触发部署"
```

### 6.3 部署日志

```bash
# 实时查看部署日志
sudo tail -f /var/log/flowtask-deploy.log

# 查看最近一次部署
sudo grep "━━━ FlowTask Release 部署开始" /var/log/flowtask-deploy.log | tail -1

# 查看部署失败记录
sudo grep "\[ERROR\]" /var/log/flowtask-deploy.log
```

## 7. 回滚

### 7.1 自动回滚

部署失败时（如 SHA256 校验失败、文件复制失败、验证失败），`deploy-release.sh` 会自动回滚到上一个备份版本，并发送通知。

### 7.2 手动回滚

```bash
# 列出可用备份并回滚到最近一次
sudo bash electron/scripts/rollback-release.sh

# 回滚到指定备份
sudo bash electron/scripts/rollback-release.sh release-20260704T100000Z

# 使用备份路径
sudo bash electron/scripts/rollback-release.sh /var/www/flowtask/backups/release-20260704T100000Z
```

### 7.3 备份管理

```bash
# 查看所有备份
ls -lt /var/www/flowtask/backups/

# 清理旧备份（保留最近 5 个）
cd /var/www/flowtask/backups
ls -dt release-* | tail -n +6 | xargs sudo rm -rf
```

## 8. 安全配置

### 8.1 签名校验

webhook-server.mjs 支持三种签名校验方式：

| 平台 | 签名头 | 算法 |
|---|---|---|
| GitHub | `X-Hub-Signature-256` | HMAC-SHA256（`sha256=...` 格式） |
| Gitea | `X-Gitea-Signature` | HMAC-SHA256（无前缀） |
| GitLab | `X-Gitlab-Token` | 直接 token 比对 |

使用 `timingSafeEqual` 进行安全比较，防止时序攻击。

### 8.2 IP 白名单

通过 `WEBHOOK_IP_WHITELIST` 环境变量配置（逗号分隔）：

```bash
# 仅允许 GitHub IP 段 + 自定义 IP
WEBHOOK_IP_WHITELIST=192.30.252.0/22,185.199.108.0/22,1.2.3.4
```

- 留空时仅依赖签名校验
- 自动支持 CIDR 格式（如 `192.30.252.0/22`）
- 本地回环地址（127.0.0.1）始终允许
- 内置 GitHub 官方 IP 段（自动匹配）

### 8.3 最小权限

- webhook-server.mjs 建议以 `root` 用户运行（需要写入 `/var/www/`）
- 也可创建专用用户 `flowtask` 并授权 `/var/www/flowtask/` 目录写权限
- 部署脚本使用 `set -euo pipefail`，任何错误立即中止

### 8.4 HTTPS 强制

- webhook 端点应通过 Nginx 反向代理提供 HTTPS 访问
- 禁止直接暴露 webhook-server.mjs 的 HTTP 端口到公网

## 9. 监控

建议监控以下指标：

| 指标 | 告警阈值 | 说明 |
|---|---|---|
| webhook 服务状态 | 服务停止 | `systemctl is-active flowtask-webhook` |
| 部署失败次数 | 1 小时内 > 3 次 | 检查日志排查原因 |
| 部署耗时 | > 300 秒 | 可能是网络或磁盘 IO 瓶颈 |
| 备份数量 | < 1 | 备份机制异常 |
| 磁盘空间 | 使用率 > 80% | 安装包和备份占用空间 |

## 10. 常见问题

### Q1: webhook 请求返回 401

**原因**：签名校验失败

**排查**：
1. 检查 `WEBHOOK_SECRET` 是否与 Git 平台配置一致
2. 查看日志：`sudo journalctl -u flowtask-webhook -f`
3. 重新生成密钥并同步配置

### Q2: webhook 请求返回 403

**原因**：IP 不在白名单

**排查**：
1. 检查 `WEBHOOK_IP_WHITELIST` 配置
2. 查看请求来源 IP（日志中会记录 `IP=xxx`）
3. 临时清空白名单测试：`WEBHOOK_IP_WHITELIST=`

### Q3: 部署失败 - git pull 失败

**原因**：仓库目录无权限或网络问题

**排查**：
```bash
# 手动测试 git pull
cd /opt/flowtask
sudo -u root git pull origin release

# 检查 SSH 密钥（如使用 SSH 协议）
sudo -u root ssh -T git@github.com
```

### Q4: 部署失败 - SHA256 校验失败

**原因**：latest.json 中的 sha256 与实际安装包不匹配

**排查**：
```bash
# 计算实际 SHA256
sha256sum /opt/flowtask/releases/FlowTask-Setup-v1.2.0.exe

# 对比 latest.json 中的 sha256
jq -r '.sha256' /opt/flowtask/releases/latest.json
```

### Q5: 部署成功但客户端获取不到新版本

**原因**：Nginx 缓存未过期

**解决**：
```bash
# 重载 Nginx 清除缓存
sudo nginx -s reload

# 或等待 5 分钟缓存过期（max-age=300）
```

## 11. 维护操作

### 重启 webhook 服务

```bash
sudo systemctl restart flowtask-webhook
```

### 更新部署脚本

```bash
cd /opt/flowtask
git pull origin release
sudo systemctl restart flowtask-webhook
```

### 清理旧备份

```bash
# 保留最近 5 个备份
cd /var/www/flowtask/backups
ls -dt release-* | tail -n +6 | xargs sudo rm -rf
```
