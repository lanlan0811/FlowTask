# DSH Visualizer 能力扩展技术设计
## Artifact Center —— AI 执行产物中心

- 文档类型：技术设计与开发实施规范
- 所属项目：FlowTask / DSH Visualizer
- 扩展名称：Artifact Center
- 建议文档路径：`docs/dsh-visualizer-artifact-center.md`
- 设计原则：事件驱动、产物可追溯、只读观察、渐进扩展
- 状态：已实施（v2.7.18）

---

# 1. 项目背景

## 1.1 当前能力

DSH Visualizer 是一个用于观察 DSH AI Agent 执行过程的可视化插件。

当前采用以 Session 为中心的执行观察模型，通过监听 DSH 实时事件与读取原生 Session 历史数据，建立统一的执行过程模型。

现有核心能力包括：

- Session 实时发现与历史查询。
- Agent、Turn、Tool Call、Tool Result 等执行事件采集。
- 多 Agent 父子关系识别。
- 执行树、时间轴、动态流程图。
- 事件归并、重复事件处理和历史恢复。
- 执行节点详情与原始证据查看。
- 基于 Session 历史事件的执行回放。
- 插件独立 SQLite 缓存。

当前系统主要解决：

**AI Agent 实际执行了什么？执行顺序是什么？发生了什么错误？**

但还存在一个重要的信息缺口：

用户能够看到 Agent 调用了什么工具，却不一定能够直观看到这些工具产生了什么成果。

例如：

- Agent 修改了哪些文件？
- 修改前后的代码有什么区别？
- Agent 生成了什么页面？
- 它产生了哪些图片、文档和报告？
- 某个测试结果来自哪次执行？
- 某个产物是哪个 Agent、哪个工具调用生成的？
- 后续修改是否覆盖了之前的成果？

因此，需要增加一个与执行过程关联的产物观测层。

## 1.2 扩展目标

新增 Artifact Center（执行产物中心）。

核心目标：

**将 AI Agent 在 Session 执行过程中产生的文件、代码变更、页面、图片、文档、报告和其他可识别成果，转化为可浏览、可预览、可比较、可追溯的结构化产物。**

Artifact Center 不负责执行 Agent，也不负责修改项目文件。

它负责发现、整理、关联和展示已经产生的成果。

## 1.3 产品定位

扩展后的 DSH Visualizer 由两个相互关联的观察体系组成：

| 观察体系 | 核心对象 | 解决的问题 |
|---|---|---|
| Execution Observatory | Event、Agent、Turn、Tool | Agent 实际执行了什么 |
| Artifact Center | Artifact、Version、Source | Agent 执行产生了什么成果 |

二者通过 Session、Agent、事件序号、Tool Call ID 和来源标识关联。

最终形成：

**执行事实 → 产物发现 → 产物版本 → 来源追溯 → 执行回放**

---

# 2. 设计原则

## 2.1 DSH 原生 Session 仍然是执行事实源

不得因为新增 Artifact Center 而改变现有数据架构。

数据职责：

- DSH Session：原生执行历史事实。
- DSH 实时事件：当前执行过程的实时观察信号。
- Artifact Center：从执行事件、工具结果和可访问的产物来源中提取的派生信息。
- Visualizer SQLite：产物索引、元数据、关联关系、版本信息及必要的本地缓存。

SQLite 中的 Artifact 记录不是 DSH 执行事实的替代品。

如果缓存丢失，应当允许系统重新从可用的 Session 历史和产物来源恢复索引。

对于已经删除或无法再次访问的文件，不得假装能够恢复其内容。

## 2.2 产物必须有真实来源

Artifact 不能仅仅因为模型输出了“已经生成文件”就被认定为真实成果。

每个产物必须有明确的来源证据，例如：

- DSH Tool Call。
- Tool Result。
- DSH Session Event。
- 可验证的文件系统状态。
- 可验证的版本控制变更。
- 明确关联的外部资源。

对于来源尚未验证的产物，应标记为 `unverified`，不得显示为已验证成果。

## 2.3 保持只读观察边界

Artifact Center 默认只允许：

- 查询产物。
- 读取经过授权的文件。
- 生成本地预览。
- 比较版本。
- 查看来源事件。
- 导出经过安全处理的产物元数据。

不允许：

- 直接调用 Agent。
- 自动执行 Tool Call。
- 修改 Agent 工作目录。
- 覆盖原始文件。
- 删除 DSH Session。
- 自动提交 Git。
- 代替用户执行部署或发布。

