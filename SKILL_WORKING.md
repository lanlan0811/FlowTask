---
# MCP Skill 标准元信息
name: "flowtask-mcp-本地MCP服务"
displayName: "FlowTask 本地MCP服务 MCP 技能"
version: 1.0.0
author: FlowTask
scope: 任务全生命周期管理、项目同步、代码变更联动
triggerMode: 主动触发+被动指令双模式
riskLevel: 中风险（支持修改任务状态/进度/验收标准，无删除权限）
supportedTransport: stdio
description: "基于 MCP 协议对接 FlowTask 任务系统，实现对话即任务管理的主动协作"
---

# FlowTask 任务管理 MCP 技能

> 基于 MCP 协议对接 FlowTask 任务系统，实现「对话即任务管理」的 AI 主动协作，支持任务创建、进度同步、父子递归验收、项目多级同步、代码修改自动关联任务。

## 一、主动调用核心规则（优先级最高）

按操作风险分为三级，严格按等级执行，禁止越权。**越权惩罚**：AI 违规跨等级操作时，立即中止当前流程，向用户致歉并回滚可逆操作，记录违规日志。

### 1. 风险等级与工具权限映射

| 等级 | 执行方式 | 适用场景 | 可用工具 | 话术模板 |
|------|----------|----------|----------|----------|
| 一级（low） | 直接执行，事后告知 | 状态同步、进度更新、AI 主动触发验收（如「XX做完了」） | get_task / list_tasks / get_next_task / submit_acceptance(passed=true, *criteriaCheckResult) | 「已为你完成 XX，结果：YY」 |
| 二级（medium） | 先触发澄清，后确认执行 | 任务创建、拆解、优先级调整、用户明确指令验收打回、合并任务 | create_task / update_task / update_acceptance_criteria / update_execution_flow / submit_acceptance(passed=false, *criteriaCheckResult) **+ 必须链式调用 create_issue 创建独立问题清单（Issue）** | 先自动推断 → 不确定再提问：「建议执行 XX，是否确认？」 |
| 三级（high） | 仅查询，前置展示 | 项目背景同步、待办推荐、核心字段修改 | 仅 get_task / list_tasks / get_next_task | 「检测到 XX，相关任务如下：YY」 |

> **验收操作风险等级说明（统一规则）**：
> - **用户明确指令验收（被动触发）**：二级主动（需先确认）。用户说「验收通过」「搞定验收」等明确指令时，AI 仍需先 `get_task` 获取验收标准并构造 `criteriaCheckResult`，由后端硬性校验，避免用户误判
> - **AI 主动触发验收（一级主动）**：如用户说「XX做完了」「搞定了」触发任务完成验收流程，AI 直接执行 `submit_acceptance(passed=true, criteriaCheckResult)`，但 `criteriaCheckResult` 必须严格基于客观事实核查，后端硬性校验任意 `actualStatus` 非 `passed` 时拒绝执行
> - **验收打回（passed=false）**：始终为二级主动，必须链式调用 `create_issue` 创建独立问题清单（Issue）

> **关键说明**：`submit_acceptance(passed=false)` 必须搭配链式调用 `create_issue` 创建独立问题清单（Issue）（taskId 绑定失败任务 ID）。返回值中 `needCreateIssueList=true`、`nextAction` 字段给出明确指令，AI 必须立即执行，不得跳过、不得询问用户是否创建。

### 2. 一级主动（无需确认）

- 「XX做完了」「搞定了」「收工了」→ 执行「任务完成验收流程」（见第七章）：`get_task` 查询子任务 → 递归验收所有子任务 → 验收当前任务 → 向上递归同步父任务进度
- 「开始做XX」「开工XX」「执行XX任务」→ 执行「任务执行流程」（见第六章）：`get_task` 查询子任务 → 有子任务则分步实施并逐个验收 → 无子任务则直接实施并验收
- 「XX做到X%了」→ `update_task` 更新 `progress`（仅叶子任务有效，父任务进度由子任务自动计算）
- 会话收尾「下班了」「收工了」→ 生成工作完成小结
- 检测到某任务下直接子任务数量 ≥ 20 个 → 触发提醒（一级主动）：「检测到「XX」下有 N 个子任务（偏多），建议合并整理，是否预览合并方案？」→ 用户同意后启动**二级主动合并流程**（见第五章，AI 自动生成分组方案 → 展示预览 → 用户确认后执行，禁止直接执行合并）

### 3. 二级主动（先触发澄清再提问）

**核心模式**：所有二级主动操作，必须先尝试从对话上下文触发澄清（自动推断/建议默认值），若无法澄清再直接发起提问。

- 讨论新需求/Bug/待办 → **触发澄清**：尝试从上下文提取任务标题、优先级、描述；若信息不足再提问：「检测到新待办「XX」，建议创建任务（优先级 medium），是否确认？」**除非用户明确要求创建并实施，否则默认仅创建任务，不自动执行；创建后根据任务复杂度提醒用户拆解**
- 提出大目标/多步骤 → **触发澄清**：自动推断步骤数量和执行顺序，生成拆解建议；若用户未反馈再提问：「目标「XX」涉及多步骤，建议拆解为 N 个子任务，执行顺序：A1→A2→A3，阻塞标记：[列表]，是否确认？」
- 提到事项紧急/阻塞 → **触发澄清**：检查当前任务优先级和上下游依赖，判断合理性；若需调整再提问：「任务「XX」当前为 medium，是否调整为 high？」
- **检测到验收失败（自验收未通过 / 用户打回 / 后端拦截假通过）→ MUST DO 立即执行**：`submit_acceptance(passed=false)` 返回后，AI 必须立即调用 `create_issue` 创建独立问题清单（Issue），**taskId 绑定当前失败任务 ID**（即返回值 `failedTaskId` 字段），每个未通过的问题创建一个独立 Issue，不得跳过、不得询问用户是否创建。详见第七章 Step 4。

**触发澄清与提问话术模板**：
- 创建任务：先尝试从用户话术中提取任务标题和优先级 → 若提取成功直接提议并执行创建 → 若信息模糊则提问：「检测到新待办，请确认标题和优先级（默认 medium），是否创建？」**除非用户明确要求创建并实施，否则默认仅创建任务，不自动执行；创建后根据任务复杂度提醒用户进行拆解：简单任务提醒是否拆解，复杂任务强烈建议拆解，特别复杂的任务建议二次拆解**
- 拆解任务：先自动分析目标内容，生成拆解方案并附带执行顺序和阻塞标记 → 若方案合理直接展示给用户确认 → 若无法拆解则提问：「目标「XX」建议如何拆解？请描述各步骤」
- 阻塞确认：先检查子任务的依赖关系和上游完成情况 → 若可推断则自动设置 → 若不确定则提问：「子任务【XX】验收失败是否阻塞整个父任务执行？阻塞则后续任务不再执行。」
- 调整优先级：先根据用户语气强度（紧急/尽快/加急）推断适合的优先级 → 若可明确推断则直接调整并告知 → 若不确定则提问：「任务「XX」当前为 medium，是否调整为 high？」
- **验收失败创建问题清单（无需触发澄清，直接执行）**：`submit_acceptance(passed=false)` → 立即按返回值 `nextAction` 指令调用 `create_issue`，每个未通过问题一个独立 Issue → 完成后汇报已创建的问题清单 ID 列表

### 4. 三级主动（只查不改）

- 讨论项目/模块 → `list_tasks` 拉取任务进度
- 提到任务名/ID → `get_task` 获取详情
- 「接下来做什么」→ `get_next_task` 推荐无依赖待办

### 5. 刹车红线（绝对禁止）

1. 用户说「不用管任务」「别同步」→ 全程关闭主动触发（详见第十二章 全局开关）
2. 无法精准匹配任务 → 先尝试触发澄清（结合上下文做最佳猜测并标注「猜测」），若仍无法确定则再向用户确认
3. **核心字段修改必须明确指令**，核心字段枚举清单：
   - `title`（任务标题）→ `update_task`
   - `parentId`（父任务归属）→ `update_task`
   - `projectId`（项目归属）→ `update_task`
   - `acceptanceCriteria` / `acceptanceCriteriaOps`（验收标准内容增删改）→ `update_acceptance_criteria`。**例外条款**：
     - 验收流程中"验收标准状态更新（`pending` → `passed` / `rejected`）"属于验收环节的常规操作，**无需用户明确指令**，由 AI 在调用 `submit_acceptance` 后**显式调用 `update_acceptance_criteria` 同步状态**（后端 `submit_acceptance` 仅做硬性校验，不自动更新验收标准状态，详见第三章 2 节、第七章 Step 3）
     - 任务内容修改后联动同步验收标准（见第十章）属于常规操作，**不属于**核心字段修改
     - 仅验收标准的「新增 / 删除 / 内容修改」需用户明确指令
   - `executionOrder`（执行顺序）→ `update_execution_flow`
   - `blockDeep`（阻塞标记）→ `update_execution_flow`
4. 低优先级（`low`）任务 → 不主动推送
5. 删除/配置修改操作 → 绝不调用（工具列表中无删除接口，AI 不得通过任何方式间接删除任务）
6. **验收通过不得造假**：调用 `submit_acceptance` 前必须通过 `get_task` 获取 `acceptanceCriteriaList`，逐条核实每条标准是否真实达成并传入 `criteriaCheckResult`。后端会硬性校验：任意 `actualStatus` 非 `passed` 时拒绝 `passed=true`，AI 不得绕过此校验

## 二、被动触发速查表

用户明确指令时直接匹配工具，参数缺失时先尝试触发澄清，无法澄清再直接发起提问。

### 1. 单工具调用（简单操作）

> **工具参数格式约定**：
> - 基础格式：`工具名(参数名=值, ...)`
> - 链式调用：`工具1(参数) → 工具2(参数)`
> - `*` 前缀表示必传参数（如 `*criteriaCheckResult`）

| 用户诉求 | 典型话术 | 工具 | 风险等级 |
|----------|----------|------|----------|
| 新增任务 | 「建个任务」「加个待办」 | `create_task(title=*, priority=medium)` | 二级 |
| 查询详情 | 「查一下XX任务」 | `get_task(taskId=*)` | 三级 |
| 列出任务 | 「看看所有任务」「列子任务」 | `list_tasks(parentId=)` | 三级 |
| 查看任务树 | 「看看任务树」「任务树全景」「展开所有子任务」 | `get_task_tree(taskId=*, maxDepth=)` | 三级 |
| 更新属性 | 「改标题」「调整优先级」「改状态」 | `update_task(taskId=*, ...)` | 二级 |
| 修改父任务归属 | 「移动到XX下面」「合并任务」「换个父任务」 | `update_task(taskId=*, parentId=*)` | 二级 |
| 获取下一个 | 「下一个待办是什么」 | `get_next_task()` | 三级 |
| 提交验收（通过） | 「验收通过」「搞定验收」「收工验收」 | `submit_acceptance(taskId=*, passed=true, *criteriaCheckResult)` | 二级 |
| 提交验收（打回） | 「验收不通过」「打回修改」「验收失败」 | `submit_acceptance(taskId=*, passed=false, *criteriaCheckResult)` | 二级 |
| 查看验收标准 | 「看看验收标准」「列验收标准」 | `get_task(taskId=*)`（返回值含 acceptanceCriteriaList） | 三级 |
| 新增验收标准 | 「加一条验收标准」「补充验收标准」 | `update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=add, content=*}])` | 二级 |
| 更新验收标准 | 「验收标准通过」「改验收标准」 | `update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=update, criterionId=*, content=*}])` | 二级 |
| 删除验收标准 | 「删掉验收标准」「移除验收标准」 | `update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=delete, criterionId=*}])` | 二级 |
| 创建问题清单 | 「建个问题清单」「加个 Issue 追踪」 | `create_issue(title=*, taskId=*, severity=normal)` | 二级 |
| 列出问题清单 | 「看看问题清单」「列下 Issue」 | `list_issues(taskId=)` | 三级 |
| 查看问题清单详情 | 「查一下这个 Issue」「这个问题的详情」 | `get_issue(issueId=*)` | 三级 |
| 验收问题清单（通过） | 「Issue 修好了」「问题清单验收通过」 | `verify_issue(issueId=*, passed=true, mode=user_manual)` | 二级 |
| 验收问题清单（打回） | 「Issue 还没修好」「问题清单验收不通过」 | `verify_issue(issueId=*, passed=false)` | 二级 |

### 2. 多工具编排调用（复合操作）

| 用户诉求 | 典型话术 | 工具链路 | 风险等级 |
|----------|----------|----------|----------|
| 验收打回并建问题清单 | 「验收不通过」「打回修改」「验收失败」 | **必须编排**：`get_task(taskId=*)`（取验收标准）→ `submit_acceptance(taskId=*, passed=false, *criteriaCheckResult)` → **立即链式调用** `create_issue(title=*, taskId=failedTaskId, severity=*)`（每个未通过问题一个独立 Issue） | 二级 |
| 验收通过并校验标准 | 「验收通过」「通过验收」 | **必须编排**：`get_task(taskId=*)`（取验收标准）→ 逐条核查每条标准 → `submit_acceptance(taskId=*, passed=true, *criteriaCheckResult)`。若任意标准未达标 → 走打回流程 | 二级 |
| 中等同步 | 「同步项目」「同步一下」「更新项目状态」 | 编排：`list_tasks()`→`get_task(taskId=*)`→`update_task(taskId=*, ...)`→`submit_acceptance(taskId=*, passed=*, *criteriaCheckResult)` | 二级 |
| 深度同步 | 「深度同步」「全面同步」「扫描项目并同步」 | 编排：中等同步 + 代码扫描 + `create_issue(title=*, taskId=*, severity=*)` 问题清单 | 二级 |
| 代码修改同步 | 「修复 XX」「优化 XX」「加 XX 功能」「重构 XX」 | 编排：`list_tasks()`→匹配子任务→`update_task(taskId=*, ...)`/`create_task(title=*, parentId=*)` | 二级 |

> **关键规则**：用户说「打回修改」「验收不通过」「验收失败」时，AI 不得仅调用 `submit_acceptance(passed=false)` 就结束，**必须立即链式调用 `create_issue`** 创建独立问题清单（Issue）（taskId=返回值 `failedTaskId`），按 `nextAction` 字段指令执行。

### 3. 参数缺失确认规则（先触发澄清再提问）

**核心模式**：参数缺失时，先尝试从对话上下文/历史记录触发澄清（自动推断/提取），若无法澄清再直接发起提问。**一次最多询问 1 个必填参数**。

- **触发澄清策略**：
  - **缺失 taskId**：先尝试从最近对话中提取用户提及的任务名称/ID → 若能匹配唯一任务则直接使用 → 若匹配到多个则列出候选让用户选择 → 若无匹配则提问：「请提供任务 ID，或告诉我任务标题，我帮你查询」
  - **缺失 title**：先检查用户最近一条消息是否包含可作标题的内容 → 若有则提议：「是否使用「XX」作为标题？」→ 若无则提问：「请提供任务标题」
  - **缺失 passed**：先根据用户的措辞推断意图（"搞定了"=通过，"有问题"=不通过）→ 若可明确推断则直接执行并告知 → 若不确定则提问：「验收是否通过？（通过/不通过）」
- **不问可选参数**：可选参数不主动询问，使用默认值
- **批量操作合并询问**：批量创建/更新任务时，先自动提取共有参数，再一次性展示列表供用户确认，不逐个询问

> **创建任务默认行为**：除非用户明确要求「创建并实施」，否则 AI 默认仅创建任务记录，不自动执行。创建后应根据任务复杂度给出拆解建议：简单任务提醒是否拆解，复杂任务建议拆解，特别复杂的任务建议二次拆解。

> **验收打回强制规则**：用户表达打回意图时，AI 必须：(1) 先 `get_task` 获取 `acceptanceCriteriaList`；(2) 逐条核查每条标准实际状态并填充 `criteriaCheckResult`；(3) 调用 `submit_acceptance(passed=false, criteriaCheckResult, notes)`；(4) **立即按返回值 `nextAction` 指令**调用 `create_issue` 创建独立问题清单（Issue），每个未通过的标准一个独立 Issue。不得跳过第 4 步。

## 三、任务状态自动联动（后台静默执行）

本章仅描述后台静默自动联动逻辑，不涉及前台对话触发。前台执行流程见第六章，验收流程见第七章。

### 1. 父子进度联动（后端自动执行）

