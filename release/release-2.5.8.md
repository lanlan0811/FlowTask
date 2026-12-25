# 简程 FlowTask v2.5.8

v2.5.8 是 v2.5.6 计划审计的补齐版：把上一轮代码审计确认“只做了骨架”的公平调度、启动状态机、查询治理、内存优化、轮换并发与外观/日志细节补完整，同时发布对应安装包。

## 后台调度、事件与 RPC

- **交互优先的后台调度器**：API/MCP 请求进入后台队列、主进程 RPC 为交互优先；一次只允许一个原子操作进入 Core/SQLite，操作之间让出事件循环；有界队列（256）与防饿死配额。慢调用（≥200ms）写入日志并进入统计；`backend.status` 可读刷新后的调度状态。
- **RPC 合同补全**：内部协议带 `protocolVersion` 并在 ready 时校验；父请求超时/停止会发 `cancel`；排队中的请求可被 AbortSignal 取消；pending 请求上限 512，超限返回 `RATE_LIMITED`。外部 REST/MCP 工具清单、鉴权与返回保持兼容。
- **事件合并**：领域事件 20ms 窗内按 type/action/entityId/source 去重合并后再送渲染层，不同实体与动作不丢；渲染层 120ms 合并失效保留。
- **认知后台调度**：`CognitiveRuntime` 的事件批处理与定时唤醒也进入后台调度队列，不抢占窗口交互。

## 启动状态机与恢复

- 后台初始化按 `starting-core → starting-api → starting-bridge → ready` 上报阶段；API 10s、画布桥 8s 超时；`BackendHost` 维护 idle/starting/ready/recovering/failed/stopped、尝试次数、错误与时间，初始化错误不被退出码覆盖。
- 新增 `backend.status` / `backend.retry` IPC 与 `onBackendStatus`；渲染层统一启动/失败界面显示阶段、错误、自动恢复次数，提供“重试”和“重新加载界面”，修复数据库后重试可恢复。
- 单实例心跳（2s 写入，8s 过期）：正常重复启动只唤醒已有窗口；等待 3s 仍无新鲜心跳时显示安全等待/恢复提示并退出，绝不启动第二个数据库写入实例。认证失败、端口回退、渲染加载失败兜底和 SIGTERM 恢复保持通过。

## 渲染与查询治理

- 全仓 29 处写后无参数 `queryClient.invalidateQueries()` 清零，按任务/模板/头脑风暴/设置/回滚查询族定向失效；领域事件映射保留。
- 交付门禁页不再对每个 `delivery_gate.changed` 事件逐个立即 refetch overview/history（与 App 级 120ms 领域事件合并失效重复）；自动验证的 18 个事件原先会放大成 40+ 个 IPC 调用并挤满并发门，现统一走合并后的定向失效，状态约 2s 内刷新。
- 路由懒加载失败重试一次，最终失败由 `RouteErrorBoundary` 显示“重新加载”；路由变化复位，`gcTime` 保留同键旧数据。
- 渲染层 IPC `invoke` 增加并发门（最多 8 个在途），防止查询突发把主进程队列打满。

## 内存自动优化

- 高水位 + 低水位迟滞（默认低水位 = 阈值 × 0.85）+ 60s 冷却；接入窗口可见性、后台压力、写入/查询忙碌保护；`lastReason` 记录内存阈值/低内存档位/隐藏窗口/后台压力/手动等具体原因。
- 窗口隐藏或最小化时通过 `IPC_WINDOW_VISIBILITY_CHANNEL` 卸载整个壁纸层（静态与 GIF），显示后恢复；优化时调用后台 `PRAGMA shrink_memory` 清 SQLite 页缓存、清未观察查询、按 200 条上限裁剪空闲查询缓存并清 Chromium code cache。
- 低内存档位把查询缓存寿命从 30 分钟缩到 2 分钟（staleTime 4s→8s），动图画布解码尺寸限制为 1024；档位恢复后策略还原。设置页“内存与性能”显示回落阈值与真实触发原因。

## 壁纸、主题与外观

- 配置增加单调 `revision` 与 `updatePreferencesIfRevision`；轮换定时写入使用 CAS，目录读取期间发生手动选择时放弃旧计划、不覆盖手动选择，并从新选择重排。
- 轮换单定时器按 `nextChangeAt` 布防，最长 60s 重新读时钟（覆盖系统时钟前跳/回拨与休眠）；`powerMonitor` resume 会 refresh；错过只补切一次。
- 主题改为三个原生 `input[type=radio]`；外观页显示 GIF 播放/暂停/不支持/失败状态，旧（≤2.5.5）导入的静态 GIF 提示重新导入原 GIF；新增内存与性能入口；轮换间隔/时间草稿切分区后保留。

## 日志、下拉框与安全边界

- 日志页审计（action/entityType/source/from/to）、外部调用（kind/ok/route/from/to）、通知（taskId）筛选写入地址参数，刷新/返回/切换 tab 可恢复；新增时间输入；每页 50 条、最多 3 页与隐藏页签不请求保留。
- 审计列表支持 `summaryOnly`，列表行不再携带 before/after 快照；`AuditLogDialog` 打开时才读 `auditDetail`，回滚预览仍按需读取。
- `AcceptanceDialog` 改用共享 Select 组件与统一内容层样式。
- 不新增 MCP 工具或 REST 入口；不改任务状态机、验收规则与 FCVM 人工边界；无数据库迁移（新增配置字段有兼容默认值）。

## 验证

- 全量 lint、typecheck、单元/契约测试、build、Electron E2E 与 Windows 打包态验证结果见 `docs/v2.5.8-acceptance.md`；正式附件与 SHA-256 由最终 main 提交的 CI + release.yml 生成并在 GitHub/GitCode 发布。
- 2GB 档位使用本机低内存档位环境变量与历史本机样本口径；不冒称真实 2GB 虚拟机结果。