如未来需要提供人工反馈或审批，应通过 DSH 原生交互机制或 FlowTask 已有的任务、验收、决策模块完成，不应将其混入只读观察模块。

## 2.4 不采集隐藏模型推理内容

Artifact Center 不应依赖或展示隐藏模型推理内容。

允许展示：

- 用户公开输入。
- Agent 公开输出。
- Tool Call 和 Tool Result。
- 文件变更。
- 执行状态。
- 结构化分析结果。
- 测试报告。
- 错误信息。
- 明确公开的执行摘要。

不得将隐藏 reasoning 作为产物来源或普通调试数据持久化。

## 2.5 不重复保存不必要的大文件

Artifact Center 首先保存元数据和来源信息。

对于文件内容，优先使用受控引用，而不是无条件复制到 SQLite。

大文件、图片、视频和二进制资源需要独立的存储策略。

---

# 3. 总体架构

## 3.1 架构图

```text
                 DSH Runtime
                      |
          +-----------+-----------+
          |                       |
    Live Runtime Events     Native Session
          |                  Event History
          |                       |
          +-----------+-----------+
                      |
              Event Collector
                      |
              Session Model
                      |
              Artifact Detector
                      |
             Artifact Extractor
                      |
              Artifact Registry
                      |
             Provenance Resolver
                      |
              Artifact Store
                      |
             +--------+--------+
             |                 |
       Artifact Browser   Artifact Timeline
             |                 |
             +--------+--------+
                      |
              Unified Inspector
                      |
              Execution Explorer
```

## 3.2 模块职责

| 模块 | 职责 |
|---|---|
| Event Collector | 采集实时事件和 Session 历史 |
| Session Model | 统一归并执行事实 |
| Artifact Detector | 识别潜在产物 |
| Artifact Extractor | 提取产物元数据 |
| Provenance Resolver | 建立产物与执行事件的来源关系 |
| Artifact Registry | 管理产物索引和版本 |
| Artifact Store | SQLite 持久化和缓存管理 |
| Preview Service | 生成安全的本地预览 |
| Artifact Browser | 产物浏览与搜索 |
| Artifact Timeline | 展示产物生成时间线 |
| Unified Inspector | 展示产物、来源、版本和执行证据 |

## 3.3 建议目录结构

在现有：

`packages/dsh-visualizer-plugin/src/`

内部渐进扩展，不新建第二个 DSH 插件。

建议结构：

```text
src/
├── host.ts
├── service.ts
├── model.ts
├── store.ts
├── protocol.ts
├── client.tsx
│
├── artifact/
│   ├── types.ts
│   ├── detector.ts
│   ├── extractor.ts
│   ├── registry.ts
│   ├── provenance.ts
│   ├── versioning.ts
│   ├── preview.ts
│   ├── security.ts
│   ├── artifact-store.ts
│   └── artifact-service.ts
│
├── components/
│   ├── ArtifactCenter.tsx
│   ├── ArtifactBrowser.tsx
│   ├── ArtifactCard.tsx
│   ├── ArtifactDetail.tsx
│   ├── ArtifactTimeline.tsx
│   ├── ArtifactPreview.tsx
│   ├── DiffViewer.tsx
│   └── ProvenancePanel.tsx
│
└── tests/
    ├── artifact-detector.test.ts
    ├── artifact-extractor.test.ts
    ├── artifact-provenance.test.ts
    ├── artifact-versioning.test.ts
    ├── artifact-store.test.ts
    └── artifact-security.test.ts
```

以上为建议目录。实际开发应先检查现有模块的职责和导出方式，避免重复建设已有能力。

---

# 4. 核心数据模型

## 4.1 Artifact

Artifact 表示一个可以被识别、浏览和追溯的执行产物。

建议 TypeScript 类型：

```ts
export type ArtifactType =
  | 'file'
  | 'code'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'web-page'
  | 'report'
  | 'test-result'
  | 'dataset'
  | 'diagram'
  | 'other';

export type ArtifactStatus =
  | 'detected'
  | 'available'
  | 'updated'
  | 'deleted'
  | 'unavailable'
  | 'unverified';

export interface Artifact {
  id: string;

  sessionId: string;

  type: ArtifactType;
  status: ArtifactStatus;

  name: string;
  displayName?: string;

  mimeType?: string;
  extension?: string;

  uri?: string;
  relativePath?: string;

  sizeBytes?: number;
  contentHash?: string;

  createdAt: number;
  updatedAt: number;

  firstEventSeq?: number;
  latestEventSeq?: number;

  sourceAgentId?: string;
  sourceToolCallId?: string;

  latestVersionId?: string;

  metadata: Record<string, unknown>;
}
```