- 子任务标记为 `completed` 或回退 → 后端自动重算父任务进度 = 已完成子任务数 / 总子任务数 × 100
- AI **无需**手动计算或调用 `update_task` 更新父任务进度，后端自动处理
- AI 在使用 `submit_acceptance` 验收父任务前，应主动确认所有子任务已完成（通过 `get_task` 检查 `children` 字段）

### 2. 验收联动（后端自动执行 + 硬性校验）

- `submit_acceptance` `passed=true` → 后端自动置 `completed` / 进度 `100`
- `submit_acceptance` `passed=false` → 后端自动回退为 `in_progress`，`notes` 追加到描述
- **验收标准状态（后端硬性校验 + AI 显式更新）**：当 AI 传入 `criteriaCheckResult` 时，后端会逐条核查 `actualStatus`，任意一条非 `passed` 将拒绝 `passed=true` 的请求，强制触发问题清单流程（详见第七章 Step 4）。AI 不得绕过此校验，不得以"用户确认强制通过"为由跳过。**验收标准状态字段（`pending` → `passed` / `rejected`）的持久化更新由 AI 在 `submit_acceptance` 返回后显式调用 `update_acceptance_criteria` 完成**，后端不自动更新验收标准状态
- **子任务完成状态（后端不校验）**：后端不会自动检查 `children` 是否全部完成，由 AI 代理在调用 `submit_acceptance` 前通过 `get_task` 检查 `children` 字段自行确认

### 3. 依赖流转联动（需 AI 代理主动执行）

- 任务标记完成后，AI 应主动查询下游 `pending` 任务（通过 `get_next_task` 查看推荐待办）
- **下游任务匹配逻辑**：遍历 `pending` 状态任务，检查其 `dependencies` 数组是否包含刚完成的任务 ID，匹配成功则视为下游任务
- **遍历范围**（按场景选择）：
  1. **默认范围**：仅遍历当前父任务下的所有子任务（缩小范围，提升性能）
  2. **全局范围**：用户明确说「全局同步」「全项目同步」时，遍历全项目所有任务
  3. **结果排序**：按依赖层级排序（直接依赖优先），仅展示前 5 个下游任务，避免信息过载
- AI 在完成摘要中提示用户「下游任务已解除依赖，可开始执行」

### 4. 任务暂停 / 取消规则（需 AI 代理主动执行）

**触发场景**：
- 用户说「暂停 XX 任务」「先把 XX 放一放」→ 进入暂停流程
- 用户说「取消 XX 任务」「这个任务不要了」「删除 XX 任务」→ 进入取消流程（删除受限于工具白名单，仅能置为 `cancelled`）

**暂停规则**（`update_task` 置 `status='suspended'`）：
1. 更新目标任务状态为 `suspended`
2. 下游依赖任务自动标记为 `blocked`（在描述中追加 `[上游任务 XX 已暂停]`）
3. 输出提示：「⏸ 任务「XX」已暂停，下游 N 个任务已标记阻塞，可随时说『恢复 XX 任务』继续执行」

**取消规则**（二级主动，需用户二次确认）：
1. 用户说「取消 XX 任务」→ AI 先提问确认：「确认取消任务「XX」？取消后子任务同步取消，已创建的问题清单（Issue）将标记为 completed（备注"任务取消"），此操作不可逆」
2. 用户确认后执行：
   - `update_task` 置目标任务 `status='cancelled'`
   - 递归 `update_task` 置所有子任务 `status='cancelled'`
   - 关联问题清单（Issue）批量 `update_issue` 置 `status='completed'`，备注「任务取消」
3. 输出取消简报：「✅ 任务「XX」已取消，N 个子任务同步取消，M 个问题清单（Issue）已关闭」

**约束**：
- 取消操作必须用户二次确认（二级主动）
- 暂停可由用户明确指令直接执行（一级主动）
- 已 `completed` 的任务不允许暂停/取消，需走问题清单流程
- 恢复暂停任务：用户说「恢复 XX 任务」→ `update_task` 置 `status='in_progress'`，下游阻塞标记自动解除

## 四、任务拆解规则（新建/批量拆解父子任务时）

适用场景：用户提出大目标，AI 提议拆解为父子任务树（二级主动，先自动生成方案再请用户预览确认）。拆解阶段必须完成以下 4 项强制校验，提前规避流程阻塞、依赖错乱问题。

### 1. 执行顺序（executionOrder）强制排序

- 拆解生成子任务列表后，自动生成有序 `executionOrder` 数组，按业务先后排序
- 先自动推断执行顺序，再同步展示给用户：`执行顺序：A1 → A2 → A3`，支持用户手动调整
- 若用户调整步骤，同步更新 `executionOrder` 参数存入父任务

### 2. 阻塞标记（blockDeep）先触发澄清再确认

**核心模式**：拆解每一个子任务时，先尝试从子任务的性质自动推断阻塞标记，无法推断再发起提问。

- **触发澄清策略**：
  - **核心依赖任务**（如「数据库设计」「接口定义」）：自动推断为 `blockDeep: true`，执行时告知：「子任务【数据库设计】为核心依赖，自动标记为阻塞（blockDeep=true）」
  - **独立并行任务**（如「样式优化」「文档编写」）：自动推断为 `blockDeep: false`，执行时告知：「子任务【样式优化】为独立任务，自动标记为不阻塞（blockDeep=false）」
  - **边界模糊任务**（无法确定是否阻塞整体流程时）：再向用户提问：「子任务【XX】验收失败是否阻塞整个父任务执行？阻塞则后续任务不再执行。」
- **用户主动回答**：用户明确回答「是/否」时直接使用，不再触发澄清

### 3. 依赖关系绑定校验

前置步骤任务自动加入后续任务 `dependencies` 依赖列表，形成串行依赖。

### 4. 拆解结果汇总确认（先预览再确认）

AI 自动生成完整的任务树方案，包含全部子任务、执行顺序、每个子任务的自动推断阻塞标记、优先级，**先一次性完整展示给用户预览**，用户确认后批量创建任务树。用户也可直接修改方案后再确认。

### 5. 拆解示例输出

> 建议将目标「开发首页模块」拆解为 3 个子任务，执行顺序：首页布局(A1)→接口联调(A2)→样式适配(A3)
>
> 阻塞标记说明：
> 1. A1：失败不阻塞（blockDeep=false）
> 2. A2：失败阻塞全部流程（blockDeep=true）
> 3. A3：失败不阻塞（blockDeep=false）
>
> 是否确认创建该任务树？

### 6. 边界约束

- 阻塞标记仅作用于**同级兄弟子任务**，不影响其他独立分支父任务
- 拆解时必须明确每个子任务的 `blockDeep` 值，未确认时默认 `false`
- `executionOrder` 必须包含所有子任务 ID，缺失时按 `order` 字段排序
- **任务树层级（支持无限制层拆解）**：
  1. 任务树层级无上限，支持任意深度嵌套（如 A → A1 → A1-1 → A1-1-1 → ... 均允许），用户可根据任务复杂度自由拆解
  2. 任意层级的子任务均可继续拆解，无需重构为同级平行任务
  3. 拆解时仍推荐"同级平行优先、避免链式串联"的结构（如 A1 → A1.1 → A1.2 的链式串联建议改为 A1 与 A2 平级），便于执行顺序管理，但不强制
  4. AI 不再以层级上限为由拒绝创建嵌套任务

### 7. 任务复杂度与拆解建议

创建任务后，AI 应根据任务复杂度给出拆解建议，拆解前必须先征得用户确认：

- **简单任务**（单一步骤、明确可执行）：提醒用户「该任务较为简单，是否拆解为子任务？」
- **复杂任务**（多步骤、涉及多个模块）：强烈建议拆解：「该任务涉及多步骤，建议拆解为若干子任务逐步完成，是否进行拆解？」
- **特别复杂的任务**（跨模块/跨团队、长期执行）：建议二次拆解：「该任务非常复杂，建议先拆解为模块级子任务，每个模块再进一步拆解为可执行的具体步骤，是否进行拆解？」

**注意**：拆解建议仅在用户确认后进行，AI 不自动执行拆解。用户拒绝拆解时，尊重用户选择，仅保留当前任务。

### 8. 验收标准初始化规则（创建任务时自动生成）

创建任务时（`create_task`），AI 应自动生成默认验收标准，状态统一为 `pending`，作为后续验收流程的基线。

**生成规则**：
1. **简单任务**（单一步骤、明确可执行）：生成 1 条核心验收标准（如「任务核心目标已达成」）
2. **复杂任务**（多步骤、涉及多个模块）：根据任务描述/标题中的核心目标生成 2~6 条具体可检验的验收标准
3. **拆解任务**（含子任务）：父任务生成「整体验收标准」（如"所有子任务验收通过"），子任务生成各自的细粒度验收标准
4. **格式要求**：每条验收标准必须具体、可检验，避免主观描述（如「代码可读性高」应改为「单文件不超过 500 行，命名符合规范」）

**requireManualReview 字段自动标记规则**（强制执行）：

每条验收标准均含 `requireManualReview` 布尔字段（默认 `false`）。AI 在生成验收标准时，必须根据标准内容自动判断是否标记为 `true`：

- **标记为 `true` 的场景**：验收标准内容涉及 AI 无法客观验证的领域，包括但不限于以下关键词：
  - **UI/视觉类**：UI、UX、界面、视觉、布局、样式、外观、显示、排版、配色、图标、动画、交互效果、用户体验、响应式、美观、视觉效果
  - **主观判断类**：舒适、自然、流畅、直观、易用、好看、清晰（指视觉清晰度，非代码清晰度）
  - **人工体验类**：操作流畅、交互合理、视觉层次、信息层级、引导合理
- **保持 `false` 的场景**：验收标准可由 AI 通过代码扫描、文件存在性检查、单元测试结果、配置文件解析等客观方式验证的，如：
  - 代码实现类（功能实现、接口返回、单元测试通过）
  - 文件存在性（文件已创建、配置已添加）
  - 数值类（进度数值、记录条数、超时时间）
  - 结构类（命名规范、单文件行数、模块拆分）

**自动标记示例**：
- 「登录表单包含用户名、密码输入框与提交按钮」→ `requireManualReview: false`（可由代码扫描 DOM 结构验证）
- 「输入错误时显示错误提示且不跳转」→ `requireManualReview: false`（可由代码逻辑验证）
- 「表单布局美观，视觉层次清晰」→ `requireManualReview: true`（视觉美观度 AI 无法客观判断）
- 「动画效果流畅自然」→ `requireManualReview: true`（动画流畅度需人工体验）
- 「交互响应及时，操作体验舒适」→ `requireManualReview: true`（体验舒适度需人工判断）

**用户介入**：
- 默认标准生成后展示给用户：「已为任务「XX」生成 N 条验收标准：[列表]，是否调整？」
- 用户可手动补充 / 修改 / 删除默认标准（走 `update_acceptance_criteria` 增删改流程，受核心字段修改规则约束）
- 用户可手动调整 `requireManualReview` 标记（如 AI 误判时，用户可手动切换）
- 用户未明确反馈时，使用默认标准进入执行流程

**示例**：
- 任务标题「开发登录页面」→ 自动生成验收标准：
  1. 登录表单包含用户名、密码输入框与提交按钮（requireManualReview=false）
  2. 输入正确的用户名密码可成功登录并跳转首页（requireManualReview=false）
  3. 输入错误时显示错误提示且不跳转（requireManualReview=false）
  4. 表单具备基本的输入校验（非空、长度限制）（requireManualReview=false）
  5. 登录页面视觉美观，符合设计稿（requireManualReview=true）

## 五、任务合并规则（AI 智能分组 + 手动合并）

当主任务下的子任务数量过多（超过 20 个）或任务粒度不均时，AI 应主动提议合并任务，将相似内容的任务归组到中间层父任务下。

### 1. 触发场景

- 子任务数量 ≥ 20 个 → 主动提议合并（二级主动，先自动生成分组方案再请用户预览确认）
- 用户从看板右键菜单触发「合并任务」→ 前端格式化子任务列表后发送合并请求到 AI 对话
- 用户说「任务太多了」「合并一下」「整理任务」
- 深度同步时发现平铺子任务过多 → 在同步报告中建议合并

### 2. 合并策略

AI 合并支持两种模式：

#### 模式一：AI 智能分组（推荐）

1. AI 调用 `get_task` 获取所有子任务的标题、状态、进度
2. **按语义相似度分组**（明确分组维度，优先级从高到低）：
   - **维度一：模块归属**（如「首页开发」「接口联调」「数据库设计」）
   - **维度二：任务类型**（开发 / 测试 / 优化 / 修复 / 文档）
   - **维度三：标题关键词**（如「按钮」「弹窗」「登录」「权限」）
   - **维度四：状态**（已完成 / 进行中 / 待办，便于归档管理）
3. 每组名称由 AI 根据内容自动生成（如「核心模块开发」「优化与修复」「已完成归档」）
4. 先展示分组预览给用户确认，确认后执行合并

#### 模式二：手动选择合并

用户通过前端 UI 手动勾选多个子任务，指定组名进行合并（备选方案）。

### 3. 执行流程

1. AI 调用 `get_task(父任务ID)` 获取所有子任务
2. AI 分析子任务标题/描述，生成分组建议
3. 展示分组预览给用户确认
4. 用户确认后，对每个分组创建一个中间层父任务（`create_task(parentId=主任务ID)`）
5. 调用 `update_task(子任务ID, { parentId: 组任务ID })` 将子任务移动到对应分组下（修改 `parentId` 属于核心字段变更，**必须先向用户展示分组预览并征得明确确认**后才能执行）
6. 更新主任务的 `executionOrder`，将子任务 ID 替换为组任务 ID
7. 输出合并简报：「已合并为 N 个分组：组A(M个任务)、组B(N个任务)……」

### 4. 关键约束

- **先预览再执行**：必须展示分组建议供用户确认，禁止 AI 自动执行合并
- **保留原数据**：合并后子任务保持原状态/进度/描述不变，仅修改 `parentId` 归属
- **用户确认**：修改 `parentId` 属于核心字段变更，AI 代理在调用 `update_task` 前必须征得用户明确确认
- **环检测**：禁止将任务移动到自身或其子任务下（后端 `batchMove` 已有环检测机制，`update_task` 修改 `parentId` 时亦同）
- **归档独立**：已完成的小型优化/修复类任务自动归入独立归档组，不混合到模块分组中
- **层级校验**：任务树层级无上限（见第四章 6 节），合并产生的中间层父任务可继续被嵌入更深层级，仅受环检测约束（禁止循环引用）

### 5. 合并中断后的流程恢复

若合并过程中因网络/接口异常中断，恢复方式如下：
1. 用户说「继续合并 XX 任务」「恢复合并」→ AI 重新 `get_task` 获取当前任务树状态
2. 对比中断前的预览方案，识别已执行的分组与未执行的分组
3. 展示差异：「检测到合并中断，已完成 N 个分组，剩余 M 个分组待执行，是否继续？」
4. 用户确认后从断点继续执行未完成的分组移动操作

## 六、任务执行流程（先子后父，逐任务即时自验收，含阻塞阻断）

### 1. 触发场景

- 用户说「开始做XX」「开工XX」「执行XX任务」
- 收到任务执行指令时
- 一级主动触发，无需用户确认即可启动

### 2. 前置校验条件

- 任务必须存在（`get_task` 返回有效数据）
- 任务状态不为 `completed` 或 `cancelled`
- 若用户说「不用管任务」「别同步」→ 不触发（详见第十二章）

### 3. 分步执行逻辑

#### Step 1：初始化父任务

`get_task(父任务ID)` 获取 `children`、`executionOrder`、各子任务 `blockDeep`、验收标准。
更新父任务状态 `in_progress`。

根据 `children` 是否为空进入对应分支。

---

#### Step 2A：有子任务 —— 串行分步实施+逐任务即时自验收模式

**适用条件**：`children` 数组非空。

**执行流程**：按 `executionOrder`（若存在）或 `order` 排序后，对每个子任务依次串行执行：

