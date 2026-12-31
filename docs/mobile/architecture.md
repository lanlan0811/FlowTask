# FlowTask Mobile — 架构设计（Android 1.2.2）

> 状态：**1.2.2 真机修复冻结（2027-01-01）**。1.2.0 新增应用锁、离线只读缓存 v2、系统本地通知、自动更新，并修复保险库与连接写入门禁；1.2.1 修复应用锁原生遮罩浮点转换崩溃与通知小图标；1.2.2 修复已校验下载回前台丢失与 PackageInstaller 结果 PendingIntent 不可变导致安装确认页无法打开的问题。版本 `1.2.2`（`versionCode=1020299`，标签 `mobile-v1.2.2`），桌面端最低要求仍为 `2.7.0`。不修改 `/mobile/v1`、WSS、Core、Gateway 或桌面端。
> 验收边界：1.2.2 完成自动化、契约、静态安全、依赖审计、HBuilderX 真实编译与同一 `main` 提交 CI。按用户 2027-01-01 明确决定，真机仅覆盖当前连接的 Android 14 实体设备（vivo V2357A，API 34）；Android 12/API 31 与第二台设备未执行，不写成通过。1.2.2 在测试设备的安装被 vivo 指纹/账号安全验证阻塞，安装与后续应用内升级真机复验待用户确认；未覆盖项见 [1.2.2 真机验收与发布记录](m12-07-real-device-acceptance.md)。
> 目标：Android 12（API 31）及以上正式签名 APK 1.2.2；手机通过局域网 HTTPS/WSS 连接桌面托管的 Mobile Gateway，完成授权范围内任务管理、只读运行监控、只读离线缓存与受控更新。
> 配套契约：[API 契约](api.md)、[安全基线](security.md)、[UI/UX 设计](FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md)、[M0 Core 映射](m0-core-mapping.md)、[1.2.2 发布说明](../../release/release-app-1.2.2.md)。1.2.0 功能以 `.dsh/plans/mobile-android-1.2.0.md` 为准；1.0.0/1.1.0 历史阶段记录保持不变。

### 1.2.0 增量

- **应用锁**：`flowtask-native` 注册 Activity 生命周期，冷启动/进程重建/后台超时进入不透明原生遮罩；使用平台 `BiometricPrompt` 允许强生物识别或设备锁屏凭据；无安全锁屏禁止启用，凭据移除后阻塞；启用即 `FLAG_SECURE`；通知路由经非导出代理 Activity 只记录首页布尔值。
- **离线只读缓存 v2**：`mobile-offline-cache.ts` 以 `mobile.cache.v2` 单记录保存首页、任务列表/树/详情、问题列表/详情、动态首屏；schemaVersion 2、1 MiB UTF-8、会话指纹、最早同步淘汰、v1 首页迁移、共享 DTO 校验、按权限清理与严格回退白名单；不缓存证据、Git、运行、Gate、审计。
- **系统本地通知**：`FlowTaskNotificationJobService` 使用 `JobScheduler` 周期任务，后台最小读取 `/mobile/v1/dashboard` 的 `attentionCount/generatedAt`；通知固定通用文案、私有锁屏可见性、显式首页 PendingIntent；`FlowTaskBootReceiver`/`FlowTaskAppUpdateReceiver` 负责重调度。
- **自动更新**：`update-service.ts` 负责稳定版本、资产/摘要/校验文件、双源选择与哈希一致性；原生公共客户端使用系统 CA 与官方域名/仓库路径白名单，最多 3 次逐跳复核重定向；流式下载并计算 SHA-256；安装前校验 APK 身份/版本/单签名者/固定证书，通过 `PackageInstaller` 用户确认安装。
- **保险库与闸门**：原生保险库统一 1 MiB、临时文件刷盘 + 原子移动、进程内可重入锁、带状态读取/按记录删除；缓存/偏好/通知状态按记录清理，安全记录才整库 fail closed；任务、问题、证据写入统一检查连接闸门。
- **回前台**：Tabs 页在解锁后验证会话、协调通知/更新、消费通知路由并触发可见页刷新；离线缓存命中统一显示“离线缓存，可能已过期 · 最后同步…”。

### 1.1.0 UI/UX 增量