字段说明：

- `id`：Visualizer 内部稳定 ID。
- `sessionId`：所属 DSH Session。
- `type`：产物类型。
- `status`：产物当前可验证状态。
- `uri`：受控资源引用，不应直接暴露任意文件系统路径。
- `contentHash`：用于识别内容变化。
- `firstEventSeq`：首次发现的关联事件。
- `latestEventSeq`：最近一次更新对应的事件。
- `sourceAgentId`：来源 Agent。
- `sourceToolCallId`：来源工具调用。
- `metadata`：类型相关的安全元数据。

## 4.2 ArtifactVersion

同一个 Artifact 可以有多个版本。

例如：

```text
index.html
  ├── Version 1：首次生成
  ├── Version 2：修改布局
  ├── Version 3：修复交互
  └── Version 4：最终版本
```

建议类型：

```ts
export interface ArtifactVersion {
  id: string;

  artifactId: string;
  sessionId: string;

  version: number;

  contentHash?: string;
  sizeBytes?: number;

  sourceEventSeq?: number;
  sourceToolCallId?: string;

  createdAt: number;

  changeType:
    | 'created'
    | 'modified'
    | 'deleted'
    | 'restored'
    | 'unknown';

  snapshotRef?: string;

  metadata: Record<string, unknown>;
}
```

重要约束：

1. 不得因为文件修改时间改变就直接认定产生了新版本。
2. 优先通过内容 Hash 判断是否发生实际变化。
3. 无法获取内容时，应标记版本变化为 `unknown`，而不是猜测。
4. 文件内容快照是否保存由存储策略决定。
5. 不允许 Artifact Versioning 修改原始文件。

## 4.3 ArtifactProvenance

这是整个扩展最重要的数据结构之一。

它用于回答：

**这个产物究竟是谁、通过什么操作、在什么执行阶段产生的？**

```ts
export interface ArtifactProvenance {
  id: string;

  artifactId: string;
  artifactVersionId?: string;

  sessionId: string;

  agentId?: string;
  parentAgentId?: string;

  turnId?: string;

  eventSeq?: number;
  toolCallId?: string;

  sourceType:
    | 'tool-result'
    | 'session-event'
    | 'filesystem'
    | 'git'
    | 'external-resource'
    | 'manual';

  sourceRef?: string;

  confidence:
    | 'verified'
    | 'correlated'
    | 'unverified';

  createdAt: number;

  evidence: Record<string, unknown>;
}
```

来源可信度：

| 等级 | 含义 |
|---|---|
| verified | 有明确来源证据 |
| correlated | 根据可验证关联关系建立 |
| unverified | 尚未验证来源 |

严禁把 `correlated` 或 `unverified` 伪装成 `verified`。

## 4.4 ArtifactRelation

用于建立产物之间的关系：

```ts
export interface ArtifactRelation {
  id: string;

  sourceArtifactId: string;
  targetArtifactId: string;

  relationType:
    | 'derived-from'
    | 'references'
    | 'supersedes'
    | 'contains'
    | 'related-to';

  createdAt: number;
}
```

例如：

```text
设计方案.md
      |
      | derived-from
      v
index.html
      |
      | references
      v
assets/banner.png
```

关系必须有真实证据或明确的人工标注，不能仅凭文件名相似推断。

---

# 5. Artifact 发现机制

## 5.1 发现原则

Artifact Detector 采用事件驱动机制。

它不主动执行 Agent 工具，也不通过模型推理猜测文件。

主要从以下来源发现产物：

1. DSH Session 历史事件。
2. DSH 实时事件。
3. Tool Call 参数。
4. Tool Result 内容。
5. 明确公开的 Agent 输出。
6. 经授权访问的文件系统。
7. 可选的 Git 变更信息。

注意：具体事件名称、字段和工具结果格式必须以当前 DSH 运行时实际支持的 API 为准。

不得假设所有 DSH 版本都有统一的文件修改事件。

## 5.2 事件适配层

建议建立统一适配器：

```ts
export interface ArtifactEventAdapter {
  supports(event: unknown): boolean;

  extract(
    event: unknown
  ): Promise<ArtifactCandidate[]>;
}

export interface ArtifactCandidate {
  sessionId: string;

  type: ArtifactType;

  name: string;

  uri?: string;
  relativePath?: string;

  sourceEventSeq?: number;
  sourceToolCallId?: string;

  sourceAgentId?: string;

  confidence:
    | 'verified'
    | 'correlated'
    | 'unverified';

  metadata: Record<string, unknown>;
}
```