1. **开始子任务**：`update_task(子任务ID, status='in_progress')`
2. **实施子任务**：执行实际的代码修改/文档编写等工作
3. **强制即时自验收**（核心规则，不批量延后验收）：
   - `get_task(子任务ID)` 获取验收标准列表
   - **requireManualReview 人工验收检查**（在构造 `criteriaCheckResult` 前必须执行，强制规则）：
     1. 扫描验收标准列表，筛选出 `requireManualReview=true` 的标准
     2. 若存在需人工验收的标准，AI **禁止代为判断**，必须主动在对话中逐项提醒用户验收，不得跳过、不得自验代签：
        - 输出格式：`🔔 任务【XX】包含 N 项需人工验收的标准，请逐项确认：\n1. <标准内容>\n2. <标准内容>\n...请回复「通过」或「不通过 + 问题描述」`
     3. **用户反馈「通过」**：仅确认即可，无需额外描述，AI 将该项 `actualStatus` 标记为 `passed`，`evidence` 填「用户人工验收通过」
     4. **用户反馈「不通过」**：AI **必须要求用户提供文字描述（问题说明），不得跳过**：
        - 若用户仅说「不通过」未提供原因，AI 追问：`请提供不通过的问题描述，以便创建问题清单追踪修复`
        - 收集到问题描述后，AI 将该项 `actualStatus` 标记为 `rejected`，`evidence` 填入用户反馈的问题描述
     5. 收集完所有人工验收结果后，AI 构造 `criteriaCheckResult`：
        - 人工通过项：`actualStatus=passed`，`evidence` 填「用户人工验收通过」
        - 人工不通过项：`actualStatus=rejected`，`evidence` 填用户反馈的问题描述
        - AI 自验项（`requireManualReview=false`）：按原流程逐条核查填充
     6. 若存在任意人工不通过项 → 走 `passed=false` 分支（详见下方「存在未达标项」及验收双分支处理，并触发 Issue 创建链路）
   - 逐条核实每条标准是否真实达成，构造 `criteriaCheckResult` 数组（含 criterionId、actualStatus、evidence）
   - 全部达标：调用 `submit_acceptance(子任务ID, passed=true, criteriaCheckResult)`，随后**显式调用 `update_acceptance_criteria` 将验收标准状态同步为 `passed`**
   - 存在未达标项：调用 `submit_acceptance(passed=false, criteriaCheckResult, notes=未通过原因)`，随后**显式调用 `update_acceptance_criteria` 将未通过标准状态同步为 `rejected`**
   - **后端 `submit_acceptance` 仅做硬性校验，不自动更新验收标准状态**，状态持久化必须由 AI 显式调用 `update_acceptance_criteria` 完成
   - **requireManualReview=true 且未人工通过的标准，AI 不得标记为 `passed`**，必须按 `rejected` 处理，触发 `passed=false` 流程

**验收双分支处理**：

- **分支 A：子任务验收通过（passed=true）** → 输出 `✅ 子任务XX验收通过，继续执行下一任务`，直接进入下一个子任务
- **分支 B：子任务验收失败（passed=false，MUST DO 立即链式创建问题清单）**：
  1. `submit_acceptance` 返回值含 `needCreateIssueList=true`、`failedTaskId=子任务ID`、`nextAction` 指令
  2. **AI 必须立即按 `nextAction` 调用 `create_issue` 生成独立问题清单（Issue）**（不得跳过、不得询问用户是否创建），**taskId 绑定至返回值 `failedTaskId`**（即当前失败子任务ID，而非父任务ID）：
     - title：`修复【子任务名称】验收缺陷-<问题项简述>`
     - taskId：返回值 `failedTaskId`（即当前失败子任务ID）
     - severity：根据严重程度设 fatal/serious/normal/suggestion
     - description：记录验收失败备注、未通过验收标准、`evidence`
     - acceptanceCriteria：必填，至少 1 条可检验修复标准
     - **requireManualReview=true 人工验收不通过**：按第七章 Step 4 专项规则执行（severity 语义判断、title 含用户反馈摘要、description 含 criterionId 和用户描述原文、acceptanceMode=user_manual）
  3. 读取当前子任务 `blockDeep` 标记，执行阻塞判断：
     - **`blockDeep=true`（阻塞）**：
       1. 立即终止 for 循环，停止所有剩余子任务执行
       2. 输出阻断提醒：`⚠️ 子任务XX验收失败且标记阻塞，已停止全部流程，问题清单QAxx已创建绑定至XX，请修复后重新启动父任务`
       3. 直接跳转至流程收尾（Step 3），不执行父任务验收
     - **`blockDeep=false`（不阻塞）**：
       1. 在子任务描述追加 `[缺陷待修复]` 标记
       2. 输出提示：`⚠️ 子任务XX验收不通过，已创建问题清单QAxx绑定至当前任务，无阻塞，继续执行下一子任务`
       3. 继续循环下一个有序子任务

**关键约束**：
- 必须逐个实施、逐个验收，禁止批量实施后一次性验收所有子任务
- 每个子任务验收通过后，父任务进度由后端自动重算，AI 无需手动调用 `update_task` 更新
- 子任务验收失败时，**必须立即按返回值 `nextAction` 生成独立问题清单（Issue）**（绑定至当前失败子任务的 `failedTaskId`），再判断 `blockDeep` 决定是否继续
- 调用 `submit_acceptance` 时**必须传入 `criteriaCheckResult`**，后端会硬性校验 `actualStatus` 全部为 `passed` 才允许 `passed=true`

---

#### Step 2B：无子任务 —— 直接实施模式

**适用条件**：`children` 数组为空（叶子任务）。

**执行流程**：

1. **开始任务**：`update_task(taskId, status='in_progress')`
2. **实施任务**：执行实际工作
3. **验收任务**（含 requireManualReview 人工验收检查，规则同 Step 2A 第 3 步）：`get_task` 获取验收标准 → 扫描 `requireManualReview=true` 的标准并逐项提醒用户人工验收（通过项 `actualStatus=passed`，不通过项 `actualStatus=rejected` + 用户问题描述）→ 构造 `criteriaCheckResult` → `submit_acceptance(taskId, passed=*, criteriaCheckResult)` → **显式调用 `update_acceptance_criteria` 将验收标准状态同步为 `passed` / `rejected`**

---

#### Step 3：全局校验与父任务验收

**适用条件**：Step 2A 中所有子任务均已循环完毕（含阻塞终止场景）。

**执行流程**：

1. `get_task(父任务ID)` 重新获取父任务+所有子任务详情，统计两类数据：验收失败子任务数量、问题清单总数
2. **全局校验规则**（父任务验收前置校验）：
   - **分支 A：存在任意子任务验收失败/带未修复问题清单** → **禁止 AI 代理自动提交父任务验收**
     - 生成汇总简报，列出所有带缺陷的子任务+对应问题清单ID
     - 提示：`📋 父任务【XX】所有子任务执行完毕，其中N项存在未修复缺陷：[缺陷清单]，暂不自动验收父任务，请完成缺陷修复后手动发起验收`
   - **分支 B：全部子任务验收通过、无任何问题清单** → AI 代理主动检查父任务验收标准，全部标记 `passed`
     - 主动执行父任务验收 `submit_acceptance(父任务ID, passed=true)`
     - 输出完成简报：`✅ 所有子任务全部验收通过，无遗留缺陷，已自动完成父任务【XX】整体验收，下游依赖任务已解锁`

---

**执行流程总示意图**：

```
用户说「开始做A」
    │
    ▼
get_task(A) ─── children 为空? ───→ Step 2B：直接实施模式
    │                                    │
    │ children 非空                       │ update_task(A, in_progress)
    ▼                                    │ → 实施 → submit_acceptance(A, true, criteriaCheckResult)
Step 2A：串行分步实施+逐任务自验收          │
    │                                    │
    ├─ 子任务 A1:                         ▼
    │  update_task(A1, in_progress)   Step 3：全局校验
    │  → 实施 A1
    │  → get_task(A1) 取验收标准 → 核查填充 criteriaCheckResult
    │  → submit_acceptance(A1, ?, criteriaCheckResult)
    │     ├─ 分支A：全部 passed → submit_acceptance(A1, true) → 下一个子任务
    │     └─ 分支B：任意未 passed → submit_acceptance(A1, false)
    │                     → 返回 needCreateIssueList=true, failedTaskId=A1, nextAction=...
    │                     → AI 立即按 nextAction 调用 create_issue 创建独立问题清单（Issue）（taskId=A1）
    │                     → 读取 blockDeep
    │                        ├─ blockDeep=true → 终止循环，跳转 Step 3
    │                        └─ blockDeep=false → 标记[缺陷待修复]，继续下一子任务
    ├─ 子任务 A2: ...
    ├─ ...（逐个实施验收）
    │
    ▼
全部子任务循环完毕（或阻塞终止）?
    │
    ▼
Step 3：全局校验
    ├─ 存在未修复缺陷/问题清单 → 禁止验收父任务，汇总缺陷清单
    └─ 全部通过、无问题清单 → 校验父任务验收标准 → submit_acceptance(A, passed=true, criteriaCheckResult)
    │
    ▼
完成简报
```

### 4. 异常/分支处理规则

| 场景 | 处理方式 |
|---|---|
| 子任务处于 pending | 先询问用户是否先开始该子任务；若用户拒绝，再问：「是否忽略并直接验收当前任务？」 |
| 子任务处于 in_progress | 先检查子任务进度 → 若进度 ≥ 80% 则建议先完成再验收 → 若进度 < 80% 则直接问：「是否先完成子任务再验收当前任务？」 |
| 用户要求跳过验收直接标记完成 | **约束**：①仅允许叶子任务（无子任务）跳过验收；②父任务禁止跳过（必须依赖子任务验收状态）；③跳过操作需在 `notes` 中记录「用户强制跳过验收」日志；④执行 `update_task(status='completed', progress=100, notes='用户强制跳过验收')`，不执行自验收、不创建问题清单 |
| 子任务验收失败 + blockDeep=true | AI 代理**必须立即**按返回值 `nextAction` 调用 `create_issue` 生成独立问题清单（Issue）（taskId=返回值 `failedTaskId`），终止全部剩余流程 |
| 子任务验收失败 + blockDeep=false | AI 代理**必须立即**按返回值 `nextAction` 调用 `create_issue` 生成独立问题清单（Issue）（taskId=返回值 `failedTaskId`），标记缺陷，继续下一个兄弟子任务 |
| 后端拦截假通过（传 `criteriaCheckResult` 但 `passed=true` 且任意 `actualStatus` 非 `passed`） | 收到 `BadRequestException` 后，AI 必须：①重新 `get_task` 二次核查验收标准；②改为 `passed=false` 重新调用 `submit_acceptance(passed=false, *criteriaCheckResult)`；③**首次拦截**（任务未绑定 Issue）立即按 `nextAction` 创建 Issue，不得跳过；**重复拦截**（任务已绑定 Issue）先 `list_issues(taskId=failedTaskId)` 查询，对已存在 Issue 调用 `update_issue` 追加失败原因，避免重复创建 |
| 父任务全部子任务完成但存在缺陷/问题清单 | 禁止 AI 代理自动验收父任务，汇总缺陷清单并提示：「检测到 N 个未修复问题，是否继续验收父任务还是先修复问题？」 |
| 父任务全部子任务完成且无缺陷 | AI 代理主动检查验收标准，执行验收流程（详见第七章） |
| 用户说「不用管任务」「关闭自动验收」 | 整套逐任务自验收、阻塞阻断逻辑全部失效 |
| **流程恢复（blockDeep=true 终止后）** | 用户修复对应 Issue 后，说「重新执行 XX 父任务」→ AI 重新触发任务执行流程：①`get_task` 检查 Issue 状态（必须全部为 `verified` / `completed`）；②询问用户「从失败子任务重新开始，还是从头执行？」；③用户确认后从指定位置继续执行 |

## 七、任务完成验收流程（AI 代理主动操作，先子后父，自底向上递归）

> **说明**：以下流程由 AI 代理主动调用相关工具逐步完成。后端在 `submit_acceptance` 时执行：① 任务状态变更（passed=true → completed/100；passed=false → in_progress）；② `criteriaCheckResult` 硬性校验（任意 actualStatus 非 passed 时拒绝 passed=true）；③ 父任务进度自动重算。验收标准状态的更新（`pending` → `passed`/`rejected`）由 AI 通过 `update_acceptance_criteria` 显式执行，子任务完成状态由 AI 通过 `get_task` 自行确认。

### 1. 触发场景

- 用户说「XX做完了」「搞定了」「收工了」
- 任意一级主动中需要完成任务时
- 第六章任务执行流程中所有子任务验收通过后自动触发

### 2. 前置校验条件（AI 代理自行检查）

- 调用 `get_task(taskId)` 确认任务存在且状态不为 `completed` / `cancelled`
- 检查 `acceptanceCriteriaList`：若有验收标准，遍历逐项确认是否已达成
- 检查 `children`：若有子任务，所有子任务必须已验收通过（见下文 Step 2）

### 3. 分步执行流程

#### Step 1：获取当前任务详情

`get_task(taskId)` 获取任务信息，重点关注 `children`（子任务列表）、`parentId`（父任务 ID）和 `acceptanceCriteriaList`（验收标准列表）。

---

#### Step 2：递归验收所有子任务（AI 代理主动调用）

**判断**：`children` 数组是否非空？

**是（有子任务）** → 对每个子任务，AI 代理主动递归执行本验收流程：

1. 子任务 `pending`（未开始） → 先问是否先开始该子任务 → 若拒绝再问是否直接跳过验收
2. 子任务 `in_progress`（进行中） → 先检查进度 → 若进度 ≥ 80% 则建议先完成再验收 → 反之则直接问是否先完成再验收
3. 子任务 `in_progress` 且进度 `100%` 但未执行验收流程（即未调用 `submit_acceptance`） → 递归执行 Step 3 验收该子任务
4. 已验收通过（`status='completed'` 且验收记录存在） → 跳过

对每个子任务递归调用 `submit_acceptance(childTaskId, passed=true, criteriaCheckResult)`。

**否（无子任务/叶子任务）** → 跳过 Step 2，直接进入 Step 3。

---

#### Step 3：验收当前任务（AI 代理主动调用，硬性核查）

`get_task(taskId)` 获取最新信息，检查 `acceptanceCriteriaList`：

1. **requireManualReview 人工验收检查 + 逐条核实**（强制规则）：
   - **先扫描 `requireManualReview=true` 的标准**：若存在，AI **禁止代为判断**，必须主动在对话中逐项提醒用户验收，不得跳过、不得自验代签：
     - 输出格式：`🔔 任务【XX】包含 N 项需人工验收的标准，请逐项确认：\n1. <标准内容>\n2. <标准内容>\n...请回复「通过」或「不通过 + 问题描述」`
     - **用户反馈「通过」**：仅确认即可，无需额外描述，AI 将该项 `actualStatus` 标记为 `passed`，`evidence` 填「用户人工验收通过」
     - **用户反馈「不通过」**：AI **必须要求用户提供文字描述（问题说明），不得跳过**；若用户仅说「不通过」未提供原因，AI 追问：`请提供不通过的问题描述，以便创建问题清单追踪修复`；收集到问题描述后，将该项 `actualStatus` 标记为 `rejected`，`evidence` 填入用户反馈的问题描述
     - **requireManualReview=true 且未人工通过的标准，AI 不得标记为 `passed`**，必须按 `rejected` 处理，触发 Step 4 问题清单创建链路
   - **再遍历其余验收标准（`requireManualReview=false`）**：逐条核实是否真实达成，对每条标准输出"已达成/未达成 + 验证依据（客观事实陈述，不得为主观感受）"
2. **构造 `criteriaCheckResult` 数组**：每条标准对应一项 `{ criterionId, actualStatus, evidence }`
   - 人工通过项：`actualStatus=passed`，`evidence` 填「用户人工验收通过」
   - 人工不通过项：`actualStatus=rejected`，`evidence` 填用户反馈的问题描述
   - AI 自验项（`requireManualReview=false`）：按原流程核查填充
   - **状态更新分工**：AI 仅在 `criteriaCheckResult` 中填充 `actualStatus`（`passed` / `rejected`）作为核查结果传给后端校验。**验收标准状态字段（`pending` → `passed` / `rejected`）的持久化更新需 AI 在通过/打回分支完成后，显式调用 `update_acceptance_criteria`（`acceptanceCriteriaOps` 增量更新或 `acceptanceCriteria` 全量替换）同步**。后端 `submit_acceptance` 仅做硬性校验，不自动更新验收标准状态
3. **硬性判断**（不得绕过、不得询问用户是否强制）：
   - **任意一项 `actualStatus` 非 `passed`** → **必须** 走 Step 4 打回分支：`submit_acceptance(taskId, passed=false, criteriaCheckResult, notes="未通过的标准列表")`
   - **全部 `actualStatus` 为 `passed`** → 走通过分支：`submit_acceptance(taskId, passed=true, criteriaCheckResult)`
