# FlowTask Mobile — API 契约（1.0.0 冻结，Android 1.2.2 继续沿用）

> 状态：**1.2.0 新增应用锁、离线只读缓存 v2、系统通知与自动更新，但 API 契约、WSS 协议、Gateway、Core 与移动 API 版本均不因 1.2.0 变更（2026-12-31）**。1.0.0 的 M1 配对/连接/当前设备、M2 全部 28 条 REST 与 WSS `/mobile/v1/events`、M3/M4 Android 业务与实时页面保持兼容；`ci-app.yml` 已接入契约漂移与真实 HBuilder 编译，`release-app.yml` 负责正式 APK 核验与发布。
> 基线：桌面版本最低 `2.7.0`，移动端当前版本 `1.2.2`（`versionCode=1020299`，最低 Android 12/API 31，发布标签 `mobile-v1.2.2`）。1.2.2 修复 1.2.0/1.2.1 真机发现的应用锁、通知与自动更新安装问题，不改变 API 契约。按用户 2027-01-01 明确决定，真机仅覆盖当前连接的 Android 14 实体设备（vivo V2357A，API 34）；Android 12/API 31 与第二台设备未执行，不写成通过。
> 唯一共享实现来源：`packages/mobile-contracts`（纯 TypeScript 类型与零运行时依赖校验器，不依赖 Node/Electron/Core）；Android 工程使用其逐字节镜像 `apps/mobile/contracts/mobile-contracts.ts`。桌面 Gateway 与手机端消费同一份能力/错误码/端点常量、校验器和共享正反样例。
> 每个端点的现有 Core 服务、新增缺口与阶段见 [M0 Core 映射](m0-core-mapping.md)。本文与 `.dsh/plans/mobile-android-1.0.0.md` 及 `.dsh/plans/mobile-android-1.1.0-ui-ux.md` 冲突时，协议契约仍以 1.0.0 冻结内容为准；历史 M2 收口状态见 [M2 收口审计](m2-06-m2-closure.md)，1.0.0 最终状态见 [M6 发布记录](m6-1.0.0-release.md)，1.1.0 发布边界见 [1.1.0 发布说明](../../release/release-app-1.1.0.md)。

## 1. 目标、范围与冻结原则