不同工具可以使用不同 Adapter：

```text
File Tool Adapter
  ├── 文件读取
  ├── 文件创建
  ├── 文件修改
  └── 文件删除

Image Tool Adapter
  ├── 图片生成
  └── 图片处理

Browser Tool Adapter
  ├── 页面生成
  └── 页面资源

Test Tool Adapter
  ├── 测试执行
  └── 测试报告

Git Adapter
  ├── 文件变更
  ├── Diff
  └── Commit
```

Adapter 必须明确声明能力。

对于未知工具，保留原始执行事件即可，不要强行猜测其产物。

## 5.3 Artifact Candidate 生命周期

```text
事件到达
   |
   v
识别潜在产物
   |
   v
安全校验
   |
   v
解析资源引用
   |
   v
验证资源是否存在
   |
   v
计算内容 Hash（允许时）
   |
   v
关联来源事件
   |
   v
创建或更新 Artifact
   |
   v
生成 ArtifactVersion
   |
   v
推送前端更新
```

如果资源暂时不可访问：

- 保留产物发现记录。
- 状态设置为 `unavailable` 或 `unverified`。
- 不得伪造预览。
- 后续允许重新验证。

## 5.4 避免重复产物

需要建立稳定的产物识别策略。

优先级：

1. 可信的文件 URI 或规范化相对路径。
2. Session ID + 资源身份。
3. 内容 Hash。
4. 来源工具调用和来源事件。
5. 必要时创建独立 Artifact。

不能只通过文件名判断两个产物相同。

两个不同目录中的 `index.html` 可能完全不同。

不同 Session 对同一个文件的修改也必须保留各自的来源记录。

---

# 6. 文件与资源访问安全

## 6.1 安全边界

Artifact Center 需要访问本地资源，但不能因此获得任意文件读取能力。

必须建立受控的 Resource Resolver。

允许访问的资源必须满足：

- 来源于明确的 DSH 工具结果或授权工作目录。
- 规范化路径后仍位于授权根目录内。
- 不允许通过 `..` 穿越目录。
- 不允许通过符号链接逃逸授权目录。
- 不允许默认访问系统敏感目录。
- 不允许从任意外部 URL 自动下载资源。

不能只使用字符串前缀检查路径。

应使用文件系统真实路径解析，并在读取时再次验证边界。

## 6.2 MIME 与文件类型

文件扩展名不能作为唯一安全依据。

需要：

- 检测真实 MIME。
- 对 HTML、SVG 等主动内容采用隔离预览。
- 默认不执行产物中的 JavaScript。
- 不加载未授权的外部资源。
- 防止 HTML 中的脚本访问 Host API。
- 限制图片、视频和文档解析器的资源消耗。

## 6.3 敏感信息处理

所有产物元数据和预览内容都必须经过统一安全处理。

默认隐藏或脱敏：

- API Key。
- Token。
- Password。
- Authorization。
- Cookie。
- 私钥。
- 数据库连接字符串。
- 个人身份信息。
- 其他凭据和敏感内容。

脱敏应当在持久化之前执行。

原始敏感数据不得因为用户打开 Event Inspector 或 Artifact Inspector 而重新暴露。

## 6.4 大文件处理

建议默认策略：

| 文件类型 | 默认行为 |
|---|---|
| 代码文件 | 受限文本预览 |
| Markdown | 安全 Markdown 渲染 |
| 图片 | 缩略图和受控预览 |
| PDF | 受限预览 |
| 视频 | 元数据和受控播放 |
| 音频 | 元数据和受控播放 |
| 压缩包 | 仅显示元数据 |
| 二进制文件 | 不直接解析 |
| 未知文件 | 显示类型和大小 |

文件大小、解析时间、缩略图尺寸和缓存容量均需要配置上限。

---

# 7. 数据库设计

Artifact Center 使用现有 Visualizer 独立 SQLite 数据库。

不得另建一个与现有 Store 无关的数据库，除非后续性能验证证明有必要。

建议新增表：

## 7.1 artifacts

