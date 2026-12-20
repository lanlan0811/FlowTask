# MCP 工具参考

MCP 服务固定提供 7 个粗粒度工具，不提供删除任务、回滚、模板、头脑风暴采纳/拒绝/定稿/生成任务等需要人判断的操作。所有规则在服务端强制，工具描述只写关键语义。

## 推荐工作流

```text
get_next_task → query_tasks → manage_tasks(in_progress/report_progress) → submit_acceptance → manage_issues
```

1. 用 `get_next_task` 领取下一个可执行任务（不改变状态）；
2. 用 `query_tasks(mode=detail)` 读取验收标准、依赖、问题、证据、Git 与验收历史；
3. 用 `manage_tasks(action=update, status=in_progress)` 开始执行，并立即用 `manage_tasks(action=report_progress)` 上报起步进度；
4. 执行中每完成一个可验证步骤就调用 `report_progress` 上报 `percent`（0–99）与 `note`，长耗时命令前后和遇到阻塞时也要上报，禁止结束时补报；
5. 完成后用 `submit_acceptance` 提交；
6. 未通过时用 `manage_issues` 读取/验收问题；
7. 可选：用 `record_evidence` 记录执行证据，用 `manage_brainstorms(propose_nodes)` 提议新想法。

## 1. get_next_task

输入：

```json
{ "rootTaskId": "可选 UUID" }
```

返回下一个可执行任务及从根/指定入口到该任务的路径，或 `null`。不修改任务状态。

若该任务的祖先任务上存在最近更新的活跃 FCVM 会话（`running / waiting / escalated`），非空结果会附加可选的只读 `cognitiveGuidance`：`sessionId / sessionStatus / decision / reasonCode / reason / taskId / waitReason / waitReasonText / wakeAt / requiresHuman`，反映该会话最后一次认知决策与等待原因。该字段只是建议，**不是任务状态或控制命令**；读取 guidance 不写库、不推进认知周期。无活跃会话或会话已终止时不出现该字段，任务原字段保持不变。

## 2. query_tasks

按 `mode` 区分：

- `detail`：`{ mode, taskId }`，返回任务、父/子、验收标准、依赖、被依赖、问题、证据、Git 仓库/提交、验收提交历史。
- `tree`：`{ mode, rootTaskId?, maxDepth? }`，`maxDepth` 默认 20、上限 50。
- `list`：`{ mode, status?, priority?, parentId?, rootOnly?, search?, tag?, dueBefore?, cursor?, limit? }`。

树与列表受结果大小上限约束；超过上限会返回 `RESULT_TOO_LARGE`，需降低深度或分页。

## 3. manage_tasks

`action` 可辨识联合：

| action | 关键参数 | 说明 |
| --- | --- | --- |
| `create` | title、parentId?、description?、priority?、dueAt?、blockDeep?、tags?、acceptanceCriteria? | 新建待办任务 |
| `update` | taskId + 任意字段/status | 状态机、验收与问题约束在服务端强制 |
| `move` | taskId、parentId(null 表示根)、position? | 不得移入自身子树 |
| `set_dependencies` | taskId、dependsOnTaskIds | 完整替换，拒绝自依赖/成环/不存在 |
| `update_criteria` | taskId、operations | 批量 add/update/delete；重置已通过标准规则同界面 |
| `report_progress` | taskId、percent、note | 执行中实时上报；仅 `in_progress` 任务可调用 |

不提供删除任务。

`report_progress` 的 `percent` 为 0–99 的整数、`note` 为 1–500 字；100 只在任务完成时由系统写入。上报会写审计并立即触发界面刷新，但不改变任务状态、不参与调度，也不能替代验收。待办、已完成或已取消任务调用会返回 `STATE_CONFLICT`。

## 4. submit_acceptance

输入：

```json
{
  "taskId": "UUID",
  "passed": true,
  "mode": "ai_self | user_spot | user_manual",
  "notes": "可选",
  "criteriaResults": [
    { "criterionId": "UUID", "result": "passed | rejected | pending", "evidence": "可选" }
  ],
  "issues": [
    { "title": "草稿标题", "description": "可选", "severity": "normal", "criterionId": "可选，只能是本次失败标准", "criteria": ["问题标准"] }
  ]
}
```

结果必须覆盖每条标准。通过要求全部标准 passed 且无未解决问题；失败会为未覆盖的 rejected 标准自动建问题并在结果中返回。

需人工复核的标准只能由界面标记通过；外部来源使用 `user_manual/user_spot` 或把人工标准标记通过会被拒绝。

## 5. manage_issues

`action`：

- `list`：taskId?、status?、severity?、cursor?、limit?
- `get`：issueId
- `create`：taskId、title、description?、severity?、acceptanceMode?、criteria?
- `verify`：issueId、passed、mode、notes?、results（问题标准结果 passed/failed/pending）

