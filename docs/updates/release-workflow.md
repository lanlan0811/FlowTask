# FlowTask 版本发布流程文档

> 开发者发布新版本的完整操作指南，覆盖从代码准备到线上验证的全流程。

## 1. 概述

FlowTask 版本发布流程：

```
1. 发布前准备 → 2. 升级版本号 → 3. 构建安装包 → 4. 计算 SHA256
                                                          ↓
8. 发布后验证 ← 7. 推送触发 webhook ← 6. 更新 latest.json ← 5. 校验格式
```

- **规范文档**：[`latest-spec.md`](./latest-spec.md)
- **Nginx 部署**：[`nginx-deployment.md`](./nginx-deployment.md)
- **Webhook 部署**：[`webhook-deployment.md`](./webhook-deployment.md)
- **校验脚本**：[`electron/scripts/validate-latest-json.mjs`](../../electron/scripts/validate-latest-json.mjs)

## 2. 发布前准备检查清单

发布前请逐项确认：

| 检查项 | 命令 / 操作 | 通过标准 |
|---|---|---|
| package.json version 已更新 | `cat electron/package.json \| jq -r '.version'` | 与本次发布版本一致 |
| CHANGELOG 已更新 | 检查 `CHANGELOG.md` | 包含本次版本变更记录 |
| 代码已合并到 main 分支 | `git log origin/main --oneline -5` | 最新提交在 main 分支 |
| 所有测试通过 | `npm test` | 全部测试通过 |
| 代码无 lint 错误 | `npm run lint` | 无错误（警告可忽略） |
| 工作区干净 | `git status` | nothing to commit |
| 已拉取最新代码 | `git pull origin main` | Already up to date |
| 服务器空间充足 | `df -h /var/www/flowtask/` | 使用率 < 80% |

## 3. 版本号规范与升级指南

### 3.1 语义化版本规范