```sql
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,

  type TEXT NOT NULL,
  status TEXT NOT NULL,

  name TEXT NOT NULL,
  display_name TEXT,

  mime_type TEXT,
  extension TEXT,

  resource_ref TEXT,
  relative_path TEXT,

  size_bytes INTEGER,
  content_hash TEXT,

  first_event_seq INTEGER,
  latest_event_seq INTEGER,

  source_agent_id TEXT,
  source_tool_call_id TEXT,

  latest_version_id TEXT,

  metadata_json TEXT NOT NULL,

  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_artifacts_session
ON artifacts(session_id, updated_at);

CREATE INDEX idx_artifacts_hash
ON artifacts(session_id, content_hash);
```

## 7.2 artifact_versions

```sql
CREATE TABLE artifact_versions (
  id TEXT PRIMARY KEY,

  artifact_id TEXT NOT NULL,
  session_id TEXT NOT NULL,

  version INTEGER NOT NULL,

  content_hash TEXT,
  size_bytes INTEGER,

  source_event_seq INTEGER,
  source_tool_call_id TEXT,

  change_type TEXT NOT NULL,

  snapshot_ref TEXT,
  metadata_json TEXT NOT NULL,

  created_at INTEGER NOT NULL,

  UNIQUE(artifact_id, version)
);
```

## 7.3 artifact_provenance

```sql
CREATE TABLE artifact_provenance (
  id TEXT PRIMARY KEY,

  artifact_id TEXT NOT NULL,
  artifact_version_id TEXT,

  session_id TEXT NOT NULL,

  agent_id TEXT,
  parent_agent_id TEXT,
  turn_id TEXT,

  event_seq INTEGER,
  tool_call_id TEXT,

  source_type TEXT NOT NULL,
  source_ref TEXT,

  confidence TEXT NOT NULL,

  evidence_json TEXT NOT NULL,

  created_at INTEGER NOT NULL
);

CREATE INDEX idx_artifact_provenance_artifact
ON artifact_provenance(artifact_id);

CREATE INDEX idx_artifact_provenance_event
ON artifact_provenance(session_id, event_seq);
```

## 7.4 artifact_relations

```sql
CREATE TABLE artifact_relations (
  id TEXT PRIMARY KEY,

  source_artifact_id TEXT NOT NULL,
  target_artifact_id TEXT NOT NULL,

  relation_type TEXT NOT NULL,

  created_at INTEGER NOT NULL,

  UNIQUE(
    source_artifact_id,
    target_artifact_id,
    relation_type
  )
);
```

## 7.5 数据迁移要求

- 使用现有数据库迁移机制。
- 迁移必须可重复执行。
- 不得删除现有 Session 数据。
- 新表应有合理索引。
- 迁移失败不得影响原有 Visualizer 基本功能。
- 必须测试旧版本数据库升级。
- 必须测试缓存重建和数据库恢复。

---

# 8. 前端产品设计

## 8.1 整体信息架构

现有 DSH Visualizer 的 Session Explorer 和三种执行视图继续保留。

新增 Artifact Center。

建议主导航：

```text
DSH Visualizer
│
├── Sessions
│    ├── Session List
│    └── Session Detail
│
├── Execution
│    ├── Flow Graph
│    ├── Timeline
│    ├── Execution Tree
│    └── Event Ledger
│
└── Artifacts
     ├── All Artifacts
     ├── Files
     ├── Images
     ├── Documents
     ├── Reports
     └── Versions
```

Artifact Center 可以作为独立主视图，也可以作为 Session Detail 的一个 Tab。

建议第一版优先采用 Session Detail 内的 Artifacts Tab。

这样能够保证产物始终有明确的 Session 上下文，不会过早引入跨 Session 的复杂聚合。

## 8.2 Artifact Browser

产物浏览器需要提供：

- 列表和网格布局。
- 类型筛选。
- 名称搜索。
- Agent 筛选。
- 时间范围筛选。
- 产物状态筛选。
- 来源可信度筛选。
- 按更新时间排序。
- 按产物类型分组。

每张 Artifact Card 显示：

- 产物名称。
- 文件类型。
- 文件大小。
- 当前状态。
- 来源 Agent。
- 来源工具。
- 最后更新时间。
- 版本数量。
- 来源可信度。

卡片不应仅仅追求视觉效果。

必须让用户能够迅速回答：

这个产物是什么、来自哪里、是否真实存在、是否经过验证。

## 8.3 Artifact Detail

点击产物后进入统一详情面板。

建议分为四个区域：

### Overview

显示：

- 产物基本信息。
- 当前版本。
- 文件状态。
- 类型和大小。
- 创建与修改时间。

### Preview

根据文件类型提供受限预览：

- Code Viewer。
- Markdown Viewer。
- Image Viewer。
- PDF Viewer。
- HTML Preview。
- Report Viewer。