`fatal/serious` 禁止 `ai_self`，默认 `user_manual`。问题验收通过需全部标准 passed；失败会置 `in_progress`。不提供编辑/删除。

## 6. record_evidence

按 `kind` 区分：

- `note`：taskId、title、content、issueId?、criterionId?
- `link`：同上，content 必须是 http/https URL
- `git_commit`：taskId、sha（十六进制），要求任务或其祖先已绑定 Git 仓库

附件只能由界面选择文件上传，MCP 不提供文件上传。

## 7. manage_brainstorms

`action`：

- `list`：status?、cursor?、limit?
- `get`：brainstormId
- `propose_nodes`：brainstormId、nodes（type/content/parentId?/tempId?/positionX?/positionY?）

提议节点固定为 `proposed + source=external`，可引用同批 `tempId` 作为父节点；只能产生提案，不能采纳、拒绝、定稿或生成任务。

## FCVM 自动触发（内部行为，不新增工具）

AI 只需正常调用现有 7 个工具，无需也不能通过额外工具显式开启 FCVM。用户开启全局开关「AI 通过 MCP 操作任务时自动触发 FCVM」（`preferences.fcvmAutoTriggerOnMcp`，默认开启）后，FlowTask 会在 MCP 成功写操作后由 Core 内部自动创建/启动或复用对应任务树的 FCVM 会话：

- 触发：`manage_tasks` 的 `create / update / move / set_dependencies / update_criteria / report_progress`、`submit_acceptance`、`record_evidence`、能定位到任务的 `manage_issues(create/verify)`；
- 不触发：`get_next_task`、`query_tasks`、`manage_issues(list/get)`、`manage_brainstorms`、参数校验失败/业务失败调用与普通 UI/REST 写入；
- 根任务取受影响任务操作后的最顶层祖先；子任务操作归到同一任务树与同一会话；
- 每个根任务最多一个活跃自动会话：无会话创建并启动，auto `created` 补启动，auto `running/waiting` 复用；已有手动会话不抢占、不自动启动；最近会话为 `paused/halted/failed/escalated/completed`、根目标已达成或存在祖先/后代重叠的未结束会话（`overlapping_session`）时跳过；手动新建与既有未结束会话重叠时返回 `STATE_CONFLICT`；
- 自动编排失败只写审计与集成日志，不回滚任务写入，也不改变已成功的 MCP 返回；认知写入/审计来源为 `fcvm`；
- 认知页显示来源（手动 / MCP 自动触发）、触发工具与客户端，并可按来源筛选。

完整规则见 [FCVM 架构设计](fcvm-architecture.md) 第 12 节。

## 传输与鉴权

### Streamable HTTP

- 端点：`POST /mcp`（以及会话用的 `GET /mcp`、`DELETE /mcp`）
- 地址：`http://127.0.0.1:<实际端口>/mcp`
- 请求头：`Authorization: Bearer <token>` 或 `x-flowtask-token: <token>`
- 可附加 `x-flowtask-client: <客户端标识>` 用于调用日志
- `GET /health` 不需要 token

### stdio

MCP 配置页生成的配置以 Electron 可执行文件启动单文件桥：

```json
{
  "mcpServers": {
    "flowtask": {
      "command": "C:\\Users\\<user>\\AppData\\Local\\Programs\\简程 FlowTask\\简程 FlowTask.exe",
      "args": ["C:\\...\\resources\\mcp-stdio\\index.cjs"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "FLOWTASK_DATA_DIR": "C:\\Users\\<user>\\AppData\\Roaming\\flowtask-desktop",
        "FLOWTASK_CLIENT": "flowtask-mcp-stdio"
      }
    }
  }
}
```

stdio 配置不含令牌。桥进程每次调用读取 `config.json` 的令牌与 `server.json` 的实际端口，通过本地 REST 转发到主进程。主程序必须正在运行。

Windows 上，安装、更新或卸载 FlowTask 时，NSIS 安装器会在 `%LOCALAPPDATA%\flowtask-installer-stop.pid` 写入自身 PID。stdio 桥从启动起每 250ms 检查该标记，发现存活的安装器 PID 就退出以释放被其占用的 `简程 FlowTask.exe`，让安装器能替换可执行文件；安装成功后标记被删除。标记缺失、内容非法或 PID 已退出的陈旧标记不会阻止桥启动。2.3.1 的旧桥不认识此标记，首次升级到 2.3.2 前需先结束旧桥或退出持有它的 MCP 客户端；2.3.2 起更新会中断 stdio MCP 连接，安装后由客户端重新连接。

## 错误与日志

- 工具错误以 `isError: true` 的 CallToolResult 返回，内容是 JSON 错误包 `{ error: { code, message, details? } }`；
- 未知工具、参数校验失败、领域错误都走同一格式；
- 每次调用都写入 `integration_logs`，包含客户端、耗时、成功与否、错误码和参数摘要；
- 结果超过 512KB 时返回 `RESULT_TOO_LARGE`，需收窄查询条件。