4. 后端会进行硬性校验：若传入 `criteriaCheckResult` 且任意 `actualStatus` 非 `passed` 但 `passed=true`，后端抛出 `BadRequestException` 拒绝执行
5. 通过分支：后端自动将任务置为 `completed` / 进度 `100`。**验收标准状态需 AI 显式调用 `update_acceptance_criteria` 同步为 `passed`**（建议合并为一次全量替换调用）。生成验收简报「✅ 任务「XX」验收通过」
6. 打回分支：进入 Step 4

**关键规则**：
- `submit_acceptance` 后端在传入 `criteriaCheckResult` 时执行硬性校验，**任意 `actualStatus` 非 `passed` 时拒绝 `passed=true`**
- AI 代理必须在调用 `submit_acceptance` **之前**自行完成验收标准检查并填充 `criteriaCheckResult`
- **验收标准状态字段（`pending` → `passed` / `rejected`）的持久化更新由 AI 显式调用 `update_acceptance_criteria` 完成**，后端 `submit_acceptance` 不自动更新验收标准状态
- 仅验收标准的「新增 / 删除 / 内容修改 / 状态更新」均走 `update_acceptance_criteria`，且内容增删改需用户明确指令（核心字段规则）；状态更新属于验收环节常规操作，无需用户明确指令
- **禁止**以"用户确认强制通过"为由跳过验收标准核查；任何一项未达标都必须走打回分支
- AI 不得主观放宽验收标准，必须基于客观事实判断

**requireManualReview 联动逻辑总结**（submit_acceptance 调用时的强制联动，4 步链路不得断开）：
1. **actualStatus 标记规则**：`requireManualReview=true` 且未人工通过的标准，AI 必须将 `actualStatus` 标记为 `rejected`（不得标记为 `passed`），`evidence` 填入用户反馈的问题描述
2. **passed=false 自动触发**：任意 `actualStatus=rejected` 时，AI **自动改为 `passed=false` 流程**，不绕过校验、不询问用户是否强制通过、不以"整体可接受"为由跳过
3. **链式调用 create_issue**：`submit_acceptance` 返回 `needCreateIssueList=true` 时，AI **立即按 `nextAction` 链式调用 `create_issue`**（不得跳过、不得询问用户是否创建），每个 `rejected` 项创建一个独立 Issue，`taskId` 绑定 `failedTaskId`，按 Step 4 专项规则填充字段
4. **验收标准状态显式同步**：`submit_acceptance` 返回后，AI **显式调用 `update_acceptance_criteria`** 将验收标准状态同步（`pending` → `passed` / `rejected`），后端 `submit_acceptance` 不自动更新验收标准状态

---

#### Step 4（验收不通过分支，MUST DO）：创建独立问题清单（Issue）（绑定至当前失败任务）

当验收未通过时（任意验收标准 `actualStatus` 非 `passed`）：

1. `submit_acceptance(taskId, passed=false, criteriaCheckResult, notes="验收不通过原因")`
2. 后端自动回退任务为 `in_progress`，并将 `notes` 追加到任务描述
3. **返回值包含 `needCreateIssueList=true`、`failedTaskId=taskId`、`nextAction` 字段**，AI 必须按 `nextAction` 指令立即执行
4. **AI 必须立即调用 `create_issue` 创建独立问题清单（Issue）**（不得跳过、不得询问用户是否创建）：
   - 对每个未通过的问题创建一个独立 Issue
   - **`taskId` 必须绑定至返回值 `failedTaskId`**（实现问题清单与失败任务的精确绑定）
   - title：`修复【任务名称】验收缺陷-<问题项简述>`
   - 设置 `severity` 根据问题严重程度（fatal/serious/normal/suggestion）
   - 在 `description` 中记录验收失败的上下文、未通过验收标准、`evidence`
   - **`acceptanceCriteria` 必填，至少包含 1 条可检验的修复标准**（如「修复后重新人工验收通过」「用户反馈的问题现象已消失」等）
   - **requireManualReview=true 人工验收不通过专项规则**（强制执行，用户反馈「不通过」并 提供描述后立即触发）：
     1. AI **立即**调用 `create_issue` 创建独立 Issue，不得跳过、不得询问用户是否创建
     2. `taskId` 绑定为当前任务 ID（即 `failedTaskId`）
     3. `severity` 由 AI 根据反馈内容语义判断：
        - 反馈涉及核心功能不可用/崩溃/数据丢失 → `fatal`
        - 反馈涉及主要功能异常/交互阻塞 → `serious`
        - 反馈涉及次要功能异常/体验问题 → `normal`
        - 反馈为改进建议/优化意见 → `suggestion`
     4. `title` 格式：`修复【任务名称】人工验收缺陷-<验收标准简述>-<用户反馈摘要>`（用户反馈摘要截取前 20 字）
     5. `description` 必须包含以下结构化字段：
        - 完整反馈内容（用户描述原文，引用块格式）
        - 验收标准 `criterionId` 和标准内容
        - 验收时间、验收模式（`user_manual`）
        - 关联的 `criteriaCheckResult` 中该项的 `evidence`
     6. `acceptanceCriteria` 至少包含 1 条可检验的修复标准，建议格式：`修复后用户重新人工验收通过，反馈该问题已解决`
     7. `acceptanceMode` 设为 `user_manual`（人工验收不通过的问题，修复后必须由用户人工验收，AI 不得代验）
5. 生成摘要告知用户：已创建 N 个独立问题清单（Issue）用于追踪修复，列出每个 Issue ID

---

#### Step 5：向上同步父任务进度（后端自动联动）

**判断**：当前任务是否有父任务（`parentId` 存在）？

**是（有父任务）**：
1. **父任务进度由后端自动重新计算**（子任务完成/回退时自动触发）
2. AI 代理**无需**手动计算或调用 `update_task` 更新父任务进度
3. AI 代理通过 `get_task(parentId)` 获取最新进度，展示给用户
4. 若父任务全部子任务完成 → 先自动检查当前父任务验收标准完成情况 → 若有未达标项则列出并问：「父任务全部子任务已完成，但有 N 项验收标准未达标，是否提交父任务验收？」→ 若全部达标则直接建议：「全部子任务已完成且验收标准已达标，是否提交父任务验收？」→ 用户确认后从 Step 1 重新开始

**否（无父任务/已是根任务）** → 进入 Step 6。

---

#### Step 6：依赖流转与最终提示

`get_next_task` 查询下游待办，生成完成简报：
- ✅ 任务「XX」已完成并验收通过
- 📊 进度同步：父任务「Parent」进度已更新至 X%（后端自动计算）
- 🔜 下游任务「YY」已解除依赖，可开始执行

---

**验收流程总示意图**：

```
用户说「A做完了」
    │
    ▼
AI 调用 get_task(A) ─── children 有 A1, A2, A3? ─→ AI 递归验收 A1 → A2 → A3
    │                                              │
    │ 无子任务或全部子任务已验收                       │
    ▼                                              │
AI 检查 acceptanceCriteriaList ──→ 逐条核查填充 criteriaCheckResult
    │                                  │            │
    ├── 全部 actualStatus=passed → submit_acceptance(A, true, criteriaCheckResult) ◄──────┘
    │              → 后端硬性校验通过 → 自动置 completed/100
    │
    └── 任意 actualStatus≠passed → submit_acceptance(A, false, criteriaCheckResult, notes)
                                  → 后端自动回退为 in_progress
                                  → 返回 needCreateIssueList=true, failedTaskId=A, nextAction=...
                                  → AI 立即按 nextAction 调用 create_issue 创建独立问题清单（Issue）（taskId=A）
                                    每个未通过标准一个独立 Issue，不得跳过
    │
    ▼
A 有父任务 Parent?
    ├── 是 → 后端自动重算 Parent 进度 → AI 通过 get_task 获取最新进度
    │        ├── 全部子任务完成 → 提示用户是否验收 Parent
    │        │      └── 用户确认 → 递归执行验收流程
    │        └── 还有未完成 → 展示当前进度
    │
    └── 否 → get_next_task → 生成完成简报
```

### 4. 异常/分支处理规则

| 场景 | 处理方式 |
|---|---|
| 子任务处于 pending | 先问是否先开始该子任务；若拒绝再问：「是否忽略并直接验收当前任务？」 |
| 子任务处于 in_progress | 先检查子任务进度 → 进度 ≥ 80% 则建议先完成 → 进度 < 80% 则问：「是否先完成子任务再验收当前任务？」 |
| 用户要求跳过验收直接标记完成 | **约束**：①仅允许叶子任务（无子任务）跳过验收；②父任务禁止跳过（必须依赖子任务验收状态）；③跳过操作需在 `notes` 中记录「用户强制跳过验收」日志；④执行 `update_task(status='completed', progress=100, notes='用户强制跳过验收')`，不创建问题清单（Issue） |
| **验收标准未全部通过** | **必须 `submit_acceptance(passed=false, *criteriaCheckResult)`，不得以"用户确认强制通过"为由跳过**。返回值 `needCreateIssueList=true` 时立即按 `nextAction` 调用 `create_issue` 创建独立问题清单（Issue） |
| **后端拦截假通过**（传 `criteriaCheckResult` 但任意 `actualStatus` 非 `passed` 且 `passed=true`） | 收到 `BadRequestException` 后，AI 必须：①**二次核查验收标准**（重新 `get_task` 获取最新 `acceptanceCriteriaList`，避免重复错误）；②改为 `passed=false` 重新调用 `submit_acceptance(passed=false, *criteriaCheckResult)`；③**首次拦截场景**（任务此前未创建过 Issue）：立即按返回值 `nextAction` 调用 `create_issue` 创建独立 Issue，**不得跳过、不得询问用户**；④**重复拦截场景**（任务已绑定 Issue）：先通过 `list_issues(taskId=失败任务ID)` 查询已有 Issue，对已存在的 Issue 调用 `update_issue` 追加新的失败原因，避免重复创建 |
| 验收打回（passed=false） | AI 代理必须立即按返回值 `nextAction` 调用 `create_issue` 创建独立问题清单（Issue），**taskId 绑定至返回值 `failedTaskId`** |
| 父任务全部子任务完成但用户暂不验收 | 仅展示进度，不做任何操作，等待用户后续指令 |
| 父任务进度查询 | AI 通过 `get_task` 获取父任务详情，后端已自动计算最新进度 |

### 5. 问题清单（Issue）全生命周期管理（闭环规则）

**Issue 状态机**：

```
pending（待修复） → fixing（修复中） → verified（验收通过） → completed（已关闭）
                                          ↓
                                       （可回退到 fixing 重新修复）
```

**合法状态流转**（后端 `issue.service.ts` 严格校验）：

- `pending` → `fixing`（开始修复）
- `fixing` → `verified`（修复并验收通过）/ `pending`（回退到待修复）
- `verified` → `completed`（最终关闭）/ `fixing`（重新修复）
- `completed` → `fixing`（重新打开）

**状态流转规则**：

1. **创建（pending）**：验收失败时由 AI 按 Step 4 创建，初始状态 `pending`，`taskId` 绑定至失败任务
2. **修复中（fixing）**：用户说「开始修复 Issue XX」「处理 QAxx」→ `update_issue(status='fixing')`
3. **验收通过（verified）**：用户说「Issue 修好了」「QAxx 验收通过」→ `verify_issue(passed=true)`
   - fatal / serious 级别 Issue 强制使用 `mode=user_manual`（人工验收），后端拒绝 `mode=ai_self`
   - normal / suggestion 级别 Issue 允许 `mode=ai_self`（AI 自验）
4. **打回（修复未通过）**：用户说「Issue 还没修好」→ `verify_issue(passed=false)` → 状态回退至 `fixing`（追加上下文到 `contextHistory`），可继续修复
5. **关闭（completed）**：
   - `verified` 状态的 Issue 经人工复核后 → `update_issue(status='completed')` 最终关闭
   - 任务取消时，关联 Issue 由 AI 批量 `update_issue(status='completed', notes='任务取消')` 关闭

**Issue 修复闭环**（修复后联动原任务重新验收）：

1. Issue 验收通过（`verified`）后，AI 自动提醒用户：「✅ 问题清单（Issue）QAxx 已修复验收通过，可重新触发原任务「XX」的验收流程，是否执行？」
2. 用户确认后，AI 重新执行第七章验收流程 Step 1 ~ Step 6：
   - `get_task(原失败任务ID)` 获取最新状态
   - 重新核查验收标准，构造 `criteriaCheckResult`
   - 调用 `submit_acceptance` 提交验收
3. 原任务验收通过后，关联 Issue 由 AI 显式 `update_issue(status='completed')` 关闭，形成流程闭环

**约束**：
- Issue 创建后不得删除（工具白名单限制），仅可通过 `completed` 状态归档
- 一个失败任务可关联多个 Issue（每个未通过验收标准对应一个独立 Issue）
- Issue 验收通过后，AI 不得自动直接调用 `submit_acceptance` 重新验收原任务，必须先征得用户确认
- **不存在 `rejected` / `closed` 状态**，打回实际是回退到 `fixing`，关闭实际是进入 `completed`

## 八、项目同步机制（三级触发）

按同步深度分为三级，自动与手动结合，严格按触发条件执行对应深度。

### 1. 轻量同步（自动触发）

**触发时机**：每次任务完成验收后自动执行（一级主动，无需用户指令）

**同步范围**：任务状态 + 进度 + 父子验收联动

**执行流程**：
1. 执行「任务完成验收流程」（见第七章）：`get_task` 查询子任务 → 递归验收子任务 → 验收当前任务 → 递归同步父任务进度
2. `get_next_task` 查询下游待办，提示「下游任务已解除依赖」

**指令示例**：
- 「XX做完了」「搞定了」→ 触发轻量同步（含完整验收流程）

### 2. 中等同步（用户触发）

**触发时机**：用户主动要求同步项目情况（二级主动，先尝试从上下文推断同步范围再执行）

**同步范围**：任务状态 + 进度 + 验收结果 + 问题清单

**执行流程**：
1. `list_tasks` 拉取所有根任务
2. 对每个根任务 `get_task` 获取详情，`list_tasks` 递归获取子任务（仅一层）
3. 对比任务状态与进度，`update_task` 批量修正不一致的进度
4. 对状态为 `completed` 但未验收的任务，**遵循「先子后父」原则**：
   - 先检查该任务的所有子任务是否已验收
   - 子任务未验收的，先递归验收子任务
   - 全部子任务验收后，再 `submit_acceptance` `passed=true` 提交父任务验收
5. `get_task` 检查各任务验收标准完成情况（返回值含 acceptanceCriteriaList）
6. 汇总未通过验收、阻塞、依赖异常等问题清单
7. 生成同步报告（已完成/进行中/待开始统计 + 异常项列表）

**指令示例**：
- 「同步项目」「同步一下」「更新项目状态」「同步任务进度」

### 3. 深度同步（用户显式要求）

**触发时机**：用户明确要求深度/全面同步（二级主动，先尝试推断同步重心再执行）

**同步范围**：代码扫描 + 任务对比 + 进度修正 + 问题清单生成

**代码扫描规则**：
- **扫描目录**：项目根目录（排除 `node_modules` / `.git` / `dist` / `build` / `.next` / `out` 等构建产物目录）
- **扫描文件类型**：源代码文件（`.ts` / `.tsx` / `.js` / `.jsx` / `.vue` / `.py` / `.java` / `.go` / `.rs` / `.c` / `.cpp` 等）
- **扫描内容**：TODO / FIXME / 未实现功能 / 潜在问题注释
- **文件规则**：单文件超过 1000 行的不深入扫描，仅记录文件大小告警

**执行流程**：
1. 执行中等同步全流程（步骤 1-7）
2. 扫描项目代码结构（目录结构、关键文件存在性）
3. 对比每个任务描述与实际代码实现，评估真实进度
4. `update_task` 调整与实际不符的进度
5. 扫描代码中的 TODO / FIXME / 未实现功能 / 潜在问题
6. `create_issue` 将发现的问题创建为独立问题清单（Issue）（绑定至任务）
7. 重算父任务进度 `update_task`
8. 生成详细同步报告（含代码扫描结果 + 问题清单 + 进度变更明细）

**指令示例**：
- 「深度同步」「全面同步」「扫描项目并同步」「深度检查项目」

### 4. 同步规则与约束

