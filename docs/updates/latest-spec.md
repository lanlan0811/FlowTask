# latest.json 版本清单规范

> FlowTask 桌面端检查更新功能的服务器侧版本清单契约，定义客户端与服务器之间的版本信息通信格式。

## 1. 概述

`latest.json` 是 FlowTask 桌面端检查更新流程的核心数据文件，部署在 Nginx 静态文件服务目录下，客户端通过 HTTPS GET 请求获取，用于判断是否有新版本可用。

- **文件位置**：`/var/www/flowtask/releases/latest.json`
- **访问 URL**：`https://{更新域名}/releases/latest.json`
- **传输方式**：HTTPS GET
- **Content-Type**：`application/json; charset=utf-8`
- **编码**：UTF-8（无 BOM）

## 2. 字段定义

| 字段名 | 类型 | 必填 | 格式约束 | 说明 |
|---|---|---|---|---|
| `version` | string | 是 | 语义化版本 `x.y.z`（`MAJOR.MINOR.PATCH`） | 新版本号，每位为非负整数，不含前导 0 |
| `releaseDate` | string | 是 | ISO 8601 UTC（如 `2026-07-04T10:00:00Z`） | 发布时间，必须以 `Z` 结尾（UTC） |
| `url` | string | 是 | 完整 HTTPS URL | 安装包下载地址，必须为 HTTPS |
| `sha256` | string | 是 | 小写十六进制，长度固定 64 | 安装包 SHA256 哈希值 |
| `releaseNotes` | string | 是 | 任意文本，支持 `\n` 换行 | 更新说明，展示给用户 |
| `isCritical` | boolean | 是 | `true` / `false` | 是否关键更新，`true` 时客户端高亮提示 |
| `minRequiredVersion` | string | 否 | 语义化版本 `x.y.z` | 最低兼容版本，低于此版本必须更新 |
| `signature` | string | 否 | 任意字符串 | 清单签名，预留用于后续完整性校验增强 |

### 2.1 字段详细说明

#### version
- 必须严格遵循 [Semantic Versioning 2.0.0](https://semver.org/) 规范
- 格式：`MAJOR.MINOR.PATCH`
- 示例：`1.0.0`、`1.2.3`、`2.0.0-beta.1`（预发布版本允许）
- 不允许前导 0：`01.0.0` 非法
- 不允许 `v` 前缀：`v1.0.0` 非法

#### releaseDate
- 必须为 UTC 时间，以 `Z` 结尾
- 不允许带时区偏移：`2026-07-04T10:00:00+08:00` 非法
- 示例：`2026-07-04T10:00:00Z`

#### url
- 必须为 HTTPS 协议（`https://` 开头）
- 必须为完整 URL，包含域名和路径
- 指向安装包文件（`.exe`）
- 示例：`https://updates.flowtask.app/releases/FlowTask-Setup-v1.0.0.exe`

#### sha256
- 安装包文件的 SHA256 哈希值
- 必须为小写十六进制字符串
- 长度必须为 64 个字符
- 示例：`a3f5b8c9d2e1f4a7b6c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0`

#### releaseNotes
- 更新说明文本，展示给用户
- 支持多行文本，使用 `\n` 分隔
- 建议每行不超过 80 字符
- 建议包含本次更新的主要变更点

#### isCritical
- `true`：关键更新，客户端应高亮提示并强烈建议用户更新
- `false`：普通更新，用户可选择跳过
- 关键更新场景：包含安全修复、严重 Bug 修复、数据迁移等

#### minRequiredVersion（可选）
- 最低兼容版本，客户端当前版本低于此值时必须更新
- 不填则视为无最低版本限制
- 示例：`1.0.0` 表示低于 1.0.0 的版本必须更新

#### signature（可选）
- 清单签名，预留字段
- 后续可扩展为对 `latest.json` 内容的数字签名
- 当前版本不强制要求

## 3. JSON Schema

完整的 JSON Schema 校验文件见 [`latest.schema.json`](./latest.schema.json)，可用于：
- 服务端发布前校验 `latest.json` 格式
- 客户端解析前校验响应数据
- CI/CD 流水线自动校验

## 4. 示例文件

完整的示例文件见 [`latest.example.json`](./latest.example.json)。

## 5. 校验工具

提供 Node.js 校验脚本 [`validate-latest-json.mjs`](../../electron/scripts/validate-latest-json.mjs)，使用方法：

```bash
# 校验指定文件
node electron/scripts/validate-latest-json.mjs path/to/latest.json

# 校验默认示例文件
node electron/scripts/validate-latest-json.mjs
```

校验脚本会：
1. 读取 JSON 文件
2. 使用 JSON Schema 校验字段格式
3. 检查 version 是否符合 semver
4. 检查 sha256 是否为 64 位小写十六进制
5. 检查 url 是否为 HTTPS
6. 输出校验结果（通过/失败+错误详情）

## 6. 发布流程

1. 构建新版本安装包（`.exe`）
2. 计算安装包 SHA256 哈希值
3. 更新 `latest.json` 文件（version、releaseDate、url、sha256、releaseNotes、isCritical）
4. 通过 JSON Schema 校验 `latest.json` 格式
5. 将安装包和 `latest.json` 部署到 Nginx 静态目录
6. 验证 HTTPS 访问可用

详细发布流程见 [`nginx-deployment.md`](./nginx-deployment.md)。

## 7. 兼容性策略

- 客户端解析 `latest.json` 时应忽略未知字段（前向兼容）
- 新增必填字段需要升级 schema 版本，并确保所有客户端已升级
- 客户端应对缺失的可选字段使用默认值：
  - `minRequiredVersion` 缺失：视为无最低版本限制
  - `signature` 缺失：跳过签名校验

## 8. 安全考虑

- **HTTPS 强制**：`url` 字段必须为 HTTPS，避免中间人攻击
- **SHA256 校验**：客户端下载安装包后必须校验 SHA256，确保文件完整性
- **CORS 配置**：服务器需配置 CORS 允许桌面端跨域请求
- **缓存控制**：`latest.json` 应设置短缓存（如 5 分钟），确保客户端能及时获取最新版本
- **签名预留**：`signature` 字段为未来增强安全性预留，当前版本不强制