- 视觉方向升级为 **Operational Glass 2.0**：保留深色海军蓝画布与靛蓝强调色，扩展表面/边框/排版/间距/圆角/状态/动效语义；内容表面以 `SolidSurface` 为主，玻璃仅用于底部导航、首页/连接摘要、Sheet/Dialog 与必要浮层。
- 新增 `AppPageHeader`、`SectionHeader`、`FormField`、`SegmentedControl`、`FilterChip`、`TaskPickerSheet`、`SettingRow`、`ProgressStepper` 等共享组件；新增 `services/mobile-presenters.ts` 集中中文状态映射，`state/mobile-navigation.ts` 与 `state/mobile-overlays.ts` 负责轻量跨 Tab 导航和弹层返回键。
- 任务 Tab 拆分“任务 / 问题与证据”，运行 Tab 拆分“运行 / 治理”；任务详情、编辑与进度统一为单 Sheet 步骤视图；新建问题与 Gate 查询复用现有任务查询能力，自动带出任务标识与修订号，不新增接口。
- 应用图标由 `apps/desktop/resources/icon.svg` 生成为四档传统图标与 Android 8+ 自适应前景/背景资源；生成脚本仅用于构建资源，不进入 App 运行时。
- 1.1.0 不修改数据库迁移、移动 API、WSS 协议、Gateway、Core、权限、Keystore、缓存或离线边界；桌面端版本不因本版本升级。

## 1. 目标与非目标

### 1.0.0 目标

- 正式包名 `cn.flowtask.mobile`，`versionName=1.0.0`，`minSdk=31`，仅 Android、uni-app x 蒸汽模式、Vue 3 + TypeScript + UTS、SVG 图标。
- P0 + P1 全部形成真实可用端到端功能：配对/重连/撤销、首页、任务、问题与文本/链接证据、运行只读、动态实时刷新、Gate/审计只读、设置/诊断、离线只读缓存。
- 安全回归、契约/静态架构、依赖审计、真实 HBuilder 编译与双端 CI 同一提交全绿；正式 APK 由固定证书签署，经 `release-app.yml` 核验后发布 GitHub 与 GitCode Release。真机矩阵/性能/可访问性未执行项按用户决定标为未验证，不冒充通过。

### 1.0.0 非目标与延后

- 不新增“项目”“负责人”“我的任务”等领域；任务按根任务分组、任务树、标签、状态、优先级组织。
- 不展示 Agent 在线数、进程存活推断或虚构运行状态。第三 Tab 名为“运行”，只展示 Core 已有认知会话/FCVM 与真实执行记录，明确“最近上报”和数据时间。
- 不开放移动端：人工验收、问题验证/关闭、FCVM 控制、Runner 命令、任务删除/移动/依赖编辑、验收标准写操作、Gate 管理/验证/放行/重试/回滚、数据库回滚、应用设置/模板/头脑风暴/设备管理等桌面或管理能力。
- 不做文件证据上传/下载；仅文本/链接证据新增与证据元数据/Git 证据只读。
- 不做本地通知、生物识别、多主机、完整离线增强、后台常驻实时连接、持久事件回放；AGSL 折射是可选增强，未通过验证不启用且不阻塞 1.0.0。

## 2. 进程与信任边界

```text
Android App（uni-app x / UTS 原生边界）
  → HTTPS + WSS（选定私有 IPv4，TLS 1.2+，固定本地 CA）
  → Mobile Gateway（Electron 主进程边界内独立 Fastify 实例，独立端口）
  → BackendHost 私有 RPC（core.call / 移动门面白名单）
  → utilityProcess：FlowTaskCore 应用/查询服务 + 本地 Fastify（仅 127.0.0.1）+ 认知运行时
  → SQLite（仅 utilityProcess 中的 Core 访问）
```

- **进程归属**：`FlowTaskCore`、SQLite、本机 REST/MCP 与认知运行时位于唯一的 Electron `utilityProcess`（`apps/desktop/src/main/backend-entry.ts`）。桌面主进程经 `BackendHost` 的私有 RPC 访问 Core。
- **Gateway 位置**：Mobile Gateway 是桌面主进程边界内的独立 Fastify 实例，源码位于 `apps/desktop/src/main/mobile-gateway/`；不是独立部署服务器，不持有第二套业务数据库，也不把本机 `/api/*`、`/mcp` 改为局域网监听。
- **依赖方向**：Gateway 只通过 Core 新移动门面调用业务；不得导入 `better-sqlite3`、Drizzle 表、`CoreContext`、Repository 或直接读/写 SQLite；不得通过通用 RPC 调用未列入移动白名单的方法。渲染层 IPC 不暴露移动门面。
- **安全状态隔离**：CA 私钥、设备 Token 哈希、设备权限与到期信息在 Gateway 自己的安全状态中，由 Windows DPAPI/严格 ACL 保护，放在 Core 业务数据库及其回滚/备份范围之外，避免恢复 Core 备份复活已撤销设备；设备 Token 明文不落盘。
- **生命周期**：Gateway 默认关闭；桌面用户主动启用并选定私有 IPv4 网卡后才监听；关闭开关或桌面退出/重启时立即停止监听、关闭连接并清理资源；无有效私有网卡时 fail closed，绝不回退 `0.0.0.0`、公网、UPnP 或端口转发。
- **本机边界**：现有 REST 继续只绑定 `127.0.0.1`；MCP 不暴露到局域网；桌面 UI 仍是人工验收、Gate 策略/人工审核与 FCVM 控制的唯一可信入口。