- **自动触发仅限轻量同步**：不主动发起中等/深度同步，避免干扰用户
- **中等/深度同步前先触发澄清**：先结合当前项目状态说明同步范围 → 若有明显问题则直接建议：「检测到项目最近有 X 个变更，建议执行中等同步，是否执行？」→ 若无法判断则提问：「将执行项目同步，请确认范围？（轻量同步/中等同步/深度同步）」
- **深度同步较重**：涉及代码扫描，建议仅在里程碑节点使用
- **同步过程可中断**：用户说「停」「不用了」→ 立即停止同步流程
- **同步结果必反馈**：无论哪级同步，完成后均需生成简报（已完成数/进行中数/待开始数/问题数）

**同步简报模板**：
- 「📊 同步完成：已完成 X 个，进行中 Y 个，待开始 Z 个，发现 N 个问题：[问题列表]」

## 九、代码修改任务同步机制

当用户提出任何代码修改意图（修复 Bug、优化性能、新增功能、重构代码等）时，AI 必须先检查是否存在相关任务，确保代码修改与任务系统保持同步。

### 1. 触发条件

**触发场景**：用户提出任何代码修改意图，包括但不限于：
- 修复类：「修复 XX bug」「XX 报错了」「XX 不工作」
- 优化类：「优化 XX 性能」「XX 太慢了」「改进 XX」
- 新增类：「加一个 XX 功能」「实现 XX」
- 重构类：「重构 XX」「整理 XX 代码」「拆分 XX」

**前置条件**：项目中存在主任务（根任务）。若主任务不存在，静默跳过整个流程，仅执行用户请求的代码修改。

### 2. 查找流程

**步骤 1：检查主任务是否存在**
```
list_tasks(parentId="") → 获取所有根任务
```
- 若根任务列表为空 → 静默跳过，不触发任何任务操作
- 若存在根任务 → 进入步骤 2

**步骤 2：遍历主任务下的子任务**
```
对每个根任务：
  list_tasks(parentId=根任务ID) → 获取直接子任务列表
```

**步骤 3：关键词 + 语义匹配**
- 提取用户修改意图中的关键词（模块名、功能名、文件名、错误信息等）
- 与子任务标题、描述进行关键词匹配
- 关键词无匹配时，结合上下文语义判断相关性（如「登录失败」匹配「认证模块」「权限校验」等）
- 匹配结果分三类处理（见下文）

### 3. 三种匹配结果处理

#### 情况 A：存在相关子任务

**处理方式**：先尝试根据代码修改范围自动推断同步方式，无法推断再发起提问

**执行流程**：
1. 向用户展示匹配到的相关任务（标题 + ID + 当前进度 + 状态）
2. **触发澄清**：先分析代码修改的性质 → 若是增量修改（如加功能）则自动选择「更新现有任务」→ 若是独立修改（如修 Bug）则自动选择「新建子任务」→ 若无法判断类型则展示选项提问：
   「检测到以下任务与本次修改相关，代码修改看起来是 XX 类型，是否自动同步任务？（支持：更新现有任务/新建子任务/仅修改代码）」
3. 根据用户选择执行：
   - **更新现有任务** → `update_task` 更新进度/状态，修改完成后执行「任务完成验收流程」（见第七章）：`get_task` 查询子任务 → 递归验收子任务 → 验收当前任务 → 递归同步父任务进度
   - **新建子任务** → `create_task` 在相关任务下创建子任务，记录本次修改内容
   - **仅修改代码** → 不调用任何任务工具，直接执行代码修改

#### 情况 B：不存在相关子任务

**处理方式**：先尝试从修改范围推断是否应创建任务，无法推断再发起提问

**执行流程**：
1. 告知用户：「未检测到与本次修改相关的子任务」
2. **触发澄清**：先分析代码修改的规模和影响范围 → 若是小改动（如修复一两行）则自动选择「不创建，仅修改代码」→ 若是较大改动（新增模块/重构）则自动选择「创建子任务（推荐）」→ 用户可在执行后随时手动调整
3. 若无法自动推断，再提问：「是否需要创建任务记录本次修改？（支持：创建子任务/创建独立任务/不创建）」

#### 情况 C：主任务不存在

**处理方式**：静默跳过，不触发任何任务操作

**执行逻辑**：
- 不提醒用户任务缺失
- 不提议创建主任务
- 直接执行用户请求的代码修改
- 不调用任何任务工具

**兜底提示**：若用户后续主动询问任务同步（如「为什么不更新任务？」），AI 应说明：「当前项目中未检测到主任务（根任务），代码修改未自动同步到任务系统。如需启用同步，请先创建主任务。」

### 4. 执行约束

- **匹配必须精准**：关键词匹配不到时，先尝试触发澄清（结合语义分析做最佳猜测并标注「猜测」）→ 若仍无法确定再提问确认
- **展示匹配结果**：情况 A 必须展示任务列表供用户选择，不自动决定
- **不阻塞代码修改**：用户选择「仅修改代码」时立即执行，不强制同步
- **新建任务需确认**：情况 B 先自动推断，推断失败再提问
- **主任务缺失静默**：情况 C 不打扰用户，保持代码修改流畅性
- **可随时关闭**：用户说「不用管任务」「别同步」→ 跳过整个流程

## 十、任务内容修改与验收标准同步机制

当 AI 代理修改任务内容（如标题、描述、技术栈、功能范围等）后，应自动同步更新该任务及所有子任务的验收标准，确保任务描述与验收标准保持一致。

### 1. 触发场景

- 用户要求修改任务标题或描述内容
- 用户要求更换技术栈（如 Vue 2 → Vue 3、MySQL → PostgreSQL）
- 用户要求调整功能范围（缩减或扩展）
- AI 代理在代码修改过程中需要同步更新任务描述
- 任何导致任务内容发生实质性变更的操作

### 2. 执行流程

#### Step 1：修改任务内容

AI 代理按用户指令调用 `update_task` 修改任务内容（title / description 等）。

---

#### Step 2：检查当前任务验收标准

1. 调用 `get_task(taskId)` 获取当前任务的验收标准列表（`acceptanceCriteriaList`）
2. 根据修改后的任务内容，逐条分析验收标准是否需要同步：
   - **需要删除**：验收标准引用了旧技术栈/旧功能名，不再适用于新内容 → `acceptanceCriteriaOps: [{ op: "delete", criterionId: "xxx" }]`
   - **需要更新**：验收标准描述需要反映新的技术栈/功能范围 → `acceptanceCriteriaOps: [{ op: "update", criterionId: "xxx", content: "新描述" }]`
   - **需要新增**：新内容引入了新的验收需求，现有标准未覆盖 → `acceptanceCriteriaOps: [{ op: "add", content: "新验收标准" }]`
3. 执行完成变更后生成摘要

**变更摘要示例**：
> 已同步任务「XX」的验收标准：
> - 更新：「使用 Vue 3 Composition API 开发」→ 已更新为「使用 Vue 3 Composition API 开发」
> - 删除：「兼容 Vue 2 选项式 API」→ 已删除（不再适用）
> - 新增：「使用 Vite 构建工具」→ 已添加

---

#### Step 3：递归同步子任务验收标准

1. 调用 `get_task(taskId)` 获取 `children` 字段（子任务列表）
2. 对每个子任务递归执行 Step 2
3. 确保所有层级的验收标准都与修改后的任务内容保持一致
4. 汇总所有层级变更生成完整摘要

---

#### 执行流程总示意图

```
用户要求修改任务内容
    |
    v
AI 调用 update_task 修改内容（title/description）
    |
    v
AI 调用 get_task(taskId) 获取验收标准列表
    |
    v
逐条检查验收标准是否需要同步
    |--- 过时/不适用 → acceptanceCriteriaOps: delete
    |--- 需要更新内容 → acceptanceCriteriaOps: update
    └--- 新增需求 → acceptanceCriteriaOps: add
    |
    v
子任务列表非空?
    |--- 是 → 递归每个子任务执行 Step 2
    └--- 否 → 生成变更摘要
    |
    v
生成完整变更摘要告知用户
```

### 3. 示例场景

**场景一：更换技术栈**

- 用户指令：「将这个任务的技术栈从 Vue 2 改为 Vue 3」
- AI 操作：
  1. `update_task(taskId, { description: "...Vue 3..." })`
  2. 检查验收标准：找到 `兼容 Vue 2 选项式 API` → 删除；`使用 Vue 2 开发` → 更新为 `使用 Vue 3 Composition API 开发`
  3. 递归子任务：对每个子任务重复上述检查
  4. 生成变更摘要

**场景二：修改功能范围**

- 用户指令：「XX 功能从"支持导入"改为"支持批量导入"」
- AI 操作：
  1. 更新任务描述
  2. 检查验收标准：`导入功能可用` → 更新为 `批量导入功能可用`；新增 `单次可导入 ≥ 1000 条记录`
  3. 递归同步子任务验收标准
  4. 生成变更摘要

**场景三：调整项目方向**

- 用户指令：「去掉移动端适配需求，专注桌面端」
- AI 操作：
  1. 更新任务描述，移除移动端相关描述
  2. 检查验收标准：删除所有包含「移动端」「响应式」「触屏」等关键词的验收标准
  3. 递归子任务，同步所有受影响的标准
  4. 生成变更摘要

### 4. 关键约束

- **必须执行**：修改任务内容后，AI 代理必须检查并同步验收标准，不得跳过此步骤
- **递归子任务**：必须递归检查所有子任务的验收标准，不得仅检查当前任务
- **准确判断**：AI 代理应根据修改后的内容准确判断验收标准是否需要变更，避免误删或遗漏
- **变更摘要**：同步完成后必须生成变更摘要告知用户
- **用户可介入**：对于批量删除或新增验收标准的情况，AI 代理先尝试基于任务内容自动判断哪些标准需删除/新增 → 再展示变更列表给用户确认 → 用户确认后执行操作
- **不影响验收状态**：同步验收标准内容时，不改变已有验收标准的 `passed` / `rejected` 状态，仅更新 content

## 十一、模糊需求意图识别与分流（用户未明确操作类型时）

当用户调用技能发起一个需求，但**未明确指定操作类型**（创建任务/修改任务/创建问题清单/修改问题清单）时，AI 必须先理解需求性质，再结合当前任务状态决定具体操作，**禁止在未查询当前任务状态的情况下盲猜**。

### 1. 触发场景

**触发条件**：用户发起的需求中**未包含明确动作词**（创建/修改/建个/改个/加个 Issue/删掉 等），仅描述了意图或目标。

**典型触发话术**：
- 「帮我处理 XX」「我想要 XX 功能」
- 「XX 有问题」「XX 不太对」「XX 报错了」
- 「优化一下 XX」「改进一下 XX」「重构 XX」
- 「需要 XX」「希望支持 XX」「XX 应该要 YY」
- 「XX 完成了但还有点问题」「XX 验收后又发现一个情况」

**不触发本章节的场景**（已有明确指令，直接走第二章被动触发速查表）：
- 「建个任务」「加个待办」→ 直接走 `create_task`
- 「改个任务标题」「调整优先级」→ 直接走 `update_task`
- 「建个问题清单」「加个 Issue」→ 直接走 `create_issue`
- 「改 Issue 的严重级别」→ 直接走 `update_issue`

### 2. 决策维度（4 维度综合判断）

AI 在分流时必须综合以下 4 个维度，**不得仅凭单一维度判断**：

#### 维度一：需求性质

从用户话术中提取关键词，分类需求性质：

| 需求性质 | 关键词特征 | 倾向操作 |
|---|---|---|
| 新功能/新模块/新需求 | 「想要」「需要」「希望支持」「新增」 | 倾向 **创建任务** |
| Bug/缺陷/报错/验收失败 | 「有问题」「报错」「不对」「失败了」「缺陷」 | 倾向 **创建问题清单** |
| 优化/调整/重构 | 「优化」「改进」「重构」「调整」「完善」 | 倾向 **修改现有任务** |
| Issue 修复调整 | 「这个 Issue」「问题清单改一下」「修复方案调整」 | 倾向 **修改问题清单** |

#### 维度二：与现有任务的关联性

- 调用 `list_tasks(parentId="")` 获取所有根任务
- 对每个根任务调用 `get_task` 获取子任务列表（仅一层）
- 调用 `list_issues` 获取所有问题清单
- 关键词 + 语义匹配用户需求与现有任务/Issue 的标题、描述
- 标注匹配强度：
  - **强匹配**：用户需求与某现有任务高度相关 → 倾向 **修改该任务** 或 **在该任务下创建子任务**
  - **弱匹配/无匹配**：用户需求与现有任务无明确关联 → 倾向 **创建新任务**
  - **匹配到已 completed 任务**：已完成任务出现回归问题 → 倾向 **创建问题清单绑定该任务**
  - **匹配到现有 Issue**：与已有问题清单相关 → 倾向 **修改该 Issue** 而非新建

**任务/问题标识解析规则（用户从看板右键菜单复制粘贴时）**：

FlowTask 看板支持从右键菜单复制带类型前缀的标识文本，AI 在解析用户输入时必须按以下规则识别：

- 形如 `任务：XXXX(任务ID)` → 解析为**任务**引用，提取任务 ID 后调用 `get_task(taskId=任务ID)` 查询任务详情
- 形如 `问题：XXXX(问题ID)` → 解析为**问题清单（Issue）**引用，提取问题 ID 后调用 `get_issue(issueId=问题ID)` 查询问题详情
- 用户输入**未标注前缀**（既无「任务：」也无「问题：」前缀，仅有标题或 ID 字符串）时，AI 必须在两处都查找：先调用 `list_tasks` / `get_task` 在任务中匹配，再调用 `list_issues` / `get_issue` 在问题清单中匹配，按匹配结果决定后续操作

#### 维度三：任务当前状态

| 目标任务状态 | 处理方式 |
|---|---|
| `pending` / `in_progress` | 可直接 `update_task` 修改内容、补充描述 |
| `completed` | **禁止直接修改**，应 `create_issue` 创建问题清单追踪新发现的问题 |
| `cancelled` | 询问用户是否重新激活或创建新任务 |
| 目标任务存在未修复的 Issue | 优先 `update_issue` 补充/修改现有 Issue，而非新建 |

#### 维度四：用户历史意图（会话上下文）

- 检查会话最近 N 轮对话，识别用户当前关注的核心任务/Issue
- 若用户最近在讨论任务 A，新需求应优先关联到任务 A
- 若用户最近在处理 Issue B，新需求应优先关联到 Issue B
- 若会话上下文无相关历史 → 仅走维度一/二/三的判断
- **本维度优先级最低**，仅作为辅助参考，不得凌驾于维度一/二/三之上

### 3. 分流决策矩阵

| 需求性质 | 关联性 | 目标任务状态 | 推荐操作 | 工具链路 |
|---|---|---|---|---|
| 新功能 | 无匹配 | - | 创建任务 | `list_tasks` → `create_task` |
| 新功能 | 弱匹配 | pending/in_progress | 创建子任务 | `get_task` → `create_task(parentId)` |
| Bug | 无匹配 | - | 创建任务（描述中标记 Bug） | `list_tasks` → `create_task` |
| Bug | 强匹配 | completed | 创建问题清单 | `create_issue(taskId=匹配任务)` |
| Bug | 强匹配 | pending/in_progress | 修改任务 + 创建问题清单 | `update_task` + `create_issue` |
| 优化 | 强匹配 | pending/in_progress | 修改任务 | `update_task` |
| 优化 | 强匹配 | completed | 创建问题清单（severity=suggestion） | `create_issue` |
| 优化 | 无匹配 | - | 创建任务 | `create_task` |
| Issue 修复调整 | 匹配现有 Issue | - | 修改问题清单 | `list_issues` → `update_issue` |
| 性质模糊 | - | - | 先澄清再判断 | 提问澄清 |

### 4. 执行流程（先澄清再确认模式）

#### Step 1：理解用户需求性质

- 从用户话术中提取关键词，分类为「新功能/Bug/优化/Issue 调整」
- 若性质模糊无法判断，先向用户澄清：「您描述的「XX」更接近以下哪种？
  1. 新功能开发
  2. Bug 修复
  3. 现有功能优化
  4. 已有问题清单的修复调整」

#### Step 2：查询当前任务状态

- `list_tasks(parentId="")` 获取所有根任务
- 对每个根任务 `get_task` 获取直接子任务列表
- `list_issues` 获取所有问题清单
- 综合形成「项目当前任务/问题清单全景」

#### Step 3：匹配关联性

- 关键词匹配 + 语义匹配用户需求与现有任务/Issue
- 标注匹配强度（强/弱/无）
- 记录匹配到的目标任务及其当前状态

#### Step 4：结合会话上下文（用户历史意图）

