# FlowTask Mobile — API 契约（提案）

> 状态：v1 API 契约提案，**尚未核实是否与现有路由一一对应**。  
> 宿主：由 FlowTask 桌面进程托管的 Mobile Gateway 模块。<br>
> 客户端：`apps/mobile` 中的 uni-app x Android 客户端，仅 Android，最低 Android 12（API 31）。
> 基础路径：`/mobile/v1`

## 1. 契约原则

1. 本文定义的是面向移动端的适配层契约，不是 Core 内部 API。
2. 实施前，必须将每项操作映射到现有 Core 应用服务；如果没有对应能力，应明确记录需要在 Core 中新增的能力。
3. 不得将现有桌面 REST API 整体暴露出去。
4. 不得暴露原始 SQLite 数据行、Core 内部实体、Electron IPC 消息或 MCP 工具 Schema。
5. 所有写操作都必须由 Gateway 校验和授权，并通过 Core 服务执行。
6. 移动端 DTO 应保持稳定、明确、有版本管理，并与数据库 Schema 解耦。
7. JSON 响应中的时间戳统一使用 ISO-8601 UTC 格式。
8. 在适用时沿用 FlowTask 已有的不透明标识符；不要为服务端管理的记录擅自生成客户端 ID。

## 2. 传输与通用行为

- 仅允许 HTTPS。
- Android 客户端不得为联调关闭 TLS 校验或启用全局明文流量；证书固定要求见 [安全设计](security.md)。
- 除非某个接口明确规定其他内容类型，否则请求和响应均使用 JSON。
- 需要认证的接口必须携带设备凭证，例如 `Authorization: Bearer <device-token>`。
- Token 必须属于单独配对的设备，不能使用桌面用户的通用 Token。
- 使用标准 HTTP 状态码和统一错误响应结构。
- 增加请求 ID，便于诊断和审计关联。
- 只有底层 Core 操作提供可靠的版本/修订号时，才使用乐观并发控制。不要在适配层虚构版本语义。

### 通用错误结构

```json
{
  "error": {
    "code": "INSUFFICIENT_PERMISSION",
    "message": "This device is not allowed to perform this operation.",
    "requestId": "req_..."
  }
}
```

建议错误码：

| 错误码 | 含义 |
|---|---|
| `UNAUTHENTICATED` | 缺少、无效或已过期的设备凭证 |
| `DEVICE_REVOKED` | 设备授权已被撤销 |
| `INSUFFICIENT_PERMISSION` | 设备不具备执行该操作所需的权限 |
| `PAIRING_EXPIRED` | 配对挑战已过期或已被使用 |
| `PAIRING_REJECTED` | 桌面端用户拒绝了配对请求 |
| `VALIDATION_ERROR` | 请求体或查询参数无效 |
| `NOT_FOUND` | 资源不存在，或该设备无权查看 |
| `CONFLICT` | Core 检测到状态/版本冲突 |
| `HOST_UNAVAILABLE` | 桌面宿主正在关闭或不可用 |
| `CORE_OPERATION_FAILED` | Core 操作失败，且没有更具体的公开错误码 |

不得向客户端泄露堆栈跟踪、SQL 细节、文件系统路径、密钥或内部异常信息。

## 3. 配对与设备接口

配对接口是唯一不要求已有设备 Token 的接口。它们仍然必须验证有效的配对挑战和服务端身份。

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/pair` | 提交二维码配对挑战并请求桌面端审批 |
| `GET` | `/device` | 读取当前设备身份、权限和授权状态 |
| `DELETE` | `/device` | 撤销/断开当前设备凭证 |
| `GET` | `/connection` | 检查已认证的主机状态和 API 能力 |

### `POST /pair` — 请求示例

```json
{
  "challengeId": "pair_...",
  "oneTimeSecret": "...",
  "device": {
    "name": "My phone",
    "platform": "android",
    "appVersion": "1.0.0"
  }
}
```

响应应表示“等待审批”状态，不得在桌面端批准之前签发 Token。

```json
{
  "status": "pending_approval",
  "requestId": "pair_request_..."
}
```

桌面端批准后，移动端通过安全的完成步骤获取设备凭证。具体采用轮询还是 WebSocket 完成流程，应在实施阶段确定；不得把尚未批准、可重复使用的 Token 放进二维码。

### `GET /device` — 响应示意

```json
{
  "deviceId": "device_...",
  "name": "My phone",
  "platform": "android",
  "status": "active",
  "permissions": [
    "projects:read",
    "tasks:read"
  ],
  "createdAt": "2026-01-01T00:00:00.000Z"
}
```

### `GET /connection` — 响应示意

```json
{
  "status": "connected",
  "serverId": "server_...",
  "serverName": "FlowTask Desktop",
  "apiVersion": "1",
  "desktopVersion": "x.y.z",
  "capabilities": [
    "tasks:read",
    "tasks:write",
    "agents:read"
  ],
  "serverTime": "2026-01-01T00:00:00.000Z"
}
```

只允许公布已经实现、且已授权给当前配对设备的能力。

## 4. 仪表盘

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/dashboard` | 首页概览数据 |
| `GET` | `/dashboard/activity` | 最近动态 |
| `GET` | `/dashboard/attention` | 需要关注/处理的事项 |