HTML 预览必须隔离执行环境，不得直接在拥有 Host 权限的页面上下文中执行不可信内容。

### Versions

展示版本变化：

```text
Version 1
  首次创建
      |
Version 2
  修改布局
      |
Version 3
  修复交互
      |
Version 4
  最新版本
```

支持查看版本之间的差异。

### Provenance

展示来源链：

```text
Session
  |
Agent
  |
Turn
  |
Tool Call
  |
Tool Result
  |
Artifact
  |
Artifact Version
```

每个来源节点均可跳转到 DSH Visualizer 对应执行事件。

## 8.4 Artifact Timeline

新增产物时间线，与现有执行时间轴共享时间范围。

示例：

```text
10:00  Agent 开始执行
  |
10:01  读取项目文件
  |
10:02  发现问题
  |
10:03  生成设计方案.md
  |
10:04  修改 index.html
  |
10:05  生成页面预览
  |
10:06  运行测试
  |
10:07  生成测试报告
```

点击产物事件：

- 定位对应执行事件。
- 定位对应 Agent。
- 显示对应版本。
- 打开 Artifact Inspector。

点击执行事件：

- 显示关联产物。
- 支持跳转产物详情。

执行时间线与产物时间线必须共享 Session 和事件定位机制。

## 8.5 统一检查器

Execution Inspector 和 Artifact Inspector 应当逐步统一。

选中执行节点时：

- 显示执行详情。
- 显示该节点产生或关联的产物。

选中产物时：

- 显示产物详情。
- 显示生成它的执行节点。
- 显示对应 Tool Call 和 Tool Result。

这样可以实现双向追溯。

---

# 9. Host 与 Client 通信协议

继续使用现有 DSH 插件 Host/Client 通信架构。

Client 不应直接访问 SQLite，也不应直接读取任意本地文件。

Host 负责：

- 查询 Artifact 元数据。
- 读取受控资源。
- 生成预览。
- 查询版本。
- 查询来源事件。
- 推送产物变化通知。

建议增加以下 API。

## 9.1 查询产物

```http
GET /api/artifacts?sessionId={sessionId}
```

支持参数：

- `type`
- `status`
- `agentId`
- `keyword`
- `limit`
- `cursor`

## 9.2 查询产物详情

```http
GET /api/artifacts/{artifactId}
```

## 9.3 查询版本

```http
GET /api/artifacts/{artifactId}/versions
```

## 9.4 查询版本差异

```http
GET /api/artifacts/{artifactId}/diff?from={versionId}&to={versionId}
```

## 9.5 查询来源

```http
GET /api/artifacts/{artifactId}/provenance
```

## 9.6 获取预览

```http
GET /api/artifacts/{artifactId}/preview
```

必须经过资源授权、MIME 校验、大小限制和安全处理。

不得直接接受任意文件路径作为请求参数。

## 9.7 实时事件

沿用现有插件实时通知机制，增加：

```ts
export type ArtifactNotification =
  | {
      type: 'artifact.created';
      artifactId: string;
      sessionId: string;
    }
  | {
      type: 'artifact.updated';
      artifactId: string;
      sessionId: string;
    }
  | {
      type: 'artifact.version.created';
      artifactId: string;
      versionId: string;
    }
  | {
      type: 'artifact.unavailable';
      artifactId: string;
      sessionId: string;
    };
```

通知只传递标识和必要状态。

大型文件内容不得通过实时通知传输。

---

# 10. 与现有执行模型的关联

Artifact Center 不应建立一套独立的 Agent 执行模型。

它必须复用现有 Session Model。

关联关系：

```text
Session
  |
  +-- Agent
  |     |
  |     +-- Turn
  |           |
  |           +-- Tool Call
  |           |     |
  |           |     +-- Tool Result
  |           |             |
  |           |             +-- Artifact
  |           |                    |
  |           |                    +-- Version 1
  |           |                    +-- Version 2
  |           |
  |           +-- Assistant Output
  |
  +-- Child Agent
```

每个 Artifact 都应该能追溯到：

- Session。
- 关联 Agent（如果可确定）。
- 关联 Turn（如果可确定）。
- 来源事件。
- Tool Call ID（如果可确定）。
- 来源可信度。

关联信息不完整时允许为空。

不允许通过时间接近、文本相似等弱规则伪造精确来源关系。

---

# 11. 与回放能力的结合

Artifact Center 应与现有 Replay Controller 协同工作。

当用户将回放游标移动到某个事件序号时：