## 3. 仓库结构与模块边界

```text
FlowTask/
  apps/
    desktop/src/main/
      backend-entry.ts / backend-host.ts / backend-protocol.ts   # 现有 utilityProcess RPC
      mobile-gateway/                                           # 新增（M1/M2）：TLS、配对、设备状态、REST/WSS、QR
    mobile/                                                      # 现有 uni-app x Android 工程（占位）
      App.uvue / main.ts / manifest.json / pages.json / platformConfig.json
      uni_modules/                                               # 现有组件；新增 UTS 原生插件
      pages/ + components/ + composables/ + services/            # M3/M4 按阶段增加
  packages/
    mobile-contracts/                                           # 新增（M2-01）：纯 TS/JSON，无 Node/Electron/Core 依赖
    core/src/services/mobile/                                   # 新增（M1/M2）：移动受限查询、可信写入与移动 DTO 投影
    contracts/                                                   # 现有 domains；扩展 source=mobile、revision、deviceId
    api/                                                         # 现有本机 API/MCP，保持 127.0.0.1
  docs/mobile/
    architecture.md / api.md / security.md / FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md
    m0-core-mapping.md
```

- `packages/mobile-contracts` 是 `/mobile/v1` DTO、错误码、能力目录、枚举、分页/幂等/修订语义的唯一来源，桌面 Gateway 与手机端共享样例/校验器，CI 做漂移检查。
- Core 领域规则、状态机、权限相关不变量和持久化仍集中在 `packages/core`；Gateway 仅做认证、能力检查、传输校验/限流、DTO 投影和错误脱敏，不复制规则。
- 手机业务页面不直接依赖原生凭证/扫码/证书固定细节；这些能力封装在 `uni_modules` 与 `services/` 适配层，只暴露最小接口边界。

## 4. TLS、配对与设备凭证（架构摘要）

详细安全要求见 [security.md](security.md)，接口见 [api.md](api.md)。

1. 每次桌面安装生成独立本地 CA；CA 私钥由 Windows DPAPI 保护。为当前选定私有 IPv4 签发带 IP SAN 的短期叶证书；REST 与 WSS 共用同一证书链/有效期/IP SAN/主机名与 CA 公钥指纹校验。
2. 二维码由桌面本地生成，只含 `host/port/apiVersion/serverId/challengeId/challengeSecret/caFingerprint`，绝不包含设备 Token 或长期凭证。挑战 2 分钟有效、单次使用、原子消费、错误次数限制、按设备和 IP 限速。
3. 桌面 UI 明确批准后，手机凭请求专属轮询秘密一次领取设备 Token；Token 为 256 位随机值，无刷新 Token，90 天到期，Gateway 只存哈希。未批准/被拒绝不签发。领取成功响应丢失时必须重新配对。
4. 设备凭证由 Android Keystore 中不可导出的密钥做 AES-GCM 加密；明文不得进入 `uni.setStorage`、普通文件、日志、崩溃报告、二维码或系统备份。Keystore 失效/密文损坏 fail closed，清除凭证并重新配对。Android release 禁用明文流量。
5. 撤销由 Gateway 负责并立即生效：REST 请求拒绝、现有 WSS 立即关闭；设备状态/权限/哈希/到期存在 Gateway 安全状态，不进入 Core 可回滚数据和备份。业务审计经 Core 可信入口记录 `source=mobile`、稳定 `deviceId` 与动作。

## 5. API 与事件架构