仪表盘响应应是专门设计的聚合 DTO。不得要求客户端下载所有任务，再在本地计算全局统计数据。

响应结构示例：

```json
{
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "projects": {
    "total": 0,
    "active": 0
  },
  "tasks": {
    "total": 0,
    "todo": 0,
    "inProgress": 0,
    "blocked": 0,
    "completed": 0
  },
  "attentionCount": 0
}
```

具体计数口径和状态名称，实施时必须与 Core 实际领域模型保持一致。

## 5. 项目与任务

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/projects` | 获取当前设备可见的项目列表 |
| `GET` | `/tasks` | 按受支持的筛选条件和分页参数查询任务 |
| `GET` | `/tasks/:id` | 获取任务详情 |
| `GET` | `/tasks/:id/tree` | 获取任务子树/层级结构 |
| `POST` | `/tasks` | 创建任务 |
| `PATCH` | `/tasks/:id` | 更新受支持的任务字段 |
| `POST` | `/tasks/:id/progress` | 提交进度更新 |
| `POST` | `/tasks/:id/evidence` | 在 Core 支持的前提下附加证据 |

### 查询参数约定

`GET /tasks` 仅在参数能够清晰映射到现有 Core 查询能力时，才支持以下筛选条件：

- `projectId`
- `status`
- `assignee`
- `parentId`
- `updatedAfter`
- `cursor` / `limit`，或仓库当前已采用的分页约定

不要增加代价高昂、没有数量上限的列表查询。必须设置合理的默认分页大小和最大分页大小。

### DTO 设计建议

任务列表 DTO 只应包含移动端必需字段，例如：

```json
{
  "id": "task_...",
  "title": "Example task",
  "status": "in_progress",
  "progress": 40,
  "projectId": "project_...",
  "parentId": null,
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

确切的状态枚举、进度范围、必填字段和层级语义必须来自当前 Core 契约。以上仅为示例，不构成新的领域定义。

### 写操作安全要求

- `POST /tasks`、`PATCH /tasks/:id` 以及进度/证据接口必须调用 Core 应用服务。
- 状态流转、校验、依赖规则和持久化仍由 Core 负责。
- Gateway 不得接受任意内部字段，也不允许客户端覆盖审计来源元数据。
- 如果现有服务模型支持，Gateway 应向 Core 调用附加可信的操作者/设备上下文。
- 如果 Core 因状态过期或流转不合法而拒绝操作，应返回 `CONFLICT`。

## 6. 问题（Issues）

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/issues` | 获取问题列表 |
| `GET` | `/issues/:id` | 获取问题详情 |
| `POST` | `/issues` | 创建问题 |
| `POST` | `/issues/:id/verify` | 仅当存在明确允许移动端调用的 Core 操作时，才可验证/解决问题 |

`/verify` 是有条件的路由。不能仅因为提案中列出了它就直接实现。首先必须确认现有问题生命周期、权限模型，以及移动端是否允许执行验证。如果验证属于仅限桌面端的人工验收操作，v1 应删除该路由。

## 7. Agent 与认知/FCVM 视图

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/agents` | Agent 状态及其分配任务概览 |
| `GET` | `/agents/activity` | Agent 执行报告/活动记录 |
| `GET` | `/cognitive/sessions` | FCVM 会话列表，只读 |
| `GET` | `/cognitive/sessions/:id` | FCVM 会话详情，只读 |
| `GET` | `/cognitive/sessions/:id/cycles` | FCVM 周期历史，只读 |

重要约束：

- Agent 状态应反映现有 Agent 集成实际上报的信息。不得声称某个上报状态就能证明底层进程仍然存活。
- v1 的 FCVM 接口全部只读。
- FCVM 数据必须通过合适的 Core 查询/应用服务边界获取。Gateway 不得直接查询 SQLite。
- 如果不存在受支持的 Core 查询服务，应先在 Core 中增加查询服务，或暂缓移动端该页面。
- v1 不得增加接管、控制、干预或执行类接口。

## 8. 审计与 Delivery Gate

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/audit` | 只读审计历史 |
| `GET` | `/delivery-gates` | 只读 Delivery Gate 列表 |
| `GET` | `/delivery-gates/:id` | 只读 Delivery Gate 详情 |

这些接口必须以现有 Core 查询服务和授权规则为前提。v1 不得通过移动端 API 暴露策略修改、Gate 强制放行或回滚操作。

## 9. WebSocket 事件通道

建议端点：`GET /mobile/v1/events`。通过设备身份认证后升级为 WebSocket 连接。

事件结构示意：

```json
{
  "eventId": "evt_...",
  "cursor": "opaque-cursor",
  "type": "task.updated",
  "resource": {
    "type": "task",
    "id": "task_..."
  },
  "occurredAt": "2026-01-01T00:00:00.000Z"
}
```

初始事件类型可包括：

- `task.created`、`task.updated`
- `issue.created`、`issue.updated`
- `agent.activity`
- `cognitive.session.updated`
- `delivery_gate.updated`

只能发布当前认证设备有权查看的事件。避免在事件载荷中放入完整敏感资源数据；客户端应通过 REST 重新获取资源。

### 重连机制

- 客户端采用有上限的指数退避策略重连。
- 如果实现了游标回放，服务端应返回最后确认游标之后的事件。
- 如果游标已过期或不支持回放，客户端应执行数据刷新。
- 必须能够安全处理重复和乱序事件。
- WebSocket 是前台增强能力，不保证后台持续送达。

## 10. 权限模型

以下能力名称为建议值，最终名称必须符合仓库现有授权约定：

| 权限能力 | 含义 | v1 |
|---|---|---|
| `projects:read` | 读取项目 | 是 |
| `tasks:read` | 读取任务和层级 | 是 |
| `tasks:create` | 创建任务 | 是 |
| `tasks:update` | 编辑受支持的任务字段 | 是 |
| `tasks:progress` | 提交进度 | 是 |
| `issues:read` | 读取问题 | 是 |
| `issues:create` | 创建问题 | 是 |
| `evidence:create` | 添加证据 | 是，前提是 Core 支持 |
| `agents:read` | 读取 Agent 报告 | 是 |
| `cognitive:read` | 读取 FCVM 数据 | 是，需先具备 Core 查询能力 |
| `audit:read` | 读取审计记录 | 是，前提是已支持 |
| `delivery-gates:read` | 读取 Delivery Gate | 是，前提是已支持 |
| `acceptance:perform` | 执行人工验收 | 否 |
| `cognitive:control` | 控制 FCVM | 否 |
| `runner:execute` | 执行命令 | 否 |
| `delivery-gates:admin` | 修改 Gate 策略 | 否 |
| `database:rollback` | 回滚数据 | 否 |

每个请求都必须执行权限校验，不能只通过隐藏 UI 控件来实现权限控制。

## 11. 实施映射检查清单

编写每个路由之前，必须记录：

| 项目 | 必须明确的内容 |
|---|---|
| 现有 Core 服务 | 精确的服务/函数名称及输入类型 |
| 领域校验 | 每项规则由哪一层负责 |
| 授权 | 所需权限能力及资源范围 |
| 审计 | 可信的操作者/设备归属信息 |
| DTO 映射 | 明确的请求/响应 Schema |
| 测试 | 成功、无效输入、权限拒绝、Core 冲突 |
| 状态 | 已实现 / 延后 / 不支持 |

当 Core 服务映射尚不明确时，不得通过直接访问数据库表的方式临时拼出新接口。

## 12. API 验收标准

- 所有路由都位于 `/mobile/v1` 下。
- 现有桌面 REST 路由和本机回环监听配置保持不变。
- 未经桌面端批准，配对接口不能签发设备凭证。
- 每个需要认证的路由都校验设备状态和权限能力。
- 所有写操作都通过 Core 应用服务执行。
- v1 中 FCVM、审计和 Delivery Gate 均保持只读。
- 不得有任何路由绕过桌面端专属验收或执行边界。
- DTO 和错误码均有文档说明，并通过契约测试。