- 只显示该时刻已经产生的产物。
- 尚未产生的产物不得提前出现。
- 已经产生但后来删除的产物，应显示当时存在、当前已删除。
- 后续版本不得提前出现在历史时刻。
- 产物详情必须区分历史状态与当前实际文件状态。

建议新增：

```ts
export interface ArtifactSnapshot {
  sessionId: string;

  cursorSeq: number;

  artifacts: Array<{
    artifactId: string;

    visible: boolean;

    versionId?: string;

    status: ArtifactStatus;
  }>;
}
```

实现：

```ts
buildArtifactSnapshotAt(
  sessionId: string,
  cursorSeq: number
): ArtifactSnapshot;
```

回放必须使用事件序号和版本记录还原历史状态。

不得直接读取当前文件内容，再把它冒充成历史版本。

如果历史版本没有内容快照，只能展示历史元数据和来源证据，不能声称能够恢复完整历史文件。

---

# 12. 性能和存储策略

## 12.1 元数据优先

默认只保存：

- Artifact 元数据。
- 来源关系。
- 版本元数据。
- 内容 Hash。
- 必要的缩略图引用。
- 必要的预览缓存索引。

默认不保存完整的大文件内容。

## 12.2 内容快照策略

对于需要支持历史 Diff 的文本文件，可以在用户允许的前提下保存受限快照。

建议初始限制：

- 单文件文本快照：最大 1 MB。
- 单 Session 快照总量：最大 20 MB。
- 二进制文件：默认只存元数据和受控引用。
- 图片缩略图：独立缓存，并设置容量上限。

以上为初始配置建议，应通过实际压力测试调整。

## 12.3 缓存回收

缓存清理应优先删除：

1. 可重新生成的预览缓存。
2. 可重新生成的缩略图。
3. 低优先级的历史快照。
4. 已失效资源的缓存副本。

不得为了控制 SQLite 文件大小而直接大量删除仍然有价值的 Session 关联数据。

应正确处理 SQLite WAL、checkpoint、freelist 和容量统计。

---

# 13. 测试策略

## 13.1 单元测试

必须覆盖：

- Artifact Detector。
- Artifact Extractor。
- MIME 识别。
- 路径规范化。
- 内容 Hash。
- 重复产物识别。
- 版本生成。
- 来源可信度。
- 产物关系。
- 历史状态还原。
- 敏感信息脱敏。

## 13.2 集成测试

必须覆盖：

1. Agent 创建文件。
2. Agent 修改文件。
3. Agent 删除文件。
4. Agent 多次修改同一文件。
5. 不同 Agent 修改不同文件。
6. 多 Agent 修改同一文件。
7. Tool Result 中包含文件引用。
8. 文件存在但来源不明确。
9. Session 历史恢复。
10. 实时事件与历史事件重复到达。
11. 插件重启后恢复 Artifact 索引。
12. 原始文件已经删除。
13. 文件超出预览限制。
14. 未授权路径访问。
15. 恶意 HTML 和 SVG 预览。
16. 敏感字段脱敏。
17. 回放到产物生成之前。
18. 回放到产物修改之后。

## 13.3 DSH 真实环境测试

必须在真实 DSH 环境验证：

- 插件安装。
- Session 发现。
- 事件订阅。
- Tool Call 关联。
- Tool Result 解析。
- 文件产物识别。
- 历史恢复。
- 资源访问。
- 插件重启。
- DSH 版本兼容性。

Mock 测试通过不能代替真实 DSH 集成验证。

---

# 14. 开发阶段规划

## Phase 1：基础数据模型和文件产物识别

目标：先实现真实可用的文件 Artifact。

任务：

- 定义 Artifact、ArtifactVersion、ArtifactProvenance。
- 实现数据库迁移。
- 实现 Artifact Detector。
- 实现文件工具 Adapter。
- 实现来源关联。
- 实现安全路径解析。
- 实现基础 Artifact API。
- 实现 Artifact Browser。

验收标准：

- 能识别真实产生的文件。
- 能关联 Session。
- 能关联 Tool Call 和来源事件（字段可用时）。
- 能显示产物当前状态。
- 插件重启后能够恢复索引。
- 不会读取授权目录以外的文件。

## Phase 2：产物预览和版本管理

任务：

- Code Viewer。
- Markdown Viewer。
- Image Viewer。
- PDF Viewer。
- 文本内容 Hash。
- Artifact Version。
- Diff Viewer。
- 历史版本元数据。

验收标准：