- **REST 是权威**：基础路径 `/mobile/v1`；组别为配对/设备/连接、Dashboard/Attention/Activity、Tasks、Issues/Evidence/Git、Cognitive 只读、Gate/Audit 只读。完整路由、能力、错误、幂等、修订、上限见 [api.md](api.md)。
- **移除的旧路由**：`/projects`、`/agents`、`/agents/activity`、问题验证/关闭、文件证据上传/下载/附件、Gate/FCVM 控制、任务验收/删除/移动/依赖/验收标准写入等一律不实现。
- **Core 新增能力**（M1/M2）：
  - 可信 `source=mobile` + `deviceId` 写入/审计入口（M1-04 打基础，M2-02 完整增加任务/问题修订号并在事务内 CAS）；
  - 任务创建、进度、问题创建、证据提交的 `Idempotency-Key` 幂等结果表（M2-03）；
  - 受限查询服务：Dashboard 统计、关注项、动态、受限任务树、分页证据/Git、运行页/Gate/审计移动投影（M2-03/M2-04）；
  - 所有移动读取只返回移动 DTO 白名单，不返回原始数据库行、文件/Git 绝对或相对路径、策略命令、Runner 原始日志、原始审计快照。
- **写规则**：写操作经 Core 服务并强制 `expectedRevision`/幂等键；状态流转与人工验收/Gate/FCVM 边界仍由 Core 强制；冲突返回 409，不静默覆盖。
- **WSS**：`GET /mobile/v1/events` 仅发送变更通知（`task.changed`、`issue.changed`、`evidence.changed`、`git.changed`、`cognitive.changed`、`delivery_gate.changed`、`dashboard.changed`、`activity.changed`）；不发送完整敏感资源、不做持久回放、不接受客户端任意订阅扩权。客户端收到事件仅失效相关查询并通过 REST 重取。撤销/关闭/权限变更立即关闭连接；前台恢复/重连先重新认证与刷新。
- **错误与诊断**：统一错误体、`requestId`、白名单错误码与脱敏；不泄露堆栈、SQL、路径、Token、环境变量。限流、超时、请求/响应大小上限与分页上限见 API 文档。

## 6. Android 客户端架构

### 6.1 平台与技术

| 领域 | 1.0.0 选定 |
|---|---|
| 平台 | 仅 Android；最低 API 31（Android 12）；不维护 iOS/HarmonyOS/Web/小程序 |
| 工程 | `apps/mobile`，uni-app x 蒸汽模式，Vue 3 + TypeScript（`.uvue`） |
| 原生边界 | UTS Android 插件封装：安全网络（HTTPS/WSS 固定）、Keystore 凭证/缓存加密、相机扫码与本地解码、Glass 材质增强；业务页面不接触底层细节 |
| 网络 | 原生固定校验网络层；`sslVerify:false`、信任所有证书、用户 CA 绕过、明文放行一律禁止；release Android Manifest 禁止明文流量 |
| 凭证/缓存 | Android Keystore 不可导出密钥 AES-GCM；只读缓存加密，显示最后成功同步时间与过期标记 |
| 状态/查询 | 类型化 REST Client + 轻量查询缓存/失效；WSS 仅做失效通知；UI 状态用 Vue 响应式 |
| UI | uni-app x 内置组件 + 自研 Glass 组件与 Solid 降级；项目内 SVG 图标，不使用 emoji；M3-01 验证五 Tab 悬浮导航/返回/键盘/Insets |
| 构建 | 锁定 HBuilder V 5.41+ 实际版本（M0 确认），本机云打包；CI 只做无头编译检查，不执行云打包、不持签名证书 |

### 6.2 信息架构

导航固定为五个主 Tab：**首页、任务、运行、动态、设置**。

- 首页：连接状态、最后同步、真实任务状态计数、依赖阻塞计数、待处理事项、最近动态；不显示项目数/Agent 在线数。
- 任务：按根任务分组、筛选/搜索、任务树、任务详情、新建、编辑、进度；没有“项目筛选”“负责人”“我的任务”。问题与文本/链接证据在任务/问题关联入口中；不提供删除/移动/依赖编辑/验收标准编辑。
- 运行：认知会话/FCVM 只读列表与详情、真实周期/内环记录，以及 Gate 运行元数据入口；明确“最近上报”和数据时间，无 Agent 在线数/存活推断/控制按钮。
- 动态：Core 权威活动聚合历史与前台 WSS 失效刷新；不拉回用户滚动位置，不展示虚构 Agent 活动。
- 设置：当前主机/当前设备/权限、重新配对、断开并清除本机凭证、撤销当前设备、诊断摘要、关于、减少动效；其他已配对设备仅在桌面端管理；无通知/多主机/生物识别等 P2 空壳开关。

### 6.3 离线与缓存

- 1.0.0 采用“只读离线缓存，不做离线写入队列”：缓存经 Keystore 加密，只保存已成功同步的只读数据；显示最后成功同步时间、数据时间与“可能已过期”。
- 主机不可用、TLS 不匹配、设备撤销、权限不足、版本不兼容分别给出可执行反馈；任何离线/未认证状态禁用全部写操作。
- 恢复连接或回到前台：先重新认证（固定 CA/设备状态）并刷新关键数据，再恢复写。清除凭证时同步清理相应缓存；Keystore 失效/密文损坏 fail closed。
- 不承诺后台/锁屏期间实时连接；不做本地通知与持久事件回放。