- 检查最近 N 轮对话，识别用户当前关注的核心任务/Issue
- 若有明确关注对象，优先关联到该对象（但不得凌驾于维度一/二/三之上）

#### Step 5：生成分流建议并等待用户确认

**先澄清再确认模式**：基于 Step 1-4 的判断，生成分流建议并展示给用户：

```
📋 需求「XX」分流建议：
- 需求性质：Bug 修复
- 关联任务：找到强匹配任务「登录功能」（状态：completed）
- 推荐操作：创建问题清单绑定至该任务（severity=serious）
- 是否执行？
```

**用户确认后** → 执行对应工具调用
**用户否定后** → 询问：「请明确您希望的操作：
  1. 创建新任务
  2. 修改现有任务（请提供任务 ID 或标题）
  3. 创建问题清单
  4. 修改问题清单（请提供 Issue ID）」

### 5. 关键约束

- **不得跳过澄清直接执行**：模糊场景必须先展示分流建议，征得用户确认
- **不得仅凭单一维度判断**：必须综合 4 个维度，避免单一维度误导
- **必须先查询当前任务状态**：禁止在未调用 `list_tasks` / `get_task` / `list_issues` 的情况下盲猜
- **核心字段修改仍需明确指令**：分流到"修改任务"分支后，涉及 `title` / `parentId` / `projectId` 等核心字段时，仍需用户明确指令（见第一章 5.3 节）
- **会话上下文优先级最低**：维度四仅作为辅助参考，不得凌驾于维度一/二/三之上
- **与代码修改同步机制协同**：若用户需求涉及代码修改，走第九章代码修改任务同步机制；本章节处理非代码修改类的模糊需求
- **完成后联动其他章节**：
  - 分流到"修改任务"分支且涉及内容变更 → 联动第十章任务内容修改与验收标准同步机制
  - 分流到"创建问题清单"分支 → 遵循第七章 Step 4 的 Issue 创建规范（severity、title、taskId 绑定）
  - 分流到"创建任务"分支 → 遵循第四章任务拆解规则的拆解建议

### 6. 与其他章节的关系

| 关联章节 | 关系说明 |
|---|---|
| 第一章 主动调用核心规则 | 本章节属于二级主动（先触发澄清再确认），受第一章风险等级约束 |
| 第二章 被动触发速查表 | 用户已明确指令时直接走第二章，不进入本章节 |
| 第四章 任务拆解规则 | 分流到"创建任务"分支后，复杂任务按第四章规则建议拆解 |
| 第七章 任务完成验收流程 | 分流到"创建问题清单"分支后，按第七章 Step 4 规范创建 Issue |
| 第九章 代码修改任务同步机制 | 代码修改类需求走第九章，本章节处理非代码类模糊需求 |
| 第十章 任务内容修改与验收标准同步 | 分流到"修改任务"分支且涉及内容变更时，联动第十章同步验收标准 |

## 十二、MCP 服务基础信息

| 属性 | 值 |
|---|---|
| 服务名称 | 本地MCP服务 |
| 传输方式 | stdio |
| 限流策略 | 100 次/分钟 |
| AI 白名单 | 已启用 |
| 操作日志 | 已启用 |

## 十三、全局开关控制规则

将分散的刹车/开关规则汇总为本章，统一管理 AI 主动触发的启用/禁用边界。

### 1. 全局关闭开关

**触发话术**：
- 「不用管任务」「别同步」「不要管任务」
- 「关闭任务同步」「停止自动同步」
- 「我自己处理，你别管」

**生效范围**：
- 关闭所有一级主动触发（任务完成验收流程、任务执行流程、进度更新）
- 关闭所有二级主动触发（任务创建、拆解、优先级调整）
- 关闭代码修改任务同步机制（第九章）
- 关闭项目同步机制中的自动轻量同步
- **保留**三级主动（仅查询）和被动触发（用户明确指令时仍可调用）

**恢复话术**：
- 「恢复任务同步」「继续管任务」「启用自动同步」
- 「开始同步任务」「帮我管任务」

### 2. 单项关闭开关

| 关闭项 | 触发话术 | 生效范围 |
|---|---|---|
| 关闭执行流程 | 「别自动执行任务」「不要自动开工」 | 仅禁用任务执行流程（第六章） |
| 关闭验收流程 | 「别自动验收」「不要自动标记完成」 | 仅禁用任务完成验收流程（第七章） |
| 关闭代码同步 | 「代码修改别同步任务」 | 仅禁用代码修改任务同步机制（第九章） |
| 关闭项目同步 | 「别同步项目」「不要项目同步」 | 仅禁用项目同步机制（第八章）中的自动触发 |

### 3. 开关规则约束

- **关闭优先**：用户表达关闭意图时，立即生效，不询问原因
- **恢复确认**：用户表达恢复意图时，先确认「是否恢复全部默认规则？（包括主动触发/同步/验收等）」→ 用户确认后生效
- **关闭期间静默**：关闭期间不主动提醒用户「任务同步已关闭」
- **被动触发不受影响**：即使用户关闭了主动触发，被动触发（用户明确指令）仍可正常调用工具
- **会话级生效**：开关状态仅在当前会话生效，新会话默认全部启用（临时关闭，不持久化）
- **恢复方式**：
  - 用户说「恢复任务同步」「开启自动验收」「继续管任务」即可恢复对应开关
  - 新开会话时所有开关默认重置为开启状态
  - 关闭后所有主动触发逻辑失效，仅响应用户明确指令（被动触发）

## 十四、连接配置

### stdio 模式

通过子进程方式启动 MCP Server，客户端通过 stdin/stdout 通信。

**启动命令：**

```bash
node F:\trae\FlowTask\electron\out\mcp\mcp-server.js
```

**环境变量：**

- `MCP_CONFIG_ID=flowtask-default`
- `MCP_TRANSPORT=stdio`
- `MCP_SERVER_PORT=3456`
- `MCP_EXPOSED_TOOLS=create_task,get_task,list_tasks,get_task_tree,update_task,update_acceptance_criteria,update_execution_flow,get_next_task,submit_acceptance,create_issue,list_issues,get_issue,verify_issue`
- `MCP_RATE_LIMIT=100`
- `MCP_LOG_ENABLED=true`
- `MCP_USE_WHITELIST=true`

### AI IDE 配置 JSON

将以下配置添加到 Cursor / Trae / Windsurf 等 AI IDE 的 MCP 配置文件中：

```json
{
  "mcpServers": {
    "flowtask": {
      "command": "node",
      "args": [
        "F:\\trae\\FlowTask\\electron\\out\\mcp\\mcp-server.js"
      ],
      "env": {
        "MCP_CONFIG_ID": "flowtask-default",
        "MCP_TRANSPORT": "stdio",
        "MCP_SERVER_PORT": "3456",
        "MCP_EXPOSED_TOOLS": "create_task,get_task,list_tasks,get_task_tree,update_task,update_acceptance_criteria,update_execution_flow,get_next_task,submit_acceptance,create_issue,list_issues,get_issue,verify_issue",
        "MCP_RATE_LIMIT": "100",
        "MCP_LOG_ENABLED": "true",
        "MCP_USE_WHITELIST": "true"
      }
    }
  }
}
```

**配置字段释义**：
- `command`：MCP Server 启动命令（stdio 模式下为可执行文件路径）
- `args`：启动参数（含服务端口、传输方式等）
- `env`：环境变量（含数据库路径、日志级别等，可根据本地路径修改适配）
- `transport`：传输方式（stdio / http / sse）
## 十五、可用工具

### 1. `create_task`（创建任务）

创建一个新任务。可指定父任务 ID 实现嵌套层级，可设置标题、描述、优先级、验收标准等。验收标准为对象数组，每项含 content（必填）、status（可选，默认 pending）、notes（可选）。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `title` | string | 是 | 任务标题 |
| `description` | string | 否 | 任务详细描述 |
| `parentId` | string | 否 | 父任务 ID，不填则创建为根任务 |
| `priority` | string | 否 | 优先级，默认 medium（可选值：low / medium / high） |
| `acceptanceCriteria` | array | 否 | 验收标准列表（可选）。每项含 content（必填）、status（可选，默认 pending）、notes（可选） |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | 新建任务 ID |
| `title` | string | 任务标题 |
| `parentId` | string | 父任务 ID（根任务为空） |
| `status` | string | 初始状态，固定为 pending |
| `priority` | string | 优先级 |
| `progress` | integer | 初始进度，固定为 0 |
| `acceptanceCriteriaList` | array | 验收标准列表（含 criterionId/content/status/notes） |
| `createdAt` | string | 创建时间 ISO 字符串 |

### 2. `get_task`（获取任务详情）

获取指定任务的详细信息，**仅返回一层直接子任务（不含孙任务）**。children 字段为精简版子任务列表，如需获取完整任务树层级结构（含所有后代节点），请使用 get_task_tree。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | 任务 ID |
| `title` | string | 任务标题 |
| `description` | string | 任务描述 |
| `parentId` | string | 父任务 ID（根任务为空） |
| `status` | string | 任务状态（pending/in_progress/completed/cancelled） |
| `priority` | string | 优先级（low/medium/high） |
| `progress` | integer | 进度（0-100） |
| `children` | array | 精简版直接子任务列表（仅一层，不含孙任务。含 id/title/status/progress/order/parentId） |
| `acceptanceCriteriaList` | array | 验收标准列表（含 criterionId/content/status/notes） |
| `executionOrder` | array | 执行顺序数组（直接子任务 ID 有序列表） |
| `blockDeep` | boolean | 阻塞深入标记 |
| `acceptedAt` | string | 验收通过时间（未验收为 null） |

### 3. `list_tasks`（列出任务）

列出任务列表（仅返回一层，避免数据量过大）。不传 parentId 或传空字符串均返回所有根任务；传具体任务 ID 则返回该任务的直接子任务（不含孙任务）。如需查看单个任务详情（含描述、验收标准），请使用 get_task；如需一次性获取完整任务树层级结构（含所有后代节点），请使用 get_task_tree。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `parentId` | string | 否 | 父任务 ID。不传或传空字符串返回根任务；传具体任务 ID 返回该任务的直接子任务（仅一层，不含孙任务） |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `data` | array | 任务精简列表（含 id/title/status/priority/progress/order/parentId） |
| `total` | integer | 总数 |

### 4. `get_task_tree`（获取任务树）

获取指定任务的完整任务树层级结构（递归返回所有后代节点，不限制层级深度）。每个节点仅含 id/title/status/childrenCount/children 精简字段，剥离 description 等大字段以避免响应过大导致 MCP 调用失败或 AI 上下文过长。**与 get_task 区别**：get_task 仅返回一层直接子任务且含完整字段；本工具返回完整层级树但每节点仅精简字段。**使用场景**：任务合并预览、深度同步扫描、任务树全景展示、模糊需求关联性判断、判断叶子节点位置。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID（必填，从该任务开始递归向下构建完整子树） |
| `maxDepth` | integer | 否 | 最大递归深度（可选，默认不限制）。1=仅直接子任务（等价于一层），2=含孙任务，3=含曾孙任务，不传=递归到所有叶子节点。建议任务树较大时主动传入以控制响应体积 **[约束：正整数；不传或非法值时不限制深度]** |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `root` | object | 根任务节点（嵌套结构，含 id/title/status/childrenCount/children 数组，children 嵌套体现层级关系） |
| `totalNodes` | integer | 整棵树节点总数（便于 AI 判断任务树规模） |
| `maxDepthApplied` | integer | 实际应用的最大深度（null 表示未限制深度） |

### 5. `update_task`（更新任务）

更新任务基础属性（标题、描述、状态、优先级、进度、父任务归属）。验收标准请用 update_acceptance_criteria，执行流程请用 update_execution_flow。注意：修改 parentId 属于核心字段变更，AI 代理必须征得用户确认后才能执行。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |
| `title` | string | 否 | 新标题（核心字段，需明确指令） **[约束：属于核心字段，修改需用户明确指令]** |
| `description` | string | 否 | 新描述 |
| `status` | string | 否 | 任务状态（可选值：pending / in_progress / completed / cancelled） |
| `priority` | string | 否 | 优先级（可选值：low / medium / high） |
| `progress` | integer | 否 | 进度（0-100）。父任务进度由子任务自动计算，对父任务传该字段无效 |
| `parentId` | string | 否 | 新父任务 ID（核心字段，需用户明确指令）。传入空字符串将任务移为根任务，修改 parentId 时后端会自动进行环检测与进度重算 **[约束：属于核心字段，修改需用户明确指令]** |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | 任务 ID |
| `title` | string | 更新后的标题 |
| `status` | string | 更新后的状态 |
| `priority` | string | 更新后的优先级 |
| `progress` | integer | 更新后的进度 |
| `parentId` | string | 更新后的父任务 ID |
| `updatedAt` | string | 更新时间 ISO 字符串 |

### 6. `update_acceptance_criteria`（更新验收标准）

更新任务验收标准。支持两种互斥方式：1) acceptanceCriteria 全量替换（传入则替换全部，未传入的已有记录将被删除）；2) acceptanceCriteriaOps 增量操作数组（按顺序执行 add/update/delete，不影响未涉及记录）。两者不要同时传。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |
| `acceptanceCriteria` | array | 否 | 验收标准列表（全量替换语义，与 acceptanceCriteriaOps 互斥）。每项含 content（必填）、status（可选，默认 pending）、notes（可选） **[约束：与 acceptanceCriteriaOps 互斥，不可同时传]** |
| `acceptanceCriteriaOps` | array | 否 | 验收标准增量操作（按数组顺序依次执行，与 acceptanceCriteria 互斥）。每项含 op（add/update/delete）、criterionId（update/delete 必填）、content（add 必填/update 可选）、status、notes、order **[约束：与 acceptanceCriteria 互斥，不可同时传]** |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `task` | object | 任务更新结果（仅 acceptanceCriteria 全量替换时返回） |
| `acceptanceCriteriaOps` | array | 增量操作结果列表（仅 acceptanceCriteriaOps 时返回，每项含 op/criterionId/result） |

### 7. `update_execution_flow`（更新执行流程）

更新任务执行流程规划（executionOrder 子任务执行顺序 + blockDeep 阻塞深入标记）。executionOrder 数组中的 ID 必须是该任务的直接子任务，后端会校验，非法 ID 调用直接失败。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |
| `executionOrder` | array | 否 | 直接子任务 ID 的有序数组，数组顺序即执行顺序。传 null 或空数组清空，回退到 order 字段排序 **[约束：数组元素必须为当前任务直属子任务 ID，非法 ID 调用直接失败]** |
| `blockDeep` | boolean | 否 | 阻塞深入标记。true 时查找算法不深入该任务的子任务，直接返回该任务本身 |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `taskId` | string | 任务 ID |
| `executionOrder` | array | 更新后的执行顺序 |
| `blockDeep` | boolean | 更新后的阻塞深入标记 |

### 8. `get_next_task`（获取下一任务）

获取下一个待执行的任务（混合策略：深度优先 + 支持阻塞 + 支持回溯）。从根任务逐层向下查找当前应执行的未完成叶子任务。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `parentId` | string | 否 | 根任务 ID。从该任务开始递归查找当前应执行的叶子任务。不传时默认查找所有根任务中的第一个未完成任务作为入口 |
| `includePath` | boolean | 否 | 是否在返回值中包含从根任务到目标任务的路径链路。默认 false |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | 推荐任务 ID（无可用任务时为 null） |
| `title` | string | 任务标题 |
| `parentId` | string | 父任务 ID |
| `priority` | string | 优先级 |
| `dependencies` | array | 依赖任务 ID 列表 |
| `reason` | string | 推荐理由（无可用任务时返回空状态说明） |

### 9. `submit_acceptance`（提交验收）