FlowTask 遵循 [Semantic Versioning 2.0.0](https://semver.org/) 规范：

```
MAJOR.MINOR.PATCH
   │     │     │
   │     │     └── 向后兼容的 Bug 修复
   │     └──────── 向后兼容的新功能
   └────────────── 不兼容的 API 变更
```

### 3.2 何时升级版本号

| 升级类型 | 触发场景 | 示例 |
|---|---|---|
| **MAJOR** | 不兼容的 API 变更、数据迁移、架构重构 | `1.0.0` → `2.0.0` |
| **MINOR** | 新增功能（向后兼容）、UI 大改、性能优化 | `1.0.0` → `1.1.0` |
| **PATCH** | Bug 修复、小优化、文档更新 | `1.0.0` → `1.0.1` |

### 3.3 升级版本号操作

```bash
# 方法一：手动修改 package.json
vim electron/package.json
# 将 "version": "1.0.0" 改为 "version": "1.1.0"

# 方法二：使用 npm version 命令（推荐）
cd electron
npm version minor  # 1.0.0 → 1.1.0
npm version patch  # 1.1.0 → 1.1.1
npm version major  # 1.1.1 → 2.0.0

# 这会自动创建 git tag 并提交
```

### 3.4 预发布版本

预发布版本用于 beta 测试：

```bash
# 创建预发布版本
npm version 1.2.0-beta.1

# 正式发布时移除预发布后缀
npm version 1.2.0
```

## 4. 构建安装包

### 4.1 构建命令

```bash
# 进入 electron 目录
cd electron

# 安装依赖（如未安装）
npm ci

# 构建安装包
npm run build

# 构建产物位置
ls -lh dist/FlowTask-Setup-*.exe
```

### 4.2 构建产物命名规范

安装包文件名格式：`FlowTask-Setup-v{version}.exe`

| 版本号 | 文件名 |
|---|---|
| `1.0.0` | `FlowTask-Setup-v1.0.0.exe` |
| `1.2.0` | `FlowTask-Setup-v1.2.0.exe` |
| `1.2.0-beta.1` | `FlowTask-Setup-v1.2.0-beta.1.exe` |

### 4.3 构建后检查

```bash
# 检查文件大小（正常应 > 50MB）
ls -lh dist/FlowTask-Setup-v1.2.0.exe

# 检查文件签名（Windows 可执行文件）
# 在 Windows 上右键 → 属性 → 数字签名

# 检查文件可执行（在 Windows 上）
# 双击运行，确认安装向导正常显示
```

## 5. 计算 SHA256 哈希值

### 5.1 各平台计算方法

#### Windows（PowerShell）

```powershell
# 方法一：certutil
certutil -hashfile FlowTask-Setup-v1.2.0.exe SHA256

# 方法二：Get-FileHash（PowerShell 推荐）
Get-FileHash -Algorithm SHA256 FlowTask-Setup-v1.2.0.exe | Select-Object Hash

# 方法三：certutil（CMD）
certutil -hashfile "FlowTask-Setup-v1.2.0.exe" SHA256
```

#### Linux / macOS

```bash
# sha256sum（Linux）
sha256sum FlowTask-Setup-v1.2.0.exe

# shasum（macOS）
shasum -a 256 FlowTask-Setup-v1.2.0.exe
```

#### Node.js

```javascript
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const hash = createHash('sha256');
const stream = createReadStream('FlowTask-Setup-v1.2.0.exe');
stream.on('data', (chunk) => hash.update(chunk));
stream.on('end', () => {
    console.log(hash.digest('hex'));
});
```

### 5.2 计算结果处理

- 输出格式必须为**小写十六进制**，长度固定 64 字符
- 示例：`a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0`

```bash
# 提取纯哈希值（去除文件名）
sha256sum FlowTask-Setup-v1.2.0.exe | awk '{print $1}'

# 转为小写（如输出为大写）
sha256sum FlowTask-Setup-v1.2.0.exe | awk '{print tolower($1)}'
```

### 5.3 注意事项

- **文件完整传输后再计算**：如通过 SCP/FTP 上传，确保上传完成后再计算
- **大文件分块计算**：Node.js 方式使用 stream 流式计算，避免内存溢出
- **避免修改文件**：计算后不要再修改安装包文件，否则哈希值会变化

## 6. 更新 latest.json

### 6.1 创建 releases 目录（首次发布）

```bash
# 在仓库根目录创建 releases 目录
mkdir -p releases
```

### 6.2 编辑 latest.json

```bash
vim releases/latest.json
```

### 6.3 字段填写指南

```json
{
  "version": "1.2.0",
  "releaseDate": "2026-07-04T10:00:00Z",
  "url": "https://updates.flowtask.app/releases/FlowTask-Setup-v1.2.0.exe",
  "sha256": "a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0",
  "releaseNotes": "【新增】任务看板拖拽排序\n【新增】AI 智能拆解任务功能\n【修复】修复同步异常导致的数据丢失问题\n【优化】优化大任务列表的渲染性能",
  "isCritical": false,
  "minRequiredVersion": "1.0.0"
}
```

#### version
- 与 `package.json` 中的 version 完全一致
- 不含 `v` 前缀（如 `1.2.0`，不是 `v1.2.0`）

#### releaseDate
- ISO 8601 UTC 格式：`YYYY-MM-DDTHH:mm:ssZ`
- 必须以 `Z` 结尾（UTC 时间）
- 获取当前时间：`date -u +"%Y-%m-%dT%H:%M:%SZ"`

#### url
- 完整 HTTPS URL
- 域名与 Nginx 配置的 `server_name` 一致
- 路径为 `/releases/{安装包文件名}`

```bash
# 自动生成 URL（替换域名）
echo "https://updates.your-domain.com/releases/FlowTask-Setup-v$(jq -r '.version' releases/latest.json).exe"
```

#### sha256
- 第 5 步计算得到的小写十六进制字符串
- 长度必须为 64

#### releaseNotes
- 多行文本使用 `\n` 分隔
- 建议使用 `【新增】【修复】【优化】【变更】` 等前缀分类
- 每行不超过 80 字符
- 突出用户可感知的变更

#### isCritical
判断标准：

| 设为 `true` 的场景 | 设为 `false` 的场景 |
|---|---|
| 包含安全漏洞修复 | 普通功能新增 |
| 修复数据丢失风险 | UI 优化 |
| 修复崩溃/无法启动等严重 Bug | 性能优化 |
| 包含不兼容的数据迁移 | 文档更新 |
| 修复关键功能不可用 | 非 critical 的 Bug 修复 |

#### minRequiredVersion
- 客户端版本低于此值时**强制更新**（无法跳过）
- 仅在引入不兼容变更时设置
- 不设置时视为无最低版本限制

| 场景 | 设置示例 |
|---|---|
| 数据库结构变更，旧版本无法启动 | `"minRequiredVersion": "1.0.0"` |
| API 协议变更，旧版本无法通信 | `"minRequiredVersion": "1.5.0"` |
| 普通更新 | 不设置或设为当前版本 |

## 7. 校验 latest.json 格式

### 7.1 使用校验脚本

```bash
# 校验 releases/latest.json
node electron/scripts/validate-latest-json.mjs releases/latest.json

# 校验默认示例文件
node electron/scripts/validate-latest-json.mjs
```

### 7.2 预期输出

```
━━━ FlowTask latest.json 校验 ━━━
目标文件: releases/latest.json

字段概览:
  ✓ version              1.2.0
  ✓ releaseDate          2026-07-04T10:00:00Z
  ✓ url                  https://updates.flowtask.app/releases/FlowTask-Setup-v1.2...
  ✓ sha256               a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d...
  ✓ releaseNotes         【新增】任务看板拖拽排序
  ✓ isCritical           false
  ✓ minRequiredVersion   1.0.0

✓ 所有字段校验通过

━━━ 校验结果: 通过 ━━━
```

### 7.3 校验失败处理

如校验失败，根据错误信息修正 `latest.json`：

| 错误信息 | 原因 | 解决方法 |
|---|---|---|
| `version "v1.2.0" 不允许 v 前缀` | version 含 `v` 前缀 | 移除 `v` 前缀 |
| `sha256 长度必须为 64` | sha256 长度不对 | 重新计算 SHA256 |
| `sha256 必须为小写十六进制` | sha256 含大写字母 | 转为小写 |
| `url 必须为 HTTPS 协议` | url 非 HTTPS | 改为 `https://` 开头 |
| `releaseDate 不符合 ISO 8601 UTC 格式` | 时间格式错误 | 使用 `date -u +"%Y-%m-%dT%H:%M:%SZ"` |

## 8. 上传安装包到仓库

### 8.1 复制安装包到 releases 目录

```bash
# 复制构建产物到 releases 目录
cp electron/dist/FlowTask-Setup-v1.2.0.exe releases/

# 验证文件
ls -lh releases/
```

### 8.2 提交并推送

```bash
# 添加文件
git add releases/latest.json releases/FlowTask-Setup-v1.2.0.exe electron/package.json CHANGELOG.md

# 提交
git commit -m "release: v1.2.0

- 新增任务看板拖拽排序
- 新增 AI 智能拆解任务功能
- 修复同步异常导致的数据丢失问题
- 优化大任务列表的渲染性能"

# 推送到 release 分支（触发 webhook）
git push origin release

# 或推送到 main 分支（如配置了 push 到 main 触发）
git push origin main
```

### 8.3 创建 GitHub Release（可选）

如使用 GitHub Release 触发 webhook：

1. 进入仓库页面 → Releases → Draft a new release
2. **Choose a tag**：`v1.2.0`（如不存在则创建）
3. **Release title**：`v1.2.0`
4. **Describe this release**：粘贴 releaseNotes 内容
5. **Attach binaries**：上传 `FlowTask-Setup-v1.2.0.exe`
6. 点击 "Publish release"

## 9. 发布后验证

### 9.1 验证 webhook 部署状态

```bash
# 在服务器上查看部署日志
sudo tail -f /var/log/flowtask-deploy.log

# 预期看到部署成功
# [INFO] ━━━ FlowTask Release 部署开始 ━━━
# [OK] 代码拉取完成
# [OK] 源 latest.json 存在
# [OK] 源安装包 SHA256 校验通过
# [OK] 文件复制完成
# [OK] SHA256 校验通过
# [OK] HTTPS 访问验证通过（HTTP 200）
# [INFO] ━━━ 部署完成 ━━━
```

### 9.2 验证 latest.json 已更新

```bash
# 通过 HTTPS 访问 latest.json
curl -s https://updates.your-domain.com/releases/latest.json | jq

# 预期输出
# {
#   "version": "1.2.0",
#   "releaseDate": "2026-07-04T10:00:00Z",
#   "url": "https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe",
#   ...
# }
```

### 9.3 验证下载链接可访问

```bash
# 检查安装包是否可下载
curl -I https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe

# 预期输出
# HTTP/2 200
# content-disposition: attachment
# content-type: application/octet-stream
# content-length: 83886080
```

### 9.4 验证 SHA256 一致

```bash
# 下载安装包并计算 SHA256
curl -sL https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe | sha256sum

# 对比 latest.json 中的 sha256
curl -s https://updates.your-domain.com/releases/latest.json | jq -r '.sha256'

# 两者必须一致
```

### 9.5 在测试环境验证客户端

1. 在测试机器上安装旧版本 FlowTask
2. 启动应用，等待自动检查更新（或手动点击「检查更新」）
3. 验证：
   - 弹出更新提示对话框
   - 显示新版本号 `1.2.0`
   - 显示更新说明
   - 点击「立即更新」可下载安装包
   - 下载完成后自动启动安装程序

## 10. 回滚流程

### 10.1 自动回滚（部署失败时）

部署失败时 `deploy-release.sh` 会自动：
1. 备份当前 release（防止回滚后丢失）
2. 从最近备份恢复文件
3. 发送失败通知

### 10.2 手动回滚

如部署后发现新版本有问题，可手动回滚：

```bash
# SSH 登录服务器
ssh user@server

# 进入项目目录
cd /opt/flowtask

# 列出可用备份
sudo bash electron/scripts/rollback-release.sh

# 输出示例：
# 可用备份列表（按时间倒序）：
#   1. release-20260704T100000Z  (version: 1.1.0, time: 2026-07-04 10:00:00)
#   2. release-20260701T150000Z  (version: 1.0.1, time: 2026-07-01 15:00:00)

# 回滚到最近一次（按 y 确认）
sudo bash electron/scripts/rollback-release.sh

# 或回滚到指定备份
sudo bash electron/scripts/rollback-release.sh release-20260701T150000Z
```

### 10.3 验证回滚结果

```bash
# 验证 latest.json 已回滚
curl -s https://updates.your-domain.com/releases/latest.json | jq -r '.version'

# 预期输出（回滚后的版本）
# 1.1.0
```

## 11. 完整发布示例

以下是一次完整的 v1.2.0 版本发布示例：

```bash
# ============================================================
# Step 1: 发布前检查
# ============================================================
cd f:/trae/FlowTask

# 检查 package.json version
cat electron/package.json | jq -r '.version'
# 输出: 1.1.0  (需更新为 1.2.0)

# 检查工作区
git status
# 输出: nothing to commit, working tree clean

# 拉取最新代码
git pull origin main

# ============================================================
# Step 2: 升级版本号
# ============================================================
cd electron
npm version minor --no-git-tag-version
# 输出: v1.2.0

cd ..
git add electron/package.json
git commit -m "chore: bump version to 1.2.0"

# ============================================================
# Step 3: 构建安装包
# ============================================================
cd electron
npm run build

# 检查构建产物
ls -lh dist/FlowTask-Setup-v1.2.0.exe
# 输出: -rw-r--r-- 1 user user 80M Jul 4 10:00 dist/FlowTask-Setup-v1.2.0.exe

# ============================================================
# Step 4: 计算 SHA256
# ============================================================
sha256sum dist/FlowTask-Setup-v1.2.0.exe | awk '{print $1}'
# 输出: a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0

# ============================================================
# Step 5: 准备 releases 目录
# ============================================================
cd ..
mkdir -p releases
cp electron/dist/FlowTask-Setup-v1.2.0.exe releases/

# ============================================================
# Step 6: 创建 latest.json
# ============================================================
# 获取当前 UTC 时间
date -u +"%Y-%m-%dT%H:%M:%SZ"
# 输出: 2026-07-04T10:00:00Z

# 编辑 latest.json
vim releases/latest.json
# 填入 version/releaseDate/url/sha256/releaseNotes/isCritical/minRequiredVersion

# ============================================================
# Step 7: 校验 latest.json
# ============================================================
node electron/scripts/validate-latest-json.mjs releases/latest.json
# 预期输出: ━━━ 校验结果: 通过 ━━━

# ============================================================
# Step 8: 提交并推送
# ============================================================
git add releases/ electron/package.json CHANGELOG.md
git commit -m "release: v1.2.0

- 新增任务看板拖拽排序
- 新增 AI 智能拆解任务功能
- 修复同步异常导致的数据丢失问题
- 优化大任务列表的渲染性能"

git push origin release

# ============================================================
# Step 9: 验证部署
# ============================================================
# 等待 30 秒让 webhook 完成
sleep 30

# 验证 latest.json
curl -s https://updates.your-domain.com/releases/latest.json | jq -r '.version'
# 预期: 1.2.0

# 验证下载链接
curl -I https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe
# 预期: HTTP/2 200

# 验证 SHA256
curl -sL https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe | sha256sum
# 预期: a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0
```

## 12. 常见问题

### Q1: 推送后 webhook 没有触发

**排查**：
1. 检查 Git 平台 webhook 配置是否正确
2. 查看服务器 webhook 日志：`sudo journalctl -u flowtask-webhook -f`
3. 确认推送的分支是 release/main/master 之一

### Q2: 部署失败 - SHA256 校验失败

**原因**：latest.json 中的 sha256 与实际安装包不匹配

**解决**：
```bash
# 重新计算 SHA256
sha256sum releases/FlowTask-Setup-v1.2.0.exe | awk '{print $1}'

# 更新 latest.json 中的 sha256 字段
vim releases/latest.json

# 重新提交并推送
git add releases/latest.json
git commit -m "fix: correct sha256 for v1.2.0"
git push origin release
```

### Q3: 客户端检测不到新版本

**排查**：
1. 验证 `latest.json` 中的 `version` 是否大于客户端版本
2. 检查 Nginx 缓存是否过期（max-age=300，5 分钟）
3. 清除客户端缓存或重启客户端

### Q4: 客户端下载安装包失败

**排查**：
1. 验证 `url` 字段指向的文件可访问：`curl -I <url>`
2. 检查 Nginx 是否正确返回 `Content-Disposition: attachment`
3. 检查 HTTPS 证书是否有效

### Q5: 如何取消已发布的版本

**方法**：通过回滚恢复到上一个版本

```bash
# 在服务器上执行回滚
ssh user@server
cd /opt/flowtask
sudo bash electron/scripts/rollback-release.sh
```

回滚后客户端会检测到上一个版本（如版本号更低则不会提示更新，需配合 minRequiredVersion 强制更新）。

## 13. 附录

### 13.1 相关文件

| 文件 | 说明 |
|---|---|
| [`latest-spec.md`](./latest-spec.md) | latest.json 规范文档 |
| [`latest.schema.json`](./latest.schema.json) | JSON Schema 校验文件 |
| [`latest.example.json`](./latest.example.json) | 示例文件 |
| [`nginx-deployment.md`](./nginx-deployment.md) | Nginx 部署文档 |
| [`webhook-deployment.md`](./webhook-deployment.md) | Webhook 部署文档 |
| [`../../electron/scripts/validate-latest-json.mjs`](../../electron/scripts/validate-latest-json.mjs) | 校验脚本 |
| [`../../electron/scripts/webhook-server.mjs`](../../electron/scripts/webhook-server.mjs) | Webhook 接收端 |
| [`../../electron/scripts/deploy-release.sh`](../../electron/scripts/deploy-release.sh) | 部署脚本 |
| [`../../electron/scripts/rollback-release.sh`](../../electron/scripts/rollback-release.sh) | 回滚脚本 |

### 13.2 速查命令

```bash
# 获取当前 UTC 时间
date -u +"%Y-%m-%dT%H:%M:%SZ"

# 计算 SHA256
sha256sum file.exe | awk '{print $1}'

# 校验 latest.json
node electron/scripts/validate-latest-json.mjs releases/latest.json

# 查看部署日志
sudo tail -f /var/log/flowtask-deploy.log

# 查看 webhook 日志
sudo journalctl -u flowtask-webhook -f

# 手动回滚
sudo bash electron/scripts/rollback-release.sh

# 验证 latest.json 可访问
curl -s https://updates.your-domain.com/releases/latest.json | jq

# 验证下载链接
curl -I https://updates.your-domain.com/releases/FlowTask-Setup-v1.2.0.exe
```

### 13.3 发布检查清单（可打印）

```
□ 1. package.json version 已更新
□ 2. CHANGELOG.md 已记录本次更新
□ 3. 代码已合并到 main 分支
□ 4. 所有测试通过
□ 5. 构建安装包成功
□ 6. 已计算安装包 SHA256
□ 7. releases/latest.json 已更新（version/releaseDate/url/sha256/releaseNotes/isCritical）
□ 8. 校验 latest.json 格式通过
□ 9. 安装包已复制到 releases/ 目录
□ 10. 已提交并推送到 release/main 分支
□ 11. webhook 部署成功（查看日志）
□ 12. HTTPS 访问 latest.json 验证通过
□ 13. 下载链接可访问
□ 14. SHA256 一致性验证通过
□ 15. 客户端测试环境验证通过
```