- 同一文件多次修改可以产生不同版本。
- 可以比较两个可用文本版本。
- 无历史快照时明确显示不可恢复。
- 大文件不会造成 UI 卡顿。
- 预览不会执行不可信内容。

## Phase 3：Artifact Timeline

任务：

- 产物时间线。
- 与执行时间轴同步。
- 与 Event Ledger 联动。
- 与 Agent、Turn、Tool Call 关联。
- 统一 Detail Inspector。

验收标准：

- 点击产物可以定位来源事件。
- 点击执行节点可以找到关联产物。
- 过滤条件在相关视图间同步。
- 实时执行时产物能够逐步出现。

## Phase 4：高级产物支持

任务：

- Git Diff。
- 测试报告。
- 页面预览。
- 图片和视频产物。
- 结构化数据集。
- 多产物关系。
- 跨 Agent 产物追溯。

验收标准：

- 不同产物类型具有正确的预览方式。
- 所有产物均能追溯来源。
- 未验证产物明确标记。
- 不影响现有 DSH Visualizer 核心能力。

---

# 15. 与 FlowTask 的后续集成

Artifact Center 第一阶段应保持 DSH Visualizer 插件内部独立。

不要直接将 FlowTask 任务模型强行写入 Artifact 核心模型。

未来可以增加 FlowTask 关联适配器：

```text
FlowTask Task
     |
     +-- DSH Session
              |
              +-- Agent Execution
              |
              +-- Artifact
                     |
                     +-- Version
                     +-- Provenance
```

这样 FlowTask 可以在任务详情页展示：

- 关联 Session。
- Agent 生成的文件。
- 代码修改。
- 页面预览。
- 测试报告。
- 最终交付成果。

但 Artifact 的事实来源仍然是 DSH 执行过程和可验证的外部资源。

FlowTask 负责组织任务和验收，DSH Visualizer 负责执行观测和产物追溯。

---

# 16. 非目标范围

本次扩展明确不包含：

- 重新实现 Agent 执行引擎。
- 替代 DSH Session。
- 构建通用工作流编辑器。
- 自动修改代码。
- 自动执行工具。
- 自动部署应用。
- 替代 Git。
- 替代 FlowTask 任务管理。
- 展示隐藏模型推理内容。
- 默认保存所有文件的完整副本。
- 未经授权访问任意文件系统。

---

# 17. 最终验收标准

Artifact Center 被认为完成，必须满足以下条件：

| 编号 | 验收项目 | 要求 |
|---|---|---|
| A01 | Session 关联 | 每个产物有明确所属 Session |
| A02 | 真实来源 | 来源关系有证据支持 |
| A03 | 产物识别 | 能识别文件类产物 |
| A04 | 版本管理 | 能识别同一产物的内容变化 |
| A05 | 产物预览 | 支持安全的基础预览 |
| A06 | 来源追溯 | 能跳转对应执行事件 |
| A07 | 双向关联 | 执行节点可查看关联产物 |
| A08 | 历史恢复 | 插件重启后能够恢复元数据 |
| A09 | 回放一致性 | 历史游标不会提前显示未来产物 |
| A10 | 安全访问 | 不能越权读取文件 |
| A11 | 隐私保护 | 敏感内容经过脱敏 |
| A12 | 性能限制 | 大文件不会阻塞执行观察 |
| A13 | 兼容性 | 不破坏原有三种执行视图 |
| A14 | 可恢复性 | SQLite 缓存丢失后允许重新索引 |

---

# 18. 最终产品形态

扩展完成后，DSH Visualizer 的能力结构为：

```text
DSH Visualizer
│
├── Session Explorer
│
├── Execution Observatory
│   ├── Flow Graph
│   ├── Timeline
│   ├── Execution Tree
│   ├── Event Ledger
│   └── Replay Controller
│
├── Artifact Center
│   ├── Artifact Browser
│   ├── Artifact Preview
│   ├── Version History
│   ├── Diff Viewer
│   ├── Artifact Timeline
│   └── Provenance Inspector
│
└── Unified Detail Inspector
    ├── Execution Details
    ├── Event Evidence
    ├── Artifact Details
    ├── Version Details
    └── Source Relationships
```

最终形成一个完整的观察闭环：

**看见 Agent 如何执行 → 看见它产生了什么 → 查看产物变化 → 追溯真实来源 → 回到对应执行事件 → 还原整个 Session 的执行过程。**

这次扩展的核心不是增加一个文件管理器，而是让 DSH Visualizer 从单纯的 Agent 执行可视化工具，升级为具备执行产物追溯能力的 AI Agent 观测工作台。