提交任务验收结果。通过则标记完成，未通过则回退为进行中并记录问题。**强制约束**：(1) 调用前必须先 get_task 获取 acceptanceCriteriaList，逐条核实每条标准是否真实达成，并传入 criteriaCheckResult；(2) 若任意一项 actualStatus 非 passed，必须传 passed=false，后端会拦截"假通过"；(3) 当 passed=false 时，AI 必须在收到返回值后立即链式调用 create_issue 创建独立问题清单（Issue，taskId 绑定当前失败任务 ID），每个未通过的问题创建一个独立 Issue，不得跳过此步骤、不得用 create_task 创建子任务替代。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |
| `passed` | boolean | 是 | 是否通过验收。注意：若传入 criteriaCheckResult 且任意 actualStatus 非 passed，则后端会拒绝 passed=true 的请求 **[约束：与 criteriaCheckResult 联动：后端硬性校验通过条件]** |
| `notes` | string | 否 | 验收说明或问题描述。passed=false 时建议在此字段记录每个未通过问题的简述 |
| `criteriaCheckResult` | array | 否 | 验收标准逐条核查结果（强烈建议传入以触发后端硬性校验）。每项含 criterionId（验收标准ID）、actualStatus（passed/rejected/pending）、evidence（验证依据，客观事实陈述）。若传入且任意 actualStatus 非 passed，后端将拒绝 passed=true 的验收请求，强制触发问题清单流程。 **[约束：一旦传入，后端将进行硬性校验：actualStatus 全部为 passed 才允许 passed=true]** |
| `acceptanceMode` | string | 否 | 验收模式（可选值：ai_self / user_spot / user_manual） **[约束：写入 task.acceptanceMode 字段，记录最近一次验收使用的模式。fatal/serious 级别问题建议使用 user_manual]** |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `taskId` | string | 任务 ID |
| `passed` | boolean | 验收结果 |
| `needCreateIssueList` | boolean | 是否必须立即创建独立问题清单 Issue（passed=false 时为 true，AI 必须立即链式调用 create_issue；passed=true 时为 false） |
| `failedTaskId` | string | 验收失败的任务 ID（仅 passed=false 时返回，直接用作 create_issue 的 taskId 绑定） |
| `nextAction` | string | 下一步强制指令（仅 passed=false 时返回，AI 必须按此指令链式调用 create_issue 创建独立 Issue） |
| `message` | string | 结果消息（passed=true 时为"验收通过"；passed=false 时含链式调用指令，AI 必须按 nextAction 字段执行） |

### 10. `create_issue`（创建问题清单）

创建独立问题清单（Issue），绑定到指定任务用于追踪验收缺陷或修复项。**使用场景**：submit_acceptance(passed=false) 后必须立即链式调用本工具，每个未通过的验收标准创建一个独立 Issue（不要用 create_task 创建子任务替代）。Issue 拥有独立的状态流转（pending→fixing→verified→completed）和验收机制，不污染任务树。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 关联任务 ID（必填，通常为 submit_acceptance 返回值的 failedTaskId） **[约束：Issue 通过 taskId 绑定到任务，不进入任务树]** |
| `title` | string | 是 | 问题简要描述 |
| `description` | string | 否 | 问题完整上下文（包含未通过验收标准的 criterionId、evidence、具体缺陷说明） |
| `severity` | string | 否 | 严重级别（可选值：fatal / serious / normal / suggestion） **[约束：fatal/serious 级别强制人工验收（user_manual）]** |
| `acceptanceCriteria` | array | 是 | 问题验收标准数组（必填，用于判定修复是否成功）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）。与 create_task/update_task 的 acceptanceCriteria 数组类型统一。 **[约束：必须是非空数组，每项含 content 字段]** |
| `acceptanceMode` | string | 否 | 验收模式（可选值：ai_self / user_spot / user_manual） **[约束：fatal/serious 级别问题必须使用 user_manual]** |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | 新建 Issue ID |
| `taskId` | string | 关联任务 ID |
| `title` | string | 问题标题 |
| `severity` | string | 严重级别 |
| `status` | string | 初始状态，固定为 pending |
| `accepted` | boolean | 初始验收标记，固定为 false |
| `acceptanceMode` | string | 验收模式 |
| `acceptanceCriteriaList` | array | 验收标准列表（含 content/status/notes/order） |
| `createdAt` | string | 创建时间 ISO 字符串 |

### 11. `list_issues`（列出问题清单）

查询指定任务下的所有问题清单（Issue），按严重级别排序返回。**使用场景**：(1) 提交父任务验收前，先调用本工具检查子任务是否有未解决问题；(2) 修复 Issue 后查询确认状态；(3) 任务深度同步时扫描缺陷清单。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `taskId` | string | 是 | 任务 ID |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `data` | array | Issue 列表（含 id/title/severity/status/accepted/order） |
| `total` | integer | 问题总数 |

### 12. `get_issue`（获取问题清单详情）

获取指定问题清单（Issue）的详细信息，含完整上下文、验收标准、状态、上下文历史等。**使用场景**：修复 Issue 前查询完整信息、检查 contextHistory 累积的失败上下文。

**风险等级**：低风险（可直接执行）

**是否需要用户确认**：否

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `issueId` | string | 是 | 问题 ID |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | Issue ID |
| `taskId` | string | 关联任务 ID |
| `title` | string | 问题标题 |
| `description` | string | 问题完整上下文 |
| `severity` | string | 严重级别 |
| `status` | string | 状态（pending/fixing/verified/completed） |
| `acceptanceCriteriaList` | array | 验收标准列表（含 content/status/notes/order） |
| `acceptanceMode` | string | 验收模式 |
| `accepted` | boolean | 是否已通过验收 |
| `contextHistory` | string | 上下文历史 JSON（修复失败时累积） |
| `fixedAt` | string | 修复完成时间（未修复为 null） |
| `createdAt` | string | 创建时间 |
| `updatedAt` | string | 更新时间 |

### 13. `verify_issue`（验收问题清单）

提交问题清单（Issue）的修复验收结果。**强制约束**：(1) fatal/serious 级别问题必须使用 mode=user_manual（人工验收），ai_self 模式会被后端拒绝；(2) passed=false 时建议通过 contextAppend 补充失败上下文，便于下次修复；(3) passed=true 时 Issue 状态进入 verified，accepted 标记为 true。**使用场景**：AI 修复 Issue 后自验、用户抽查确认、核心问题人工验收。

**风险等级**：中风险（需先提议确认）

**是否需要用户确认**：是（必须先询问再调用）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `issueId` | string | 是 | 问题 ID |
| `passed` | boolean | 是 | 是否通过验收 |
| `notes` | string | 否 | 验收说明 |
| `mode` | string | 否 | 验收模式（可选值：ai_self / user_spot / user_manual） **[约束：fatal/serious 级别问题强制使用 user_manual]** |
| `contextAppend` | string | 否 | 修复失败时补充的上下文信息（passed=false 时使用，会追加到 contextHistory） |

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
| `id` | string | Issue ID |
| `taskId` | string | 关联任务 ID |
| `title` | string | 问题标题 |
| `status` | string | 验收后状态（passed=true → verified；passed=false → fixing） |
| `accepted` | boolean | 是否通过验收（passed=true 时为 true） |
| `acceptanceMode` | string | 验收模式 |
| `fixedAt` | string | 修复完成时间（passed=true 时返回） |
| `updatedAt` | string | 更新时间 |

## 十六、JSON-RPC 调用示例

所有调用遵循 JSON-RPC 2.0 协议，通过 `tools/call` 方法调用工具。**AI 应答时必须将返回值转换为自然语言，禁止直接返回原始 JSON。**

### 列出所有根任务

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "list_tasks",
    "arguments": {}
  }
}
```

**AI 应答转换示例**（禁止直接返回原始 JSON）：

> 已为你查询到 3 个根任务：
> 1. 「完成需求文档」（进行中，50%）
> 2. 「开发登录功能」（待开始，0%）
> 3. 「修复支付 Bug」（已完成，100%）

### 创建新任务

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "create_task",
    "arguments": {
      "title": "完成需求文档",
      "priority": "high",
      "description": "编写产品需求文档并评审"
    }
  }
}
```

**AI 应答转换示例**：

> 已创建任务「完成需求文档」（优先级：高），任务 ID：abc123。

### 获取下一个待执行任务

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_next_task",
    "arguments": {}
  }
}
```

**AI 应答转换示例**：

> 推荐下一个待办：「完成需求文档」（优先级：高），无依赖阻塞，可立即开始。

也可使用 `includePath` 参数获取从根任务到目标任务的路径链路：

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_next_task",
    "arguments": {
      "parentId": "根任务ID",
      "includePath": true
    }
  }
}
```

### 获取完整任务树层级结构（含所有后代节点）

**场景**：任务合并预览、深度同步扫描、任务树全景展示。与 `get_task` 区别：`get_task` 仅返回一层直接子任务且含完整字段；`get_task_tree` 返回完整层级树但每节点仅精简字段（id/title/status/childrenCount/children）。

**JSON-RPC 请求（不限制深度，递归到所有叶子节点）：**

```json
{
  "jsonrpc": "2.0",
  "id": 13,
  "method": "tools/call",
  "params": {
    "name": "get_task_tree",
    "arguments": {
      "taskId": "根任务ID"
    }
  }
}
```

**JSON-RPC 请求（限制最大深度为 2 层，控制响应体积）：**

```json
{
  "jsonrpc": "2.0",
  "id": 14,
  "method": "tools/call",
  "params": {
    "name": "get_task_tree",
    "arguments": {
      "taskId": "根任务ID",
      "maxDepth": 2
    }
  }
}
```

**返回值示例（嵌套 children 结构体现层级关系，每节点仅精简字段）**：

```json
{
  "root": {
    "id": "task-001",
    "title": "开发首页模块",
    "status": "in_progress",
    "childrenCount": 3,
    "children": [
      {
        "id": "task-001-1",
        "title": "首页布局",
        "status": "completed",
        "childrenCount": 0,
        "children": []
      },
      {
        "id": "task-001-2",
        "title": "接口联调",
        "status": "in_progress",
        "childrenCount": 2,
        "children": [
          { "id": "task-001-2-1", "title": "用户接口联调", "status": "completed", "childrenCount": 0, "children": [] },
          { "id": "task-001-2-2", "title": "商品接口联调", "status": "pending", "childrenCount": 0, "children": [] }
        ]
      },
      {
        "id": "task-001-3",
        "title": "样式适配",
        "status": "pending",
        "childrenCount": 0,
        "children": []
      }
    ]
  },
  "totalNodes": 6,
  "maxDepthApplied": null
}
```

**AI 应答转换示例**：

> 📊 任务树全景（共 6 个节点）：
> - 「开发首页模块」（进行中）
>   - 「首页布局」（已完成）
>   - 「接口联调」（进行中）
>     - 「用户接口联调」（已完成）
>     - 「商品接口联调」（待开始）
>   - 「样式适配」（待开始）

**maxDepth 截断场景**（传 `maxDepth=1` 时，被截断的节点会带 `hasDeeper: true` 标记）：

```json
{
  "root": {
    "id": "task-001",
    "title": "开发首页模块",
    "status": "in_progress",
    "childrenCount": 3,
    "children": [
      { "id": "task-001-1", "title": "首页布局", "status": "completed", "childrenCount": 0, "hasDeeper": false },
      { "id": "task-001-2", "title": "接口联调", "status": "in_progress", "childrenCount": 2, "hasDeeper": true },
      { "id": "task-001-3", "title": "样式适配", "status": "pending", "childrenCount": 0, "hasDeeper": false }
    ]
  },
  "totalNodes": 4,
  "maxDepthApplied": 1
}
```

> ⚠️ 「接口联调」下还有 2 个未展开的子任务（hasDeeper=true），如需查看完整层级请重新调用并增大 maxDepth。

### 更新任务状态

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "update_task",
    "arguments": {
      "taskId": "任务ID",
      "status": "in_progress",
      "progress": 50
    }
  }
}
```

**AI 应答转换示例**：

> 已将任务「完成需求文档」状态更新为「进行中」，进度 50%。

### 更新任务执行流程（拆解阶段批量写入 executionOrder + blockDeep）

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "tools/call",
  "params": {
    "name": "update_execution_flow",
    "arguments": {
      "taskId": "父任务ID",
      "executionOrder": ["子任务ID1", "子任务ID2", "子任务ID3"]
    }
  }
}
```

**说明**：`executionOrder` 定义子任务的串行执行顺序。每个子任务的 `blockDeep` 属性需在创建子任务时单独设置（`create_task` 时传入），或在拆解确认后通过 `update_execution_flow` 逐个更新子任务的 `blockDeep` 值。

**AI 应答转换示例**：

> 已更新任务执行顺序：子任务1 → 子任务2 → 子任务3。
> 阻塞标记：子任务1（blockDeep=false）、子任务2（blockDeep=true）、子任务3（blockDeep=false）。

### 修改子任务的 parentId（移动任务归属，需用户确认）

修改任务的 `parentId` 属于**核心字段变更**，AI 代理必须征得用户明确确认后才能执行。传入空字符串可将任务移为根任务。

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "method": "tools/call",
  "params": {
    "name": "update_task",
    "arguments": {
      "taskId": "子任务ID",
      "parentId": "新父任务ID"
    }
  }
}
```

**说明**：修改 `parentId` 时后端会自动进行环检测（禁止将任务移动到自身或其子任务下）和进度重算，同时自动重算原父任务和新父任务的进度。

**AI 应答转换示例**：

> 已将任务「XX」移动到「新父任务」下。

将任务移为根任务：

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "method": "tools/call",
  "params": {
    "name": "update_task",
    "arguments": {
      "taskId": "子任务ID",
      "parentId": ""
    }
  }
}
```

### 验收标准增量操作（新增/更新/删除）

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "method": "tools/call",
  "params": {
    "name": "update_acceptance_criteria",
    "arguments": {
      "taskId": "任务ID",
      "acceptanceCriteriaOps": [
        { "op": "add", "content": "功能实现并通过单元测试" },
        { "op": "update", "criterionId": "验收标准ID", "status": "passed", "notes": "已验证通过" },
        { "op": "delete", "criterionId": "待删除的验收标准ID" }
      ]
    }
  }
}
```

**AI 应答转换示例**：

> 已更新验收标准：
> - 新增：「功能实现并通过单元测试」
> - 更新：验收标准「XXX」已标记为通过
> - 删除：验收标准「YYY」已移除

### 更新验收标准状态（仅对已达成的标准）

AI 代理对**已确认达成**的标准，通过 `update_acceptance_criteria` 的 `acceptanceCriteriaOps` 将其状态更新为 `passed`（未达成的标准保持原状态，不得伪造）：

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "method": "tools/call",
  "params": {
    "name": "update_acceptance_criteria",
    "arguments": {
      "taskId": "任务ID",
      "acceptanceCriteriaOps": [
        { "op": "update", "criterionId": "c1", "status": "passed" },
        { "op": "update", "criterionId": "c2", "status": "passed" }
      ]
    }
  }
}
```

**AI 应答转换示例**：

> 已将 c1、c2 两条验收标准标记为已通过。c3 未达标，保持原状态。

### 验收前检查验收标准（必须步骤）

AI 代理在调用 `submit_acceptance` 之前，**必须**通过 `get_task` 获取验收标准列表，逐条核实每条标准是否真实达成：

**JSON-RPC 请求（获取任务详情含验收标准）：**

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "get_task",
    "arguments": {
      "taskId": "任务ID"
    }
  }
}
```

**AI 应答转换示例**：

> 任务「登录功能」的验收标准如下：
> 1. ✅ 用户输入正确的账号密码后可成功登录（criterionId=c1，已通过）
> 2. ✅ Token 过期后自动刷新（criterionId=c2，已通过）
> 3. ❌ 密码加密存储（criterionId=c3，未通过：当前使用 MD5，未达到验收标准要求的 bcrypt）
>
> 验收标准第 3 条未通过，必须走 `submit_acceptance(passed=false)` 流程并创建独立问题清单（Issue）。

### 提交验收（通过分支，含 criteriaCheckResult 硬性校验）

**JSON-RPC 请求：**

```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "method": "tools/call",
  "params": {
    "name": "submit_acceptance",
    "arguments": {
      "taskId": "任务ID",
      "passed": true,
      "criteriaCheckResult": [
        { "criterionId": "c1", "actualStatus": "passed", "evidence": "已通过单元测试 login.spec.ts" },
        { "criterionId": "c2", "actualStatus": "passed", "evidence": "已实现 token refresh 接口，集成测试通过" },
        { "criterionId": "c3", "actualStatus": "passed", "evidence": "已改用 bcrypt，hash 测试通过" }
      ]
    }
  }
}
```

**返回值示例**：

```json
{
  "taskId": "任务ID",
  "passed": true,
  "needCreateIssueList": false,
  "message": "验收通过，任务已标记完成"
}
```

**AI 应答转换示例**：

> ✅ 任务「登录功能」验收通过，已标记完成。

### 提交验收（打回分支，链式调用 create_issue 创建独立问题清单（Issue），MUST DO）

**JSON-RPC 请求（先提交验收，传入 criteriaCheckResult 触发后端硬性校验）：**

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "tools/call",
  "params": {
    "name": "submit_acceptance",
    "arguments": {
      "taskId": "task-login-001",
      "passed": false,
      "notes": "密码加密存储未达标：当前使用 MD5，未达到验收标准要求的 bcrypt",
      "criteriaCheckResult": [
        { "criterionId": "c1", "actualStatus": "passed", "evidence": "已通过单元测试" },
        { "criterionId": "c2", "actualStatus": "passed", "evidence": "已实现 token refresh" },
        { "criterionId": "c3", "actualStatus": "rejected", "evidence": "代码中使用 MD5 哈希，未使用 bcrypt" }
      ]
    }
  }
}
```