### 6.4 Glass 与可访问性

- Android 12 使用经真机验证的磨砂/实色降级（保持布局、圆角、颜色语义与交互反馈，不弹打扰提示）；Android 13+ 仅在背景采样、滚动、触摸、性能全部通过后启用 AGSL，未通过不启用、不宣传为真实折射。
- `Glass Playground` 仅开发验收入口，不进正式导航；玻璃不用于密集长文本/列表主体；状态不能只靠颜色表达。
- TalkBack 可访问名称/语义、字体放大不截断关键状态、触控目标至少 48dp、系统返回键/弹层关闭顺序、键盘不遮挡输入/确认、减少动效、对比度与长任务树/长列表性能在 API31/33+ 真机验收。

## 7. 实施阶段与退出条件

实施顺序以 `.dsh/plans/mobile-android-1.0.0.md` §4 与 FlowTask M0–M6 任务树为准：

| 阶段 | 目标 | 退出条件摘要 |
|---|---|---|
| M0 | 工具链与契约冻结 | 真实签名测试 APK、AppID、HBuilder/UTS/无头编译、runner、设备矩阵；路由映射与契约冻结。**未退出不得开始业务页面** |
| M1 | 安全连接 | Gateway 生命周期/私有网卡/TLS/配对/设备权限/即时撤销/审计/桌面 UI；Android 安全网络/Keystore/扫码与连接页；安全真机验收 |
| M2 | Core 与移动 API | mobile-contracts、source=mobile、修订/CAS、幂等、受限查询、REST/WSS、迁移与桌面零破坏 |
| M3 | 任务管理与 UI 基础 | Glass/五 Tab、加密只读缓存、首页、任务、问题/证据、Android 12 可访问性完整验收 |
| M4 | 实时与运行监控 | WSS 重连/失效、动态、运行/FCVM/Gate/审计只读、设置/诊断；P1 全页面可达与实时一致性 |
| M5 | 加固与候选版 | 安全/功能/设备矩阵/性能/热量/功耗/可访问性、文档、AGSL 决策、候选版用户确认 |
| M6 | 1.0.0 发布 | ci-app.yml/ci.yml 全绿、release-app.yml 核验、人工审批、正式 APK 发布后复验与 FlowTask 交付门禁 |

P2（本地通知、生物识别、多主机、完整离线增强、后台常驻实时、未通过验证的 AGSL 等）不阻塞 1.0.0；未进入实现，不得以空壳/开关出现。

## 8. 架构验收标准

- Android 仅 API 31+；`apps/mobile` 仅 `APP-ANDROID`、Vapor 模式、`minSdkVersion=31`；包名/版本由单一来源生成并校验。
- Gateway 默认关闭、由桌面进程托管、只绑定用户选定私有 IPv4；关闭/退出立即停监听并断开；现有本机 REST/MCP 仍仅监听回环。
- Gateway 只通过 Core 移动门面调用业务服务，不直接访问 SQLite；`source=mobile`、设备 ID 与审计归属由 Core/Gateway 可信构造，客户端不可伪造。
- `/mobile/v1` 只包含冻结路由；所有移动路由执行设备认证、到期检查、能力检查、Schema/上限/限流/超时/脱敏；移除旧 `projects/agents/验证/文件证据/管理控制` 路由。
- 配对 2 分钟、一次性、原子消费、审批后领取一次 Token；Token 只存哈希、无 refresh、90 天到期；撤销后 REST 立即拒绝且 WSS 立即关闭。
- Android 凭证 Keystore AES-GCM，明文不入 Storage/普通文件/日志/备份；Keystore/密文异常 fail closed；TLS 固定/链/有效期/IP SAN/主机名与明文拒绝由自动化、静态审计与已执行的原生边界测试覆盖。
- 五 Tab 页面与 P0/P1 功能已实现；离线只读、过期标记、断线禁写、恢复先认证刷新与冲突不覆盖由自动化覆盖；真实 API31/33+ 设备、TalkBack 全量、低性能/省电模式与性能功耗按用户决定跳过并标未验证。
- 文档现状、API 契约、Core 映射、验收证据与正式 APK 一致；桌面端 `ci.yml` 与移动端 `ci-app.yml` 对同一 `main` 提交全绿，`release-app.yml` 核验签名/包名/版本/哈希后发布，FCVM 交付门禁按真实结果处理。