1. 手机通过桌面端托管的 Mobile Gateway，经局域网 HTTPS + WSS 访问授权范围内的任务管理、只读运行监控与前台实时刷新；桌面端 Core/SQLite 是唯一权威数据源。
2. 1.0.0 只覆盖 P0 + P1：配对/连接、首页、任务、问题与文本/链接证据、运行（认知会话/FCVM 与真实记录只读）、动态、Gate/审计只读、设置/诊断、加密只读离线缓存。
3. **明确不包含**：项目、负责人、“我的任务”、Agent 在线/存活模型、文件证据上传/下载、问题验证/关闭、任务删除/移动/依赖/验收标准/任务级验收写操作、Gate 管理/验证/放行/重试/回滚、FCVM 控制、Runner 命令、模板/头脑风暴/通知/多主机/设备管理控制面。
4. 所有业务读写都通过 Core 服务/受限查询/可信移动写入入口完成；Gateway 不直接查询或写入业务 SQLite，不在适配层聚合原始行或复制状态机规则。
5. 「运行」只展示 Core 已有认知会话/FCVM 记录与真实执行记录（周期/内环与 Gate 运行元数据），必须明确标注“最近上报”与数据时间；不把最近上报解释为进程存活，不显示虚构在线数。
6. 旧 `api.md` 的提案内容（`/projects`、`/agents`、问题验证、文件证据、项目/负责人 DTO 等）已在本版本移除；处置清单见 [M0 Core 映射 §3.7](m0-core-mapping.md#37-旧草案路由处置)。

## 2. 传输、认证与通用响应

- **基础路径**：`/mobile/v1`。本机桌面 API `/api/*`、`/mcp` 继续只监听 `127.0.0.1`；移动网关使用独立端口、独立认证，只允许 HTTPS/WSS，不提供 HTTP 回退。
- **TLS**：每次桌面安装生成独立本地 CA，CA 私钥由 Windows DPAPI 保护；为选定私有 IPv4 签发带 IP SAN 的短期叶证书。QR 固定 CA 公钥指纹（`sha256:` + CA SubjectPublicKeyInfo DER 的 SHA-256 小写十六进制）。手机必须校验：证书链到该 CA、CA 公钥指纹、有效期、IP SAN/主机名、TLS 1.2+；REST 与 WSS 共用同一策略。**禁止** `sslVerify:false`、信任所有证书、用户 CA 绕过、Android 全局明文放行；release 包禁止明文流量。CA 轮换要求所有设备重新配对。
- **鉴权**：需要设备凭证的请求携带 `Authorization: Bearer <device-token>`；不接受查询参数/URL 中的 Token，不使用 Cookie，不使用桌面通用 Token。每请求都重新检查设备状态、到期与权限；撤销立即生效。Token 为 256 位随机不透明值（32 字节 base64url），只返回给领取请求一次，Gateway 仅存哈希；有效期 90 天、无 refresh Token。
- **内容类型**：请求/响应均为 UTF-8 JSON，`Content-Type: application/json`；请求体不得超过 256 KiB（262144 字节），认证业务查询响应不得超过 1 MiB；对于超过防御性上限的响应，服务端返回脱敏错误，不截断 JSON 假装成功。
- **时间/ID**：时间统一 ISO-8601 UTC；ID 沿用 Core 的不透明 UUID（不复用 Token/秘密）；游标为不透明字符串，客户端不得解析。
- **请求 ID**：每个响应带 `X-Request-Id`（服务端生成）；错误体 `error.requestId` 与之相同。客户端不得依赖/提交自定义内部请求 ID。
- **输出与错误**：只返回白名单 DTO；不返回原始数据库行、内部类型、堆栈、SQL、文件系统路径、环境变量、密钥、Token、配对秘密或完整审计快照。错误统一为：
  ```json
  {
    "error": {
      "code": "REVISION_CONFLICT",
      "message": "数据已被其他端更新，请刷新后重试。",
      "requestId": "req_...",
      "details": { "currentRevision": 8 }
    }
  }
  ```
  `details` 可选且必须脱敏；不得依赖 `message` 做程序分支。
- **超时/限速**：网关和 Core RPC 均有超时；限速按设备/IP 施加，超限返回 `429 RATE_LIMITED` 并带 `Retry-After` 秒数。配对挑战和领取另有更严格限速（见 §3）。具体限速阈值由 M1 安全实现确定并记录，接口语义固定。
- **幂等/修订/分页**：见 §5。

## 3. 二维码与配对

### 3.1 二维码固定载荷

桌面端在本机生成二维码（不调用第三方图片服务），载荷只包含以下 JSON 字段，无长期凭证、无桌面 Token、无 Cookie：

```json
{
  "host": "192.168.1.20",
  "port": 47443,
  "apiVersion": 1,
  "serverId": "0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11",
  "challengeId": "c5d4c4e1-0d9c-4ee0-9f0f-bb2b2c1a0001",
  "challengeSecret": "base64url-32-random-bytes",
  "caFingerprint": "sha256:64-lowercase-hex"
}
```

- `host` 必须是用户选定的私有 IPv4（仅绑定该网卡地址，禁止 `0.0.0.0`/公网/UPnP/端口转发），`port` 为 Gateway HTTPS 端口；`apiVersion` 必须为 1，手机不支持时在发起网络请求前拒绝并提示升级。
- `challengeSecret` 密码学随机、高熵；挑战 **2 分钟有效、单次使用、原子消费**，错误次数过多即失效，并按设备和 IP 限速。二维码/日志/广播/错误响应绝不包含设备 Token。
- 手机用 QR 中的 `caFingerprint` 固定 CA 身份；证书链、有效期、IP SAN/主机名、指纹任一失败即终止，不降级 HTTP。

### 3.2 配对请求与领取

| 方法与路径 | 鉴权 | 说明 |
|---|---|---|
| `POST /pairing/requests` | 配对挑战 + TLS 固定；无 Bearer | 提交二维码挑战，进入等待桌面 UI 审批。 |
| `POST /pairing/requests/{requestId}/claim` | 请求专属轮询秘密；无 Bearer | 轮询并在桌面批准后一次领取 Token；未批准不会签发。 |

`POST /pairing/requests` 请求体（严格 Schema，未知字段拒绝）：

```json
{
  "challengeId": "c5d4c4e1-0d9c-4ee0-9f0f-bb2b2c1a0001",
  "challengeSecret": "base64url-32-random-bytes",
  "device": {
    "name": "我的 Android 手机",
    "platform": "android",
    "appVersion": "1.0.0"
  }
}
```

- `device.name` 1–80 字符（UTF-8 控制字符/换行拒绝）；`platform` 固定 `android`；`appVersion` 1–32 可见 ASCII 字符（建议 semver）。桌面审批页显示设备名称/平台/应用版本/请求时间；设备名已由桌面用户确认，可安全显示。
- 成功响应 `202 Accepted`：`{ "status": "pending_approval", "requestId": "<uuid>", "pollSecret": "<256-bit base64url>", "expiresAt": "<ISO UTC>" }`。`pollSecret` 只存哈希，不出现在日志/二维码/广播；请求与二维码挑战在 `expiresAt`（最迟挑战创建后 2 分钟）失效。
- 只有桌面 UI 明确批准后才可领取 Token；桌面拒绝后领取返回 `403 PAIRING_REJECTED`，挑战/请求立即失效。挑战在创建配对请求时原子消费，重放/并发不能产生第二个有效请求或 Token。

`POST /pairing/requests/{requestId}/claim` 请求体：`{ "pollSecret": "<256-bit base64url>" }`。同一请求的领取秘密只能成功领取一次；请求体未知字段拒绝。

| 状态 | HTTP | 响应/错误 | 手机处理 |
|---|---:|---|---|
| 等待审批 | 202 | `{ "status": "pending_approval", "expiresAt": "..." }` | 按退避继续轮询，不创建新配对请求 |
| 已批准且首次领取 | 200 | `{ "status": "approved", "deviceId": "...", "token": "<base64url>", "device": {...}, "permissions": [...], "expiresAt": "..." }` | 立即用 Keystore 加密保存凭证，执行 `GET /connection` 验证 |
| 桌面已拒绝 | 403 | `error.code = PAIRING_REJECTED` | 清理待配对状态，提示重新让桌面生成二维码 |
| 过期/已领取/重放/挑战失效 | 410 | `error.code = PAIRING_EXPIRED` | 清除待配对状态，重新配对；不得复用 `pollSecret` |
| 领取秘密错误/未知请求 | 401 | `error.code = UNAUTHENTICATED` | 不泄露请求存在性；提示重新扫描 |
| 失败过多或限速 | 429 | `error.code = RATE_LIMITED` + `Retry-After` | 等待后重新让桌面生成挑战；不得暴力重试 |

- 领取成功响应是 Token 唯一一次明文出现；Gateway 只存 Token 哈希，无法回显。若手机在收到 200 前断网/丢失响应，必须重新配对，不得期望恢复 Token。
- Token 过期（90 天）或丢失后重新配对；不提供 refresh 路由。

### 3.3 当前设备与连接检查

| 方法与路径 | 能力 | 响应摘要 |
|---|---|---|
| `GET /connection` | 设备固有 `device:read` | `{status:"connected", serverId, serverName, apiVersion:1, desktopVersion, serverTime, capabilities:[...]}`；`capabilities` 只列已实现且授予当前设备的有效能力（包括固有能力） |
| `GET /device` | 设备固有 `device:read` | `{device:{id,name,platform:"android",createdAt,expiresAt}, permissions:[...], server:{serverId,serverName,apiVersion,desktopVersion}, serverTime}`；不返回 Token 哈希、对端 IP/密钥等内部信息 |
| `DELETE /device` | 设备固有 `device:revoke-self` | 成功 `204`；Gateway 立即撤销该设备、关闭现有 WSS、拒绝后续请求，并记录可信 `source=mobile` 审计 `device.revoke`。本机应在确认结果后清除凭证；网络失败时不得声称已撤销成功，仍需本地清除并建议桌面端核验 |

`capabilities`/`permissions` 的完整目录、授权默认与事件映射见 §6。桌面端修改权限或撤销设备立即生效；手机应重新请求 `/connection` 与 `/device` 更新 UI。

## 4. 端点清单

> 每个端点都先认证（配对端点除外），再检查表中能力；无效/吊销设备在查找业务资源之前拒绝。
> 标记为“幂等”的端点必填 `Idempotency-Key`；标记为“期望修订”的端点请求体必须携带期望值，事务内 CAS。
> 所有列表使用不透明游标分页：`limit` 默认 20、最大 50（整数）；`cursor` 来自上一页 `nextCursor`；越界/非法参数返回 `VALIDATION_ERROR`。响应形如 `{ "items": [...], "nextCursor": "..."|null }`，除非另有说明。
> 下一节给出关键 DTO 语义；精确 TypeScript 类型、严格白名单校验器与共享正反样例由 `packages/mobile-contracts` M2-01 固化，不引入 Node 或第三方运行时依赖。

### 4.1 配对、设备与连接

已在 §3 定义：
`POST /pairing/requests`、`POST /pairing/requests/{requestId}/claim`、`GET /connection`、`GET /device`、`DELETE /device`。

### 4.2 首页、关注项、动态

| 方法 | 路径 | 能力 | 说明 |
|---|---|---|---|
| GET | `/dashboard` | `dashboard:read` | 首页概览：真实计数 + 最近 5 条动态；无项目数/Agent 在线数 |
| GET | `/dashboard/attention` | `dashboard:read` | 待处理事项分页（分页约定） |
| GET | `/activity` | `activity:read` | 聚合活动历史分页；只读 |

- `GET /dashboard` 响应：
  ```json
  {
    "generatedAt": "2026-12-28T00:00:00.000Z",
    "taskCounts": {
      "total": 12, "pending": 3, "inProgress": 2, "completed": 6, "cancelled": 1,
      "blockedByDependencies": 1
    },
    "issueCounts": { "open": 2, "inProgress": 1, "severeOpen": 1 },
    "attentionCount": 4,
    "recentActivity": [
      { "id": "...", "category": "task", "action": "task.update", "summary": "...", "entityId": "...", "taskId": "...", "occurredAt": "...", "source": "ui" }
    ]
  }
  ```
  计数口径严格采用 [M0 Core 映射 §4.1](m0-core-mapping.md#41-首页关注项和动态口径m2-必须按此从-core-事实计算)：`blockedByDependencies` 是待办/进行中且存在未完成直接依赖的任务数；`severeOpen` 是待办/进行中且严重度 fatal/serious 的问题数；`attentionCount` 与 `/dashboard/attention` 同口径；`recentActivity` 与 `/activity` 同口径且最多 5 条。不得在手机或 Gateway 全量下载任务后统计。
- `GET /dashboard/attention` 的 item：`{ kind:"issue"|"task", id, title, reason, taskId?, severity?, status?, updatedAt }`；reason 仅允许 `issue_open`、`issue_in_progress`、`unmet_dependency`、`manual_review_pending`。不新增领域状态。
- `GET /activity` 的 item：`{ id, category:"task"|"issue"|"evidence"|"cognitive_session"|"delivery_gate", action, summary, entityId, taskId: uuid|null, occurredAt, source:"ui"|"rest"|"mcp"|"mobile"|"fcvm" }`；按 `occurredAt DESC, id DESC` 排序；不包含 Agent 活动、不返回原始快照/环境/路径/堆栈。
- 关注项中 `kind=issue` 只允许 `issue_open`/`issue_in_progress`，`kind=task` 只允许 `unmet_dependency`/`manual_review_pending`；当 `status`/`severity` 存在时必须与 kind 兼容，任务关注项不得携带问题严重度或虚构原因码。首页 `recentActivity` 最多 5 条，动态与关注项数组单页最多 50 条。
- `dashboard:read` 是首页摘要读取能力，包含最多 5 条最近动态摘要与关注项标题；详情/完整历史仍由 `tasks:read`/`issues:read`/`activity:read` 等能力控制。服务端按能力裁剪，不足时返回 403，不静默改口径。

### 4.3 任务

| 方法 | 路径 | 能力 | 幂等/修订 | 说明 |
|---|---|---|---|---|
| GET | `/tasks` | `tasks:read` | — | 任务平铺列表。查询：`status`、`priority`、`tag`、`parentId`、`rootOnly`、`search`（≤200）、`dueBefore`、`cursor`、`limit`；不接受 `projectId`/`assignee` |
| GET | `/tasks/tree` | `tasks:read` | — | 按根任务分组的任务树。查询：`rootTaskId?`、`maxDepth?`（1–10，默认 3）；服务端最多 500 节点，超出返回截断的确定性子树并置 `truncated:true` |
| GET | `/tasks/{id}` | `tasks:read` | — | 任务详情（白名单，见下） |
| POST | `/tasks` | `tasks:create` | 幂等；子任务需 `expectedParentRevision` | 创建任务（根任务或子任务）；不接收验收标准/position/依赖/移动字段 |
| PATCH | `/tasks/{id}` | `tasks:update` | 期望 `expectedRevision` | 编辑受支持字段/状态；Core 状态机；冲突 409 |
| POST | `/tasks/{id}/progress` | `tasks:progress` | 幂等；期望 `expectedRevision` | 进度 0–99 + note；仅进行中任务 |

- 任务摘要/基础字段：`id,parentId,title,description,status,priority,dueAt,blockDeep,position,tags,startedAt,completedAt,progressPercent,progressNote,progressUpdatedAt,createdAt,updatedAt,revision`。没有 `projectId`/`assignee`/负责人字段。
- `POST /tasks` 严格请求体：`{ "title", "parentId"?: uuid|null, "description"?, "priority"?, "dueAt"?: ISO|null, "blockDeep"?, "tags"?: string[], "expectedParentRevision"?: int }`；`title` 1–500，`description` ≤20000，`tags` 最多 20 个且每个 1–50 字符。仅当 `parentId` 非空时 `expectedParentRevision` **必填**；根任务不允许携带该字段。`parentId:null` 与省略等价。
- `PATCH /tasks/{id}` 严格请求体：基础字段/状态的可选子集 + 必填 `expectedRevision`；至少修改一个字段。支持 `title/description/priority/dueAt/blockDeep/tags/status`；`status ∈ pending|in_progress|completed|cancelled`，迁移规则由 Core 判断（移动端不能提交验收；不能追加 `acceptance`/`criteria`/`position` 等字段）。`status=completed` 若被 Core 规则拒绝，返回 `STATE_CONFLICT`，不是人工验收。
- `POST /tasks/{id}/progress` 请求体：`{ "expectedRevision": int, "percent": 0–99, "note": 1–500 }`；同任务 `in_progress` 才能上报，`100` 只由任务完成时 Core 写入。
- `GET /tasks/tree` 响应：`{ "items": TaskTreeNode[], "truncated": boolean, "maxDepth": number, "maxNodes": 500 }`；`TaskTreeNode` 是任务摘要 + `children: TaskTreeNode[]`；节点只来自 Core `TasksService.tree` 的层级和 `position` 顺序。
- `GET /tasks/{id}` 响应：`{ task, parent: TaskRef|null, criteria: Criterion[], childSummaries: TaskRef[], childCount, issueSummaries: IssueSummary[], issueCount }`。`TaskRef` 固定为 `{ id, title, status, priority, revision, updatedAt }`；`criteria`/`childSummaries`/`issueSummaries` 上限分别为 100/50/50，`childCount`/`issueCount` 为真实总数且不得小于返回摘要数量；超出数组上限用对应数量字段或独立分页接口获取。`Criterion` 只读：`{ id, content, status:"pending"|"passed"|"rejected", requireManualReview, position }`；没有验收提交接口。证据与 Git 通过 §4.4 独立只读端点；不包含 `brainstormSources`、artifact 路径、Git 路径、原始审计快照。
- 任务列表和树不返回证据/问题详情/验收提交全文；需要时调用各自分页端点。
- 创建接口响应 `201` 返回任务摘要；进度接口返回 200 更新后的任务摘要；PATCH 返回 200 任务摘要。客户端保存成功以服务端响应为准。

### 4.4 问题、证据与 Git 证据

| 方法 | 路径 | 能力 | 幂等/修订 | 说明 |
|---|---|---|---|---|
| GET | `/issues` | `issues:read` | — | 列表：查询 `taskId?`、`status?`、`severity?`、`cursor`、`limit` |
| GET | `/issues/{id}` | `issues:read` | — | 详情：描述、严重度、状态、标准、验证记录（白名单/上限）；无验证/关闭/编辑入口 |
| POST | `/issues` | `issues:create` | 幂等；期望 `expectedTaskRevision` | 创建问题；不允许客户端指定 `acceptanceMode` |
| GET | `/tasks/{id}/evidence` | `evidence:read` | — | 文本/链接证据与文件证据元数据只读，分页；无上传/下载 URL |
| POST | `/tasks/{id}/evidence` | `evidence:create` | 幂等；期望 `expectedTaskRevision` | 仅 `kind=note|link`；不接受文件/artifact 字段 |
| GET | `/tasks/{id}/git-commits` | `evidence:read` | — | Git 证据只读，返回上限内的关联提交元数据；不返回仓库路径/Git 原始输出；无绑定/记录路由 |

- 问题摘要：`{ id, taskId, title, description, severity, status, acceptanceMode, revision, createdAt, updatedAt, resolvedAt }`；`IssueSummary` 可另含 `criteria`（`{ id, content, status:"pending"|"passed"|"failed", position }`）。问题详情附 `criteria` 与 `verifications`：`criteria ≤100`、`verifications ≤100`，每条验证的 `results ≤200`，结果项为 `{ criterionId, result:"pending"|"passed"|"failed", evidence? }`；验证记录统一只读并带 `{ id, passed, mode, notes, results, source, createdAt }`，来源为 UI 的人工记录仅展示，不允许移动端验证。
- `POST /issues` 严格请求体：`{ "taskId", "expectedTaskRevision": int, "title", "description"?, "severity"?, "criteria"?: string[] }`；`title` 1–500、`description` ≤20000、`severity ∈ fatal|serious|normal|suggestion`（默认 normal）、`criteria` ≤100 条（每条 ≤4000）。**不接受** `acceptanceMode`/`status`/`resolvedAt`/内部字段；Core 按默认策略强制 `fatal/serious` 为人工验收方式。响应 `201` 返回问题详情。
- 证据只读 item：`{ id, taskId, issueId, criterionId, kind:"note"|"link"|"file", title, content?, source, createdAt, artifact?: { originalName, mime, size, sha256, createdAt } }`。`note/link` 必须返回 `content` 且不得携带 `artifact`；`file` 必须返回 `artifact` 且不得返回 `content`。`file` 仅提供安全元数据，**绝不返回** `artifact.relativePath`、存储目录、下载链接或文件内容；所有字符串做安全输出，前端按纯文本/安全 Markdown 渲染，不执行脚本。
- `POST /tasks/{id}/evidence` 严格请求体：`{ "expectedTaskRevision": int, "kind":"note"|"link", "title": 1–500, "content": 1–20000, "issueId"?: uuid, "criterionId"?: uuid }`；`link` 内容必须是 `http/https` URL，由 Core 校验。响应 `201` 返回证据元数据。
- Git 证据 query：`limit?`（整数，默认 50、最大 100）；响应 `{ items: GitCommitItem[], truncated, limit }`，item 为 `{ id, taskId, sha, branch, subject, author, committedAt, filesChanged, insertions, deletions, source, createdAt }`。超过本次 `limit` 时截断并置 `truncated:true`（此时 `items.length` 必须等于 `limit`），不静默丢数据；不包含 `gitRepo.path`、`repoLog/show` 或任何写路由。

### 4.5 运行页（认知会话/FCVM 只读）

| 方法 | 路径 | 能力 | 说明 |
|---|---|---|---|
| GET | `/cognitive/sessions` | `runs:read` | 会话列表；查询 `status?`、`rootTaskId?`、`origin?`、`controller?`、`cursor`、`limit` |
| GET | `/cognitive/sessions/{id}` | `runs:read` | 会话详情只读；目标、进度、执行/内环最近上报、等待原因、是否需要人工、数据时间 |
| GET | `/cognitive/sessions/{id}/cycles` | `runs:read` | 真实周期/执行记录分页；触发类型、状态、内环、决策/验证、起止时间 |

- 只读数据必须标明“最近上报”和数据时间；不提供任何接管、交还、重跑、暂停、恢复、继续、终止、rearm、Runner 或人工放行接口。
- `CognitiveSession` 移动投影字段锁定为 `{ id, rootTaskId, status, origin, controller, goalEpoch, objective, revision, createdAt, updatedAt, startedAt, endedAt, lastCycleAt }`；`objective` 仅含 `{ title, description }`，不返回策略、内部触发或自动化作业字段。
- 会话详情返回 `{ session, state: CognitiveState|null, cycleCount, decisionCount }`；`CognitiveState` 字段锁定为 `{ dataUpdatedAt, objective:{title,description}, progress:{total,pending,inProgress,completed,cancelled,blocked,unfinished,completionRatio,lastActivityAt}, execution:{currentTaskId,currentTaskTitle,lastReportedAt,innerLoop:{state,attempt,taskId,taskTitle,detail,updatedAt},retriesUsed,maxRetries,nextRetryAt}, waitReason, waitReasonText, requiresHuman }`。`dataUpdatedAt` 是快照数据时间，`execution.lastReportedAt` 明确表示最近上报；不得把 `updatedAt`/`lastCycleAt`/`lastReportedAt` 解释为进程在线或存活。无数据时 `state=null`，不伪造会话/周期。
- `GET .../cycles` 分页响应 `{ items, nextCursor }`；item 字段锁定为 `{ id, seq, triggerKind, status, startedAt, finishedAt, attempt, innerLoop, decision, decisionReason, verifyOk }`，`status` 仅 `completed|failed`；不含 `triggerKey`、原始触发内部键、内部路径、策略/自动化作业或控制接口。

### 4.6 Delivery Gate 与审计（只读）

| 方法 | 路径 | 能力 | 说明 |
|---|---|---|---|
| GET | `/tasks/{id}/delivery-gate` | `gates:read` | 解析任务所属根任务的 Gate 概览只读 |
| GET | `/tasks/{id}/delivery-gate/runs` | `gates:read` | 历史运行摘要只读；`limit` 默认 20 最大 50 |
| GET | `/delivery-gates/runs/{runId}` | `gates:read` | 运行详情只读（白名单投影） |
| GET | `/audit` | `audit:read` | 审计摘要列表分页；`entityType?`、`entityId?`、`cursor`、`limit` |
| GET | `/audit/{id}` | `audit:read` | 单条审计摘要只读，仍不含原始 before/after 快照 |

- `/tasks/{id}/delivery-gate` 由 Core 解析 Gate 根任务并调用只读概览；响应字段锁定为 `{ rootTaskId, rootTitle, rootExists, required, enforced, profile: "development"|"bugfix"|"custom"|null, workspaceBound, currentRun: GateRunSummary|null, readiness:{ready:boolean, reasons?: string[]}, counts:{required,total,passed,failed,blocked,pending,running,skipped}, completionAllowed, snapshotMatches, revalidationRequired, blockingCodes }`。**不返回** `policy`、`workspaceRoot`、`workspaceError` 路径、命令可执行文件/参数/工作目录或原始快照。
- Gate 历史 query `limit?`（默认 20、最大 50），响应 `{ items: GateRunSummary[] }`；`GateRunSummary` 固定为 `{ id, rootTaskId, sessionId, status, outcome, profile, attempt, revision, snapshotHash, policyVersion, createdAt, startedAt, completedAt, invalidatedAt, invalidationReason }`；无策略 JSON/命令/路径。
- Gate 运行详情在 `GateRunSummary` 上增加四个数组（每项数组防御上限 1000）：`checks`（`{ id, checkKey, title, required, kind, status, evidenceType, exitCode, startedAt, completedAt, summary }`）、`evidence`（`{ id, checkId, evidenceType, valid, invalidatedAt, invalidatedReason, conclusion, summary }`）、`executions`（`{ id, checkId, status, exitCode, timedOut, cancelled, stdoutBytes, stderrBytes, startedAt, completedAt, errorSummary }`）、`repairs`（`{ id, checkId, description, targetTaskId, issueId, createdAt }`）。**不返回**原始 `policySnapshot`、`snapshot` 路径、Runner `environment`/`outputLocation`/原始 stdout/stderr、原始证据 content、可执行命令、重试/取消/提交/人工审核/策略接口。`errorSummary`/summary 必须由 Core/Gateway 脱敏，禁止绝对路径/SQL/堆栈/Token。
- `/audit` 只允许 `entityType`（`task|issue|evidence|git_commit|cognitive_session|cognitive_root|delivery_gate|delivery_gate_run|delivery_gate_check|delivery_gate_evidence|delivery_gate_config|device`）与 `entityId` 过滤；响应 item 仅 `{ id, entityType, entityId, action, source, actor, summary, createdAt }`。`audit:read` 不允许读取原始 before/after 快照、回滚预览或回滚。
- 手机端 Gate/审计完全只读；不提供启动验证、人工审核、策略修改、放行、重试、取消、回滚、Runner 命令或数据库恢复。

## 5. 幂等、修订与分页

### 5.1 幂等

- 必填 `Idempotency-Key` 的端点：`POST /tasks`、`POST /tasks/{id}/progress`、`POST /issues`、`POST /tasks/{id}/evidence`。缺失/非法（必须 16–128 字符 `[A-Za-z0-9_-]`）返回 400 `VALIDATION_ERROR`。
- 键作用域为 `(deviceId, method, path, key)`。Core 在同一事务中原子写入业务数据与幂等结果（设备 ID、方法、路径、请求哈希、状态码、响应 JSON、创建/过期时间）；成功结果至少保留 24 小时，独立新表（不进业务回滚快照）。
- 相同键 + 相同请求内容且之前已成功：返回原 HTTP 状态/响应体，响应头带 `Idempotency-Replayed: true`；相同键 + 不同请求内容：`409 IDEMPOTENCY_CONFLICT`，不执行任何写入。事务失败/未提交不持久化成功结果。超时/结果不确定：返回 `RESULT_UNCERTAIN`，手机必须刷新核实，不自动盲目重试；在 TTL 内用户主动重试相同请求可由幂等表安全返回原结果。
- 配对请求/Token 领取不使用普通幂等键；`pollSecret` 与挑战单次消费，领取成功响应缺失时必须重新配对，服务端不回显 Token。

### 5.2 修订号与并发控制

- 每个任务与问题有真实、持久的 `revision`（整数，初始 1，随该实体自身业务字段的成功更新在同一事务内递增；不支持回滚到旧值）。迁移旧库时从 1 起算。
- 移动端写操作：
  - `PATCH /tasks/{id}` 与 `POST /tasks/{id}/progress` 必填 `expectedRevision`；
  - `POST /issues`、`POST /tasks/{id}/evidence` 必填 `expectedTaskRevision`；
  - `POST /tasks` 若创建子任务（`parentId` 非空）必填 `expectedParentRevision`；根任务无期望修订。
- 期望修订比较与写入在同一 Core 事务内完成；不匹配返回 `409 REVISION_CONFLICT`、零写入；最新值在 `details.currentRevision`（只给调用者本就有权读取的资源的版本）。客户端必须展示“数据已被其他端更新”，重新加载后再由用户决定是否重试，不静默覆盖。
- 幂等重放命中先返回历史成功结果，不因后续修订变化误报冲突；新请求严格校验修订。Core 的桌面/REST/MCP/FCVM 写入同样递增修订，不能只在适配层维护版本。状态流转、人工验收等语义仍由 Core 规则决定；`STATE_CONFLICT` 与 `REVISION_CONFLICT` 是不同错误码。

### 5.3 分页与上限

- 列表默认 `limit=20`、最大 `50`；`limit` 查询值必须为不含前导零的十进制字符串，`cursor` 不透明（1–1000 字符、不含空白/控制字符），非法值返回 400 `VALIDATION_ERROR`。响应 `{ items, nextCursor }`，`nextCursor=null` 表示无更多。
- 任务树：`maxDepth` 默认 3、范围 1–10；节点上限 500；`maxNodes` 固定为 500，响应 `{ items, truncated, maxDepth, maxNodes }`；达到上限时返回按 `position` 顺序确定的截断子树并明确 `truncated:true`（可继续以 `rootTaskId` 请求更小子树）。
- 任务详情数组上限 100/50/50（验收标准/子任务摘要/问题摘要）；问题详情 `criteria ≤100`、`verifications ≤100`、每条验证 `results ≤200`；证据分页默认 20、最大 50。
- Git 一次默认 50、最大 100 条（`limit` 查询字符串），响应 `{ items, truncated, limit }`；截断时明确标记且 `items.length===limit`，不静默截断无提示。
- Gate 历史默认 20、最大 50；Gate 运行详情的 `checks`/`evidence`/`executions`/`repairs` 每个数组防御上限 1000。
- 请求体 256 KiB、响应 1 MiB 上限见 §2；核心字段长度约束沿用 Core 领域校验（标题 500、描述/证据 20000、进度 note 500、问题标准 100 条等），Gateway 必须拒绝尝试扩展这些上限的输入。
- 列表不接受任意排序/搜索注入；全部条件以白名单 Schema 校验。

## 6. 能力目录与权限语义

1.0.0 冻结 15 个能力：2 个设备固有能力、4 个普通只读、5 个写入、4 个敏感只读：

| 能力 | 类别 | 默认 | 覆盖（摘要） |
|---|---|---|---|
| `device:read` | 设备固有 | 自动授予，不可移除 | `/device`、`/connection` |
| `device:revoke-self` | 设备固有 | 自动授予，不可移除 | `DELETE /device` |
| `dashboard:read` | 普通只读 | 关闭 | `/dashboard`、`/dashboard/attention` |
| `activity:read` | 普通只读 | 关闭 | `/activity` |
| `tasks:read` | 普通只读 | 关闭 | `/tasks`、`/tasks/tree`、`/tasks/{id}` |
| `tasks:create` | 写入 | 关闭 | `POST /tasks` |
| `tasks:update` | 写入 | 关闭 | `PATCH /tasks/{id}` |
| `tasks:progress` | 写入 | 关闭 | `POST /tasks/{id}/progress` |
| `issues:read` | 普通只读 | 关闭 | `/issues`、`/issues/{id}` |
| `issues:create` | 写入 | 关闭 | `POST /issues` |
| `evidence:read` | 敏感只读 | 关闭 | `/tasks/{id}/evidence`、`/tasks/{id}/git-commits` |
| `evidence:create` | 写入 | 关闭 | `POST /tasks/{id}/evidence` |
| `runs:read` | 敏感只读 | 关闭 | `/cognitive/sessions*` 三个只读端点 |
| `gates:read` | 敏感只读 | 关闭 | Gate 三个只读端点 |
| `audit:read` | 敏感只读 | 关闭 | `/audit`、`/audit/{id}` |

- 默认拒绝：新设备仅拥有两个固有能力；桌面审批 UI 由用户逐项选择其他能力并保存，权限范围是整个工作区（无项目级 ACL）。`GET /connection` 仅公布已实现且已授予的能力，未授予的能力对应的路由返回 403 `INSUFFICIENT_PERMISSION`，服务端不能靠 UI 隐藏控件代替鉴权。
- 路由未授权时返回 403；资源不存在/被裁剪后不可见返回 404，不泄露资源是否存在。跨设备请求不受理；设备 A 不能撤销/操作设备 B。
- 权限由桌面端管理并即时生效；手机端仅能查看自己的权限。其他已配对设备列表/管理、权限变更只在桌面端，不提供移动端 `/devices` 管理 API。

## 7. WebSocket 事件通道

- 端点：`GET /mobile/v1/events`（`Upgrade: websocket`，HTTPS 之上的 WSS）。握手必须携带与 REST 相同的 Bearer Token，并执行相同的 CA 固定/证书链/有效期/IP SAN/主机名校验；TLS 或设备鉴权失败在升级前拒绝。
- **仅通知**：服务端只发送最小失效通知，不发送完整任务/问题/证据/认知/Gate 资源或 Token。事件结构：
  ```json
  {
    "eventId": "<uuid>",
    "type": "task.changed",
    "resourceType": "task",
    "resourceId": "<uuid>",
    "occurredAt": "2026-12-28T00:00:00.000Z"
  }
  ```
  `eventId`/`resourceId` 为 UUID（`eventId` 可用于短时去重），`type` → `resourceType` 映射固定为：`task.changed`→`task`、`issue.changed`→`issue`、`evidence.changed`→`evidence`、`git.changed`→`git_commit`、`cognitive.changed`→`cognitive_session`、`delivery_gate.changed`→`delivery_gate`；资源事件必须携带与类型匹配的 `resourceId`。`dashboard.changed`/`activity.changed` 为全局失效事件，`resourceType` 与 `resourceId` 必须同为 `null`。这些字段只用于通知失效，不作为业务事实。1.0.0 **没有**事件游标/持久回放，服务端不承诺补发断线期间事件。
- 事件类型与所需能力：
  - `task.changed`（tasks:read）；`issue.changed`（issues:read）；`evidence.changed`/`git.changed`（evidence:read）；`cognitive.changed`（runs:read）；`delivery_gate.changed`（gates:read）；`dashboard.changed`（dashboard:read）；`activity.changed`（activity:read）。
  - 事件按当前设备权限过滤；客户端不能发送任意事件名/主题来订阅或扩大可见范围，也不存在任意订阅特权事件流的授权依据。
- 客户端收到事件后仅使相关查询失效并通过 REST 重新获取；多重/重复/乱序/漏收事件不得直接改变业务事实。重连或回到前台后先重新认证并刷新关键数据，再恢复写操作。
- 服务端限制连接数、入站/出站消息大小与空闲时间；入站消息只有协议级心跳/关闭且受严格校验，单条消息上限 4 KiB；连接限制由 M2 安全实现记录并测试。设备撤销/到期/关闭移动访问时立即关闭该设备全部 WSS；权限集合变化时也关闭并让客户端重连刷新。
- 关闭码：`4401` 设备撤销/到期（清凭证并重新配对）；`4403` 权限变化/不再有权（刷新 `/connection` 与 `/device` 后重连）；`1012` 服务重启/关闭（按退避重连）。`1008` 可用于协议违例；不得把这些码当作业务响应替代 REST。
- 重连采用有上限指数退避（M4-01 契约测试要求），前台恢复时主动重新认证/刷新；Android 后台/锁屏不保证连接存活，1.0.0 不做本地通知或后台常驻实时。

## 8. 错误码表

| 错误码 | HTTP | 含义/客户端动作 |
|---|---:|---|
| `VALIDATION_ERROR` | 400 | 输入/游标/上限/未知字段无效；修正输入，不重试相同请求 |
| `UNAUTHENTICATED` | 401 | 缺少/无效/过期凭证或错误轮询秘密；清除无效凭证并重新配对 |
| `DEVICE_REVOKED` | 401 | 设备已撤销；立即清凭证与缓存并重新配对，停止自动重试 |
| `INSUFFICIENT_PERMISSION` | 403 | 能力不足/路由未授权；刷新权限展示，不绕过 |
| `PAIRING_REJECTED` | 403 | 桌面拒绝；结束配对 |
| `NOT_FOUND` | 404 | 资源不存在或不可见；不暴露存在性细节 |
| `STATE_CONFLICT` | 409 | Core 领域状态/流转规则冲突；刷新数据并说明原因 |
| `REVISION_CONFLICT` | 409 | 期望修订号过期；展示重新加载提示，交用户决定，不覆盖 |
| `IDEMPOTENCY_CONFLICT` | 409 | 相同幂等键对应不同请求内容；生成新的操作/键，不盲目重试 |
| `PAIRING_EXPIRED` | 410 | 二维码/请求过期、已用或重放；重新生成/扫描 |
| `REQUEST_TOO_LARGE` / `RESPONSE_TOO_LARGE` | 413 | 请求/响应超过硬上限；缩小操作或分页；不得截断成功 |
| `RATE_LIMITED` | 429 | 限速；按 `Retry-After` 退避，不并发轰炸 |
| `RESULT_UNCERTAIN` | 504 | 写入结果不确定；刷新核实后再由用户决定是否重试（同幂等键安全） |
| `HOST_UNAVAILABLE` | 503 | 桌面宿主关闭/不可用；离线只读或明确失败，禁止切换明文/降低 TLS |
| `CORE_OPERATION_FAILED` | 500 | Core 未预期错误；只展示脱敏提示，记录 requestId 供诊断 |
| `VERSION_UNSUPPORTED` | 426 | API 版本不兼容；提示升级手机 App/桌面端，不继续尝试 |

错误响应体固定为 `{ "error": { "code", "message", "requestId", "details"? } }`；`requestId` 格式为 `req_` 加服务端生成的不透明标识；手机只按 `code` 分支，未知码按 `CORE_OPERATION_FAILED` 处理并显示脱敏提示。`details` 是严格白名单，当前仅允许 `currentRevision`（正整数）与 `retryAfterSeconds`（1–86400 的整数），不允许包含 Token、秘密、原始堆栈/SQL/路径或未授权资源内容。`message` 最多 1000 字符且不得含控制字符。

## 9. 版本演进与兼容性

- 当前唯一 API 版本为 `v1`；`apiVersion` 为整数 `1`，基础路径 `/mobile/v1`。新增不破坏兼容的可选字段可在 v1 内加入，手机忽略未知响应字段；删除/重命名/语义变更必须新开 `/mobile/v2`。QR 的 `apiVersion` 与 `/connection.apiVersion` 不一致时，手机拒绝连接并提示升级。
- 能力名称/错误码属于契约的一部分；变更需同步 `packages/mobile-contracts`、手机端镜像、本文、共享样例与 CI 漂移检查，不能只改一端。
- `apiVersion` 仍是接口兼容性协商的唯一协议字段；桌面版本（`desktopVersion`/`serverVersion`）用于诊断显示与最低版本校验。移动端 1.0.0 额外要求桌面端语义版本不低于 `2.7.0`，低于该版本时保留本机加密凭证但拒绝进入已连接状态并提示先升级桌面端；该门槛不改变 `/mobile/v1` 的线协议。
- 移动端当前 `versionName=1.2.2`、`versionCode=1020299`；正式发布标签 `mobile-v1.2.2`，桌面端最低要求仍为 `2.7.0`，1.2.2 不改变桌面端版本要求与 `/mobile/v1` 线协议。1.2.0 的应用锁、缓存 v2、通知与更新均为客户端本地能力，1.2.1/1.2.2 仅修复其真机问题；通知后台只读取既有 `/mobile/v1/dashboard` 的 `attentionCount/generatedAt`，更新使用独立的 GitHub/GitCode 公共 Release 源，不携带设备凭证。
- 1.0.0 不兼容任何旧移动接口；不存在的路由返回 404，未授权路由返回 403，版本不支持返回 426。

## 10. 与实现阶段的对应

| 契约区域 | 实现阶段 / 任务 |
|---|---|
| 配对、当前设备、连接检查、TLS/凭证、Capabilities 基础 | M1-01–M1-07；M1-06 原生边界；M1-05 桌面 UI |
| 共享 `packages/mobile-contracts`、错误码、DTO、样例与漂移检查 | M2-01 |
| `source=mobile`/设备审计、任务/问题修订与事务内 CAS | M1-04（可信基础）+ M2-02 |
| 幂等表、Core 受限查询、Dashboard/Attention/Activity/运行/Gate/审计投影 | M2-03 |
| `/mobile/v1` REST 全部路由、权限/限流/脱敏、Gateway 静态架构 | M2-04–M2-06 |
| 手机端缓存/状态/五 Tab/任务/问题/证据/UI/可访问性 | M3 |
| WSS 客户端、动态/运行/Gate/审计/设置与真机验收 | M4 |
| 完整安全/功能/设备矩阵/性能/文档/候选冻结 | M5 |
| CI、发布核验、正式 APK、发布后复验 | M6 |

**M0 真实工具链门禁已在业务页面开工前完成。** 本文件冻结的是契约与范围；四份移动端文档已按 1.0.0 最终实现状态更新，真机未验证项在发布说明与验收记录中单独标注。

## 11. 共享实现与漂移检查（M2-01）

- **唯一来源**：`packages/mobile-contracts/src/index.ts` 仅含纯 TypeScript 与常量，不导入 Node 内建、Electron、Core、数据库或第三方运行时依赖；导出 `MOBILE_API_VERSION`、`MOBILE_API_PREFIX`、`MOBILE_HTTP_HEADERS`、`MOBILE_LIMITS`、`MOBILE_CAPABILITY_CATALOG`、`MOBILE_ERROR_CODES`/HTTP 状态、`MOBILE_EVENT_CAPABILITIES`/资源类型、全部 DTO 类型、`MOBILE_ROUTES`（28 条 REST 端点及其认证/能力/幂等/修订/成功状态/校验器）和 `MOBILE_CONTRACT_VALIDATORS`（52 个严格白名单运行时校验器）。
- **手机端镜像**：`apps/mobile/contracts/mobile-contracts.ts` 与源文件逐字节一致，只由 `npm run sync:mobile-contracts` 生成和更新，禁止手工编辑；`apps/mobile/services/mobile-api.ts`、`pairing-payload.ts`、`validation.ts`、`capabilities.ts`、`models.ts` 与 `config/mobile.ts` 消费同一份镜像。桌面 Gateway 的能力目录、二维码、配对 TTL/设备身份校验、错误码 HTTP 状态/响应头、请求体上限与 M1 配对/连接/设备响应类型直接消费 `@flowtask/mobile-contracts`。
- **共享样例**：`packages/mobile-contracts/samples/v1/positive.json`（正例，覆盖全部校验器）、`negative.json`（未知字段、越界、重复能力、修订/幂等语义、禁止透传的 artifact 路径/快照/命令/环境/Agent 领域等负例）、`protocol.json`（幂等键与修订号正反向量）。桌面契约测试与手机端镜像测试使用同一组 JSON；校验失败只包含路径、稳定问题码与固定文案，不回显被拒绝值。
- **可执行门禁**：`npm run typecheck:mobile-contracts` 校验契约包及手机端消费者类型（无 Node/DOM 类型依赖）；`npm run check:mobile-contracts` 构建契约包后检查镜像逐字节一致、源文件无运行时导入、样例正反结果与覆盖、端点数/能力/错误码/事件映射结构，并把 `MOBILE_ROUTES`、能力目录、错误码表与事件能力表同本文逐项比对，发现漂移即失败。`ci-app.yml` 已接入该门禁；根 `npm run typecheck`/`npm test` 同时包含该包与契约测试。
- **边界**：M2-01 只固化契约与共享校验/样例并接入 M1 已实现端点；其余 `MOBILE_ROUTES` 中的业务路由由 M2-02–M2-04 在 Core 与 Gateway 实现，不能把本节的契约/端点清单当作实现完成声明；未支持能力继续通过目录、错误码、严格 Schema 与禁止路由明确排除。