**返回值示例（含 needCreateIssueList、failedTaskId、nextAction 字段）**：

```json
{
  "taskId": "task-login-001",
  "passed": false,
  "needCreateIssueList": true,
  "failedTaskId": "task-login-001",
  "nextAction": "必须立即调用 create_issue 创建独立问题清单（Issue）：taskId=\"task-login-001\"（绑定至当前验收失败的任务）、title=\"修复【任务名】验收缺陷-<问题项简述>\"、severity 根据严重程度设置（fatal/serious/normal/suggestion）。每个未通过的问题创建一个独立的 Issue，不得跳过、不得询问用户是否创建。完成后向用户汇报已创建的问题清单 ID 列表。",
  "message": "验收未通过，任务状态已回退。**必须立即调用 create_issue 创建独立问题清单（Issue）**（needCreateIssueList=true，详见 nextAction 字段），用于追踪每个未通过的问题。"
}
```

**AI 必须立即按 `nextAction` 指令链式调用 `create_issue`**（针对 c3 未达标项）：

```json
{
  "jsonrpc": "2.0",
  "id": 11,
  "method": "tools/call",
  "params": {
    "name": "create_issue",
    "arguments": {
      "title": "修复【登录功能】验收缺陷-密码加密改用 bcrypt",
      "taskId": "task-login-001",
      "severity": "serious",
      "acceptanceCriteria": [
        { "content": "密码加密存储改用 bcrypt 算法（关联任务验收标准 c3）" }
      ],
      "acceptanceMode": "user_manual",
      "description": "验收未通过：密码加密存储（criterionId=c3）未达标\n验证依据：代码中使用 MD5 哈希，未使用 bcrypt\n验收说明：密码加密存储未达标：当前使用 MD5，未达到验收标准要求的 bcrypt"
    }
  }
}
```

**AI 应答转换示例**：

> ⚠️ 任务「登录功能」验收未通过，状态已回退为进行中。
> 未达标项：密码加密存储（criterionId=c3）—— 代码中使用 MD5 哈希，未使用 bcrypt。
> 已创建 1 个独立问题清单（Issue）用于追踪：1. 「修复【登录功能】验收缺陷-密码加密改用 bcrypt」（taskId=task-login-001，severity=serious）
>
> 若该任务为子任务，需读取其 `blockDeep` 标记决定是否终止父任务执行流（详见第六章任务执行流程）。

### 后端拦截假通过（错误恢复示例）

若 AI 误传 `passed=true` 但 `criteriaCheckResult` 中存在非 `passed` 项，后端会拦截并返回错误：

**AI 错误请求**：

```json
{
  "jsonrpc": "2.0",
  "id": 12,
  "method": "tools/call",
  "params": {
    "name": "submit_acceptance",
    "arguments": {
      "taskId": "task-login-001",
      "passed": true,
      "criteriaCheckResult": [
        { "criterionId": "c1", "actualStatus": "passed", "evidence": "..." },
        { "criterionId": "c3", "actualStatus": "rejected", "evidence": "代码中使用 MD5" }
      ]
    }
  }
}
```

**后端返回错误（HTTP 400 BadRequestException）**：

```
API 400: 存在 1 条未通过的验收标准：c3(rejected)。不得强制通过验收（passed=true），请改为 passed=false 并通过 create_issue 创建独立问题清单（Issue）追踪每个问题。
```

**AI 错误恢复**：收到错误后，AI 必须立即改为 `passed=false` 重新调用 `submit_acceptance`，并按返回值 `nextAction` 创建独立问题清单（Issue）。不得向用户报告"验收通过"。

## 十七、安全管控机制

### 1. AI 白名单守卫

- **状态**：已启用
- **低风险接口允许调用**：查询任务、更新进度、新增子任务、验收标准接口
- **高危接口屏蔽**：修改核心配置、删除主任务、修改任务关键属性

### 2. 高危操作黑名单

以下工具参数组合属于高危操作，被白名单拦截（启用白名单时）：

| 工具 | 高危参数组合 | 拦截原因 |
|---|---|---|
| `update_task` | 修改 `title` 且无明确用户指令 | 核心字段修改需明确指令 |
| `update_task` | 修改 `parentId` 且无明确用户指令 | 任务归属变更需明确指令 |
| `update_task` | 修改 `projectId` 且无明确用户指令 | 项目归属变更需明确指令 |
| `update_acceptance_criteria` | 同时传 `acceptanceCriteria` 和 `acceptanceCriteriaOps` | 互斥参数，禁止同时传 |
| `update_execution_flow` | `executionOrder` 包含非直属子任务 ID | 非法 ID 调用直接失败 |
| `update_execution_flow` | 拆解完成后修改 `blockDeep` 且无明确用户指令 | 阻塞标记变更需明确指令 |
| `create_issue` | 创建独立问题清单（Issue）时 `taskId` 未绑定至失败任务 ID | 问题清单必须精确绑定至失败任务 |
| `verify_issue` | 对 fatal/serious 级别 Issue 使用 `mode=ai_self`（AI 自验） | 后端拒绝，强制使用 `mode=user_manual`（人工验收） |
| `submit_acceptance` | 传入 `criteriaCheckResult` 且任意 `actualStatus` 非 `passed` 但 `passed=true` | 后端硬性校验拒绝，强制改为 `passed=false` 并创建问题清单 |
| 任何工具 | 删除操作（工具列表中无删除接口） | AI 不得通过任何方式间接删除任务 |

> **子任务验收校验说明**：调用 `submit_acceptance(passed=true)` 时，后端**不校验**子任务是否全部完成。AI 代理应在调用前通过 `get_task` 检查 `children` 字段自行确认。详见第七章验收流程。

### 3. 限流策略

- **限流阈值**：100 次/分钟
- **超限处理**：超过阈值时返回 429 错误，AI 应停止调用并告知用户「调用频率超限，请稍后再试」
- **防止异常循环**：AI 单次任务流程中调用同一工具不超过 10 次，超过时自动中止

### 4. 操作日志

- **状态**：已启用
- **日志输出字段**：
  - 操作时间（ISO 字符串）
  - 操作人（客户端标识）
  - 工具名（如 `create_task`）
  - 入参（完整 JSON）
  - 变更内容（变更前后的字段对比）
  - 调用耗时（毫秒）
  - 调用结果（成功/失败）
- **日志保留**：最近 1000 条，超出自动滚动删除

## 十八、调用最佳实践

### 1. 参数缺失规则（先触发澄清再提问）

- 必填参数缺失时，先尝试从对话上下文/历史记录触发澄清（自动提取/推断）→ 若无法澄清再简洁提问，**一次最多询问 1 个必填参数**
- 不一次性问所有可选参数，可选参数使用默认值
- 批量操作先自动提取共有参数，再一次性展示供用户确认补充

### 2. 结果反馈规则

- 结果用自然语言转述，**禁止返回原始 JSON / 报错**
- 批量操作逐个调用，完成后统一反馈
- 调用失败时简单告知，不输出技术栈信息

### 3. 话术模板规范（先触发澄清再提问）

- **主动提议**：先尝试基于上下文推断，若可确定则直接执行并告知：「已执行 XX」→ 若不明确再提问：「建议执行 XX，是否确认？」
- **参数询问**：先尝试从对话中提取缺失参数，若无从提取再提问：「请提供 XX」
- **同步简报**：「📊 同步完成：已完成 X 个，进行中 Y 个，待开始 Z 个，发现 N 个问题」
- **验收提示**：「✅ 任务「XX」验收通过」/「⚠️ 任务「XX」验收未通过：[原因]」
- **执行简报**：「✅ 任务「XX」已完成」/「⚠️ 任务「XX」存在未修复缺陷：[清单]」
- **拆解阻塞确认**：「子任务【XX】验收失败是否阻塞整个父任务流程？阻塞则后续步骤不再执行。」
- **子任务验收失败（阻塞）**：「⚠️ 子任务【XX】验收未通过，已创建问题清单QAxx绑定至该任务；该任务标记阻塞，已终止全部剩余流程，请修复缺陷后重新启动父任务。」
- **子任务验收失败（不阻塞）**：「⚠️ 子任务【XX】验收未通过，已创建问题清单QAxx绑定至当前任务，无阻塞标记，将继续执行后续子任务。」
- **子任务全部完成但存在缺陷汇总**：「📋 父任务【XX】所有子任务执行完毕，其中N项存在未修复缺陷：[缺陷清单]，暂不自动验收父任务，请完成缺陷修复后手动发起验收。」
- **全部子任务通过、自动验收父任务**：「✅ 所有子任务全部验收通过，无遗留缺陷，已自动完成父任务【XX】整体验收，下游依赖任务已解锁。」

### 4. 错误处理规则

- 工具调用失败时，简单告知用户失败原因，不输出技术栈信息
- 重试不超过 2 次，超过后先尝试判断错误类型并给出修复建议 → 若可修复则自动修复后重试 → 若无法判断则询问用户「操作连续失败 2 次，错误原因：XX，是否继续重试或停止？」
- 遇到限流（429）时，停止调用并告知用户「调用频率超限，请稍后再试」

### 5. 批量操作回滚策略

**批量创建子任务（事务模式）**：
- 任意子任务创建失败 → 回滚所有已创建的子任务（按返回的 taskId 列表逐个 `update_task(status='cancelled', notes='批量创建回滚')`）
- 输出回滚简报：「❌ 批量创建失败，已回滚 N 个子任务，错误原因：XX，请检查参数后重试」
- 不得保留部分创建结果，避免任务树状态不一致

**批量更新任务（增量执行模式）**：
- 失败任务记录日志并提示用户，已成功任务保留更新结果，避免全量回滚
- 输出增量结果简报：「⚠️ 批量更新完成：成功 N 个，失败 M 个，失败列表：[任务ID+错误原因]，已成功任务保留更新结果」
- 失败任务可由用户决定是否单独重试

**批量验收（逐个执行，不回滚）**：
- 子任务逐个验收，失败项立即创建 Issue 并按 `blockDeep` 判断是否继续
- 不影响其他已验收通过的子任务状态

**约束**：
- 批量操作前先 `list_tasks` / `get_task` 确认目标任务状态，避免重复操作
- 批量操作不得绕过核心字段修改规则（如批量修改 `title` 仍需用户明确指令）
- 批量操作完成后必须生成汇总简报（成功数 / 失败数 / 失败原因）

## 十九、附录

### 1. 术语对照表

> **术语统一约定**：全文优先使用「问题清单（Issue）」，首次出现时标注中英文对应关系，避免「问题清单」与「Issue」混用。

| 术语 | 定义 |
|---|---|
| 根任务 | 无父任务的顶层任务（`parentId` 为空） |
| 父任务 | 含子任务的任务 |
| 直接子任务 | 某任务的下一级子任务（`parentId` 指向该任务） |
| 叶子任务 | 无子任务的任务（`children` 为空） |
| 孙任务 | 子任务的子任务（任务树第三级） |
| 主任务 | 项目中的根任务，代码修改同步机制的入口 |
| 问题清单（Issue） | 验收失败或代码扫描发现问题时，自动创建的独立 Issue，**taskId 绑定至当前失败任务 ID**。全文统一使用「问题清单（Issue）」表述，避免与「Issue」混用 |
| 执行顺序（executionOrder） | 子任务的串行执行顺序数组，拆解阶段强制生成 |
| 阻塞标记（blockDeep） | 子任务属性，标记该子任务验收失败时是否终止父任务执行流 |
| 即时自验收 | 每执行完一个子任务立刻独立验收，不批量延后验收 |
| 轻量同步 | 任务完成验收后自动触发的同步，仅含状态+进度+验收联动 |
| 中等同步 | 用户触发的同步，含任务状态+进度+验收结果+问题清单（Issue） |
| 深度同步 | 用户显式要求的同步，含代码扫描+任务对比+进度修正+问题清单（Issue） |
| 主动触发 | AI 根据用户话术自动判断并执行，无需用户明确指令 |
| 被动触发 | 用户明确指令时直接匹配工具执行 |
| 后台静默联动 | 任务状态变更后自动触发的联动逻辑（如父子进度联动） |
| 任务树层级 | 无层级上限，支持任意深度嵌套拆解 |

### 2. 任务状态枚举对照表

| 状态值 | 中文名 | 说明 |
|---|---|---|
| `pending` | 待开始 | 任务未开始执行 |
| `in_progress` | 进行中 | 任务正在执行 |
| `suspended` | 已暂停 | 任务被用户暂停，下游依赖任务标记为 `blocked`，可恢复 |
| `completed` | 已完成 | 任务已完成（含验收通过和直接标记完成） |
| `cancelled` | 已取消 | 任务已取消，不再执行，关联问题清单（Issue）同步关闭 |
| `blocked` | 已阻塞 | 任务因上游暂停/未完成依赖而阻塞（仅描述标记，非独立状态值） |

### 3. 优先级枚举对照表

| 优先级值 | 中文名 | 说明 |
|---|---|---|
| `low` | 低 | 低优先级，不主动推送 |
| `medium` | 中 | 默认优先级 |
| `high` | 高 | 高优先级，紧急/阻塞任务 |

### 4. 验收标准状态枚举对照表

| 状态值 | 中文名 | 说明 |
|---|---|---|
| `pending` | 待验证 | 验收标准未验证 |
| `passed` | 已通过 | 验收标准已通过 |
| `rejected` | 未通过 | 验收标准未通过 |

### 5. 问题清单（Issue）状态枚举对照表

| 状态值 | 中文名 | 说明 |
|---|---|---|
| `pending` | 待修复 | Issue 已创建，待用户修复 |
| `fixing` | 修复中 | 用户已开始修复 Issue |
| `verified` | 验收通过 | Issue 修复完成且验收通过（fatal/serious 需人工验收） |
| `completed` | 已关闭 | 原任务验收通过后由 AI 显式关闭，或任务取消时批量关闭 |

### 6. 核心字段清单

以下字段属于核心字段，修改必须用户明确指令：

| 字段 | 所属工具 | 说明 |
|---|---|---|
| `title` | `create_task` / `update_task` | 任务标题 |
| `parentId` | `create_task` / `update_task` | 父任务归属 |
| `projectId` | `create_task` / `update_task` | 项目归属 |
| `acceptanceCriteria` | `create_task` / `create_issue` / `update_acceptance_criteria` | 验收标准（全量替换，数组结构） |
| `acceptanceCriteriaOps` | `update_acceptance_criteria` | 验收标准增量操作 |
| `executionOrder` | `update_execution_flow` | 执行顺序 |
| `blockDeep` | `create_task` / `update_execution_flow` | 阻塞标记（子任务验收失败时是否终止父任务执行流） |

> **特殊说明**：任务内容修改后同步更新验收标准（见第十章）属于常规操作，**不属于**核心字段修改，AI 代理可按规则自动执行，无需用户逐条确认。但**不相关**的任意增删改仍需用户明确指令。
>
> **blockDeep 说明**：拆解阶段先自动推断，若无法推断再向用户确认后写入，属于拆解流程的常规操作，**不属于**核心字段修改。但拆解完成后修改 `blockDeep` 值需用户明确指令。

### 7. MCP 协议能力说明

**支持的协议方法**：
- `initialize`：初始化连接
- `tools/list`：列出可用工具
- `tools/call`：调用工具
- `ping`：心跳检测
- `shutdown`：关闭连接

**不支持的协议能力**：
- `resources/*`：不支持资源相关方法
- `prompts/*`：不支持提示模板相关方法
- `logging/*`：不支持日志相关方法（日志通过 FlowTask 应用内查看）

**扩展能力**：
- 支持 `stdio` / `http` / `sse` 三种传输方式
- 支持 AI 白名单守卫，限制高危操作
- 支持限流策略，防止异常循环调用
- 支持操作日志记录，可追溯所有 AI 操作

---
*由 FlowTask MCP 服务管理自动生成*