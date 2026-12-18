# FlowTask 执行流程设计文档

> 本文档描述 FlowTask 项目任务执行流程规划功能的设计，包括 `executionOrder`（执行顺序数组）与 `blockDeep`（阻塞深入标记）字段的边界说明，以及三种典型场景的查找过程示例。可作为设计文档附录直接使用。

---

## 第一部分：字段边界说明

### 1.1 字段定义总览

| 字段 | 所属实体 | 类型 | 默认值 | 作用范围 | 职责说明 |
| --- | --- | --- | --- | --- | --- |
| `executionOrder` | `Task` | `string \| null`（JSON 序列化的 UUID 数组） | `null` | 父任务 → 直接下级任务 | 父任务对直接下级任务执行顺序的**显式声明** |
| `order` | `Task` | `integer` | `0` | 单个任务自身 | 任务排序的**兜底字段**，无 executionOrder 时使用 |
| `dependencies` | `TaskDependency`（独立实体） | `taskId` + `dependsOnTaskId` 关系对 | — | 任务间任意两层 | 任务间**依赖关系**声明（某任务依赖另一任务完成） |
| `blockDeep` | `Task` | `boolean` | `false` | 标记在子任务自身 | **阻塞深入标记**，true 时查找算法不深入该任务子任务，直接返回该任务本身 |

### 1.2 各字段职责详解

#### executionOrder 字段职责

- **定位**：父任务对**直接下级任务**执行顺序的显式声明。
- **存储格式**：JSON 序列化的 UUID 数组，存储在父任务的 `executionOrder` 字段中。例如：`'["uuid-a","uuid-b","uuid-c"]'`。
- **生效条件**：非空且能正确解析为数组时生效。
- **边界约束**：
  - 数组中的 ID **必须**是该任务的直接子任务 ID，否则 `updateExecutionFlow` 接口会抛出校验错误。
  - 传 `null` 或空数组 `[]` 表示清空配置，查找算法回退到 `order` 字段排序。
  - 数组中遗漏的子任务会按 `order` 排序追加到末尾（见 `resolveExecutionOrder` 实现）。
  - 数组中无效的 ID（已删除的子任务）会被静默跳过。
- **不负责**：不负责跨层级排序，仅控制直接下级；不负责依赖关系判定。

#### order 字段职责

- **定位**：任务排序的**兜底字段**。
- **生效条件**：当父任务的 `executionOrder` 为空、解析失败或未覆盖全部子任务时，使用 `order` 字段排序。
- **排序规则**：`order ASC, createdAt ASC`（先按 order 升序，order 相同按创建时间升序）。
- **边界约束**：仅作为同层级兄弟任务间的排序依据，不表达任何依赖或阻塞语义。
- **不负责**：不负责显式执行顺序声明（由 executionOrder 负责）；不负责依赖关系（由 dependencies 负责）。

#### dependencies 字段职责

- **定位**：任务间**依赖关系**声明，通过独立的 `TaskDependency` 实体表达。
- **存储格式**：`task_dependencies` 表中每条记录包含 `taskId`（依赖方）与 `dependsOnTaskId`（被依赖方）。
- **语义**：`taskId` 表示"我依赖谁"，`dependsOnTaskId` 表示"我被谁依赖"。声明 `A dependsOn B` 意味着 B 完成后 A 才可执行。
- **边界约束**：表达的是任务间的逻辑前置关系，可跨层级、跨分支。
- **不负责**：不负责同层级兄弟任务间的执行顺序排序（由 executionOrder / order 负责）；不负责阻塞深入控制（由 blockDeep 负责）。

> **注意**：当前 `findNextTask` 查找算法的实现中，**未直接消费 `dependencies` 字段**进行查找路径决策。dependencies 主要用于任务展示、前置条件校验等场景。三者优先级规则仍以下文为准，作为设计规范指导未来扩展。

### 1.3 三者优先级规则

当 `executionOrder`、`dependencies`、`order` 三者对任务执行顺序存在不同指示时，遵循以下优先级：

```
executionOrder  >  dependencies  >  order
   (显式声明)        (依赖关系)       (兜底排序)
```

#### 优先级判定流程

```
┌─────────────────────────────────────────────────────────┐
│ 父任务需要确定直接下级任务的执行顺序                          │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
              ┌───────────────────────┐
              │ 父任务 executionOrder  │
              │ 是否非空且可解析？      │
              └───────────────────────┘
                    │           │
                   是           否
                    │           │
                    ▼           ▼
        ┌──────────────────┐   ┌───────────────────────┐
        │ 按 executionOrder │   │ 回退到 order 字段排序  │
        │ 数组顺序遍历子任务 │   │ order ASC, createdAt  │
        │ (遗漏的追加末尾)   │   │ ASC                   │
        └──────────────────┘   └───────────────────────┘
                    │
                    ▼
        ┌──────────────────────────┐
        │ 遍历过程中结合 dependencies │
        │ 校验前置依赖是否满足        │
        │ (依赖未完成则跳过该任务)    │
        └──────────────────────────┘
```

#### 冲突处理规则

| 冲突场景 | 处理规则 | 示例 |
| --- | --- | --- |
| executionOrder 与 order 冲突 | **executionOrder 优先**。order 仅在 executionOrder 未覆盖的子任务中生效（追加末尾时按 order 排序） | 父任务 executionOrder=`[B, A]`，但 A.order=1, B.order=2 → 实际执行顺序为 B 先于 A |
| executionOrder 与 dependencies 冲突 | **executionOrder 决定遍历顺序，dependencies 决定可执行性**。若 executionOrder 指定的顺序中某任务依赖未满足，该任务被跳过，继续执行顺序中的下一个 | executionOrder=`[A, B]`，但 B dependsOn A 且 A 未完成 → 先执行 A，B 因依赖未满足被跳过 |
| dependencies 与 order 冲突 | **dependencies 优先**。order 仅决定默认遍历顺序，dependencies 决定任务是否可执行 | A.order=1, B.order=2，但 A dependsOn B → B 先完成后再执行 A |
| 三者同时存在 | executionOrder 决定遍历顺序 → dependencies 过滤不可执行任务 → order 在剩余任务中兜底排序 | 综合上述规则 |

---

## 第二部分：三种典型场景示例

> 以下场景均基于 `findNextInTask` 算法的 5 个分支实现：
> - **分支 1**：叶子节点（无下级任务）→ pending/in_progress 时返回自身
> - **分支 2**：阻塞返回（blockDeep=true 且未完成）→ 返回该任务本身
> - **分支 3**：按 executionOrder 顺序遍历子任务
> - **分支 4**：递归向下深入子任务
> - **分支 5**：全部子任务已完成 → 返回 null，回溯上一层

---

### 场景一：纯深度优先场景

#### 任务树结构图

```
Root (R)                          [pending]  executionOrder=[A, B]
├── A   (order=1)                 [pending]  executionOrder=[A1, A2]
│   ├── A1  (order=1)             [pending]  blockDeep=false
│   └── A2  (order=2)             [pending]  blockDeep=false
└── B   (order=2)                 [pending]  executionOrder=[B1]
    └── B1  (order=1)             [pending]  blockDeep=false
```

#### 各任务 executionOrder 配置

| 任务 | executionOrder | 说明 |
| --- | --- | --- |
| R (Root) | `[A, B]` | 显式声明先执行 A 分支，再执行 B 分支 |
| A | `[A1, A2]` | 显式声明先执行 A1，再执行 A2 |
| B | `[B1]` | 仅一个子任务 |
| A1 / A2 / B1 | `null` | 叶子任务无需配置 |

#### 各任务 blockDeep 标记

| 任务 | blockDeep | 说明 |
| --- | --- | --- |
| 全部任务 | `false` | 无阻塞标记，算法正常深度优先遍历 |

#### 查找过程逐步说明

调用 `findNextTask(rootTaskId=R)`，入口从 R 开始，depth=0：

**步骤 1：处理 R（depth=0）**
- 查询 R 的子任务：`[A, B]`
- children.length=2，非叶子节点 → 不触发分支 1
- R.blockDeep=false → 不触发分支 2
- 解析 R.executionOrder=`[A, B]` → orderedChildren=`[A, B]`
- 进入分支 3，遍历 orderedChildren

**步骤 2：遍历到 A（orderedChildren[0]）**
- A.status=pending，非 completed/cancelled → 不跳过
- 进入分支 4，递归调用 `findNextInTask(A, path=[R, A], depth=1)`

**步骤 3：处理 A（depth=1）**
- 查询 A 的子任务：`[A1, A2]`
- children.length=2，非叶子节点 → 不触发分支 1
- A.blockDeep=false → 不触发分支 2
- 解析 A.executionOrder=`[A1, A2]` → orderedChildren=`[A1, A2]`
- 进入分支 3，遍历 orderedChildren

**步骤 4：遍历到 A1（orderedChildren[0]）**
- A1.status=pending，非 completed/cancelled → 不跳过
- 进入分支 4，递归调用 `findNextInTask(A1, path=[R, A, A1], depth=2)`

**步骤 5：处理 A1（depth=2）**
- 查询 A1 的子任务：`[]`（无子任务）
- children.length=0 → **触发分支 1（叶子节点判定）**
- A1.status=pending → **返回 `{ task: A1, path: [R, A, A1] }`**

**步骤 6：结果逐层返回**
- 步骤 4 收到 A1 的返回，result.task 非空 → 直接返回 A1
- 步骤 2 收到 A1 的返回，result.task 非空 → 直接返回 A1
- 步骤 1 收到 A1 的返回，result.task 非空 → 直接返回 A1

#### 最终返回结果

```json
{
  "message": "找到待执行任务",
  "task": {
    "id": "A1",
    "title": "A1",
    "status": "pending",
    "parentId": "A",
    "order": 1,
    "blockDeep": false
  },
  "path": [
    { "id": "R",  "title": "Root", "status": "pending" },
    { "id": "A",  "title": "A",    "status": "pending" },
    { "id": "A1", "title": "A1",   "status": "pending" }
  ]
}
```

**结论**：纯深度优先场景下，算法沿 executionOrder 声明的顺序，从根节点逐层深入，直到找到第一个 pending 的叶子任务 A1 并返回。B 分支不会被访问。

---

### 场景二：中途阻塞场景

#### 任务树结构图

```
Root (R)                          [pending]  executionOrder=[A, B]
├── A   (order=1)                 [pending]  executionOrder=[A1, A2]
│   ├── A1  (order=1)             [pending]  blockDeep=true   ← 阻塞标记
│   │   └── A1a (order=1)         [pending]  blockDeep=false
│   └── A2  (order=2)             [pending]  blockDeep=false
└── B   (order=2)                 [pending]  executionOrder=[B1]
    └── B1  (order=1)             [pending]  blockDeep=false
```

#### 各任务 executionOrder 配置

| 任务 | executionOrder | 说明 |
| --- | --- | --- |
| R (Root) | `[A, B]` | 先 A 分支后 B 分支 |
| A | `[A1, A2]` | 先 A1 后 A2 |
| B | `[B1]` | 仅一个子任务 |
| A1 / A2 / A1a / B1 | `null` | 叶子任务或无需配置 |

#### 各任务 blockDeep 标记

| 任务 | blockDeep | 说明 |
| --- | --- | --- |
| **A1** | **true** | **阻塞标记**：算法不深入 A1 的子任务 A1a，直接返回 A1 本身 |
| 其余任务 | `false` | 正常遍历 |

#### 查找过程逐步说明

调用 `findNextTask(rootTaskId=R)`，入口从 R 开始，depth=0：

**步骤 1：处理 R（depth=0）**
- 查询 R 的子任务：`[A, B]`
- children.length=2，非叶子节点 → 不触发分支 1
- R.blockDeep=false → 不触发分支 2
- 解析 R.executionOrder=`[A, B]` → orderedChildren=`[A, B]`
- 进入分支 3，遍历 orderedChildren

**步骤 2：遍历到 A（orderedChildren[0]）**
- A.status=pending，非 completed/cancelled → 不跳过
- 进入分支 4，递归调用 `findNextInTask(A, path=[R, A], depth=1)`

**步骤 3：处理 A（depth=1）**
- 查询 A 的子任务：`[A1, A2]`
- children.length=2，非叶子节点 → 不触发分支 1
- A.blockDeep=false → 不触发分支 2
- 解析 A.executionOrder=`[A1, A2]` → orderedChildren=`[A1, A2]`
- 进入分支 3，遍历 orderedChildren

**步骤 4：遍历到 A1（orderedChildren[0]）**
- A1.status=pending，非 completed/cancelled → 不跳过
- 进入分支 4，递归调用 `findNextInTask(A1, path=[R, A, A1], depth=2)`

**步骤 5：处理 A1（depth=2）**
- 查询 A1 的子任务：`[A1a]`
- children.length=1，非叶子节点 → 不触发分支 1
- **A1.blockDeep=true → 触发分支 2（阻塞返回）**
- A1.status=pending → **返回 `{ task: A1, path: [R, A, A1] }`**
- ⚠️ 注意：算法**不会**递归进入 A1a，直接返回 A1 本身

**步骤 6：结果逐层返回**
- 步骤 4 收到 A1 的返回，result.task 非空 → 直接返回 A1
- 步骤 2 收到 A1 的返回，result.task 非空 → 直接返回 A1
- 步骤 1 收到 A1 的返回，result.task 非空 → 直接返回 A1

#### 最终返回结果

```json
{
  "message": "找到待执行任务",
  "task": {
    "id": "A1",
    "title": "A1",
    "status": "pending",
    "parentId": "A",
    "order": 1,
    "blockDeep": true
  },
  "path": [
    { "id": "R",  "title": "Root", "status": "pending" },
    { "id": "A",  "title": "A",    "status": "pending" },
    { "id": "A1", "title": "A1",   "status": "pending" }
  ]
}
```

**结论**：中途阻塞场景下，算法在深度优先遍历过程中遇到 blockDeep=true 的任务 A1 时，**停止深入**其子任务 A1a，直接返回 A1 本身。A1a 不会被访问。此机制适用于"父任务需要先整体执行，再拆分子任务"的场景。

---

### 场景三：全部子任务完成后回溯场景

#### 任务树结构图

```
Root (R)                          [pending]  executionOrder=[A, B, C]
├── A   (order=1)                 [completed]  ← 已完成，直接跳过
│   └── A1  (order=1)             [completed]
├── B   (order=2)                 [pending]    executionOrder=[B1, B2]
│   ├── B1  (order=1)             [completed]  ← 子任务全部已完成
│   └── B2  (order=2)             [completed]  ← 子任务全部已完成
└── C   (order=3)                 [pending]    executionOrder=[C1]
    └── C1  (order=1)             [pending]
```

#### 各任务 executionOrder 配置

| 任务 | executionOrder | 说明 |
| --- | --- | --- |
| R (Root) | `[A, B, C]` | 显式声明 A → B → C 的分支顺序 |
| B | `[B1, B2]` | 显式声明先 B1 后 B2 |
| C | `[C1]` | 仅一个子任务 |
| A / A1 / B1 / B2 / C1 | `null` | 叶子任务或无需配置 |

#### 各任务 blockDeep 标记

| 任务 | blockDeep | 说明 |
| --- | --- | --- |
| 全部任务 | `false` | 无阻塞标记 |

#### 查找过程逐步说明

调用 `findNextTask(rootTaskId=R)`，入口从 R 开始，depth=0：

**步骤 1：处理 R（depth=0）**
- 查询 R 的子任务：`[A, B, C]`
- children.length=3，非叶子节点 → 不触发分支 1
- R.blockDeep=false → 不触发分支 2
- 解析 R.executionOrder=`[A, B, C]` → orderedChildren=`[A, B, C]`
- 进入分支 3，遍历 orderedChildren

**步骤 2：遍历到 A（orderedChildren[0]）**
- A.status=completed → **跳过**（分支 3 的跳过逻辑：`if (child.status === 'completed') continue`）
- 继续遍历下一个子任务

**步骤 3：遍历到 B（orderedChildren[1]）**
- B.status=pending，非 completed/cancelled → 不跳过
- 进入分支 4，递归调用 `findNextInTask(B, path=[R, B], depth=1)`

**步骤 4：处理 B（depth=1）**
- 查询 B 的子任务：`[B1, B2]`
- children.length=2，非叶子节点 → 不触发分支 1
- B.blockDeep=false → 不触发分支 2
- 解析 B.executionOrder=`[B1, B2]` → orderedChildren=`[B1, B2]`
- 进入分支 3，遍历 orderedChildren

**步骤 5：遍历到 B1（orderedChildren[0]）**
- B1.status=completed → **跳过**
- 继续遍历下一个子任务

**步骤 6：遍历到 B2（orderedChildren[1]）**
- B2.status=completed → **跳过**
- orderedChildren 遍历结束

**步骤 7：B 的所有子任务已处理完毕**
- for 循环结束，没有返回任何任务
- **触发分支 5（全部子任务已完成，回溯上一层）**
- **返回 `{ task: null, path: [] }`**

**步骤 8：回到步骤 3（R 的遍历上下文）**
- 收到 B 的递归返回：`result.task = null`
- 检查 B 自身状态：`B.status === 'pending'` → **成立**
- **返回 `{ task: B, path: [R, B] }`**（子任务全部完成，但 B 自身未完成，返回 B）

**步骤 9：结果逐层返回**
- 步骤 1 收到 B 的返回，result.task 非空 → 直接返回 B

#### 最终返回结果

```json
{
  "message": "找到待执行任务",
  "task": {
    "id": "B",
    "title": "B",
    "status": "pending",
    "parentId": "R",
    "order": 2,
    "blockDeep": false
  },
  "path": [
    { "id": "R", "title": "Root", "status": "pending" },
    { "id": "B", "title": "B",    "status": "pending" }
  ]
}
```

#### 回溯机制详解

本场景展示了算法的**两层回溯**行为：

1. **第一层回溯（B 的子任务 → B 自身）**：B 的所有子任务 B1、B2 均已完成（分支 5 返回 null），算法回溯到 B 自身。由于 B 仍为 pending 状态，返回 B 作为下一个待执行任务。

2. **若 B 也已完成，则触发第二层回溯（B → C）**：假设 B.status=completed，则：
   - 步骤 3 中 B 会被直接跳过（如同步骤 2 的 A）
   - 算法继续遍历到 C（orderedChildren[2]）
   - C.status=pending，递归进入 C → C1（叶子节点，pending）→ 返回 C1
   - 最终返回 C1（B 的下一个兄弟任务 C 的子任务）

**结论**：全部子任务完成后回溯场景下，算法在某父任务（B）的所有子任务均已完成时，通过分支 5 返回 null 触发回溯。回溯后，若该父任务自身仍为 pending，则返回该父任务本身；若该父任务也已完成，则继续回溯到其下一个兄弟任务（C）。此机制确保任务树的每一层都能被正确遍历，不遗漏任何待执行任务。

---

## 第三部分：附录

### 附录 A：findNextInTask 算法分支决策树

```
                        ┌─────────────────────┐
                        │  findNextInTask      │
                        │  (currentTask, path) │
                        └─────────────────────┘
                                  │
                                  ▼
                    ┌─────────────────────────┐
                    │ 查询 currentTask 的子任务 │
                    │ children = findChildren  │
                    └─────────────────────────┘
                                  │
                                  ▼
                    ┌─────────────────────────┐
                    │ 分支1：叶子节点判定       │
                    │ children.length === 0 ?  │
                    └─────────────────────────┘
                       │ 是                 │ 否
                       ▼                    ▼
              ┌──────────────────┐  ┌─────────────────────────┐
              │ status 是         │  │ 分支2：阻塞返回判定       │
              │ pending/in_prog?  │  │ currentTask.blockDeep?  │
              └──────────────────┘  └─────────────────────────┘
                 │ 是    │ 否          │ 是                 │ 否
                 ▼       ▼             ▼                    ▼
           ┌────────┐ ┌──────┐  ┌──────────────┐  ┌─────────────────────┐
           │返回自身 │ │返回   │  │ status 是     │  │ 分支3：按             │
           │task    │ │null  │  │ pending/     │  │ executionOrder       │
           └────────┘ └──────┘  │ in_progress? │  │ 遍历子任务            │
                                └──────────────┘  └─────────────────────┘
                                   │ 是    │ 否           │
                                   ▼       ▼             ▼
                             ┌────────┐ ┌──────┐  ┌──────────────────────┐
                             │返回自身 │ │返回   │  │ for child of ordered  │
                             │task    │ │null  │  │ Children:             │
                             └────────┘ └──────┘  │  跳过 completed        │
                                                      │  分支4：递归向下      │
                                                      │  result.task 非空?    │
                                                      │  是 → 返回 result    │
                                                      │  否 → child pending? │
                                                      │       是 → 返回 child│
                                                      │       否 → 继续循环  │
                                                      │                       │
                                                      │ 循环结束 → 分支5:     │
                                                      │ 返回 null（回溯）     │
                                                      └──────────────────────┘
```

### 附录 B：resolveExecutionOrder 解析逻辑

```
┌─────────────────────────────────────────────────────────┐
│ resolveExecutionOrder(parentTask, children)             │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
              ┌───────────────────────┐
              │ executionOrder 为空    │
              │ 或为 '[]' ?            │
              └───────────────────────┘
                    │           │
                   是           否
                    │           │
                    ▼           ▼
    ┌────────────────────┐  ┌───────────────────────┐
    │ 回退排序：          │  │ JSON.parse(executionOrder) │
    │ order ASC,         │  │ 解析失败?              │
    │ createdAt ASC      │  └───────────────────────┘
    └────────────────────┘        │           │
                                 是           否
                                  │           │
                                  ▼           ▼
                    ┌────────────────────┐  ┌───────────────────────┐
                    │ 回退排序（同上）    │  │ 按 executionOrder     │
                    └────────────────────┘  │ 数组顺序提取子任务     │
                                            │ 遗漏的子任务按 order  │
                                            │ 排序追加到末尾         │
                                            │ 无效 ID 被跳过         │
                                            └───────────────────────┘
```

### 附录 C：字段配置速查表

| 需求场景 | executionOrder | order | blockDeep | dependencies |
| --- | --- | --- | --- | --- |
| 显式指定子任务执行顺序 | `[id1, id2, id3]` | 任意（被覆盖） | false | 无需配置 |
| 使用默认排序 | `null` 或 `[]` | 按数值升序 | false | 无需配置 |
| 阻塞深入某任务（先执行自身） | 任意 | 任意 | **true**（标记在该任务上） | 无需配置 |
| 声明任务间前置依赖 | 任意 | 任意 | false | 配置 `taskId dependsOnTaskId` |
| 混合：显式顺序 + 阻塞 | `[id1, id2]` | 任意 | true（标记在需阻塞的子任务上） | 按需配置 |

### 附录 D：相关源码位置

| 文件 | 关键内容 | 行号 |
| --- | --- | --- |
| `electron/src/main/server/entities/task.entity.ts` | `executionOrder` 字段定义 | 43-46 |
| `electron/src/main/server/entities/task.entity.ts` | `blockDeep` 字段定义 | 48-51 |
| `electron/src/main/server/entities/task.entity.ts` | `order` 字段定义 | 40-41 |
| `electron/src/main/server/entities/task-dependency.entity.ts` | `TaskDependency` 实体（dependencies） | 3-16 |
| `electron/src/main/server/modules/task/task.service.ts` | `updateExecutionFlow` 方法 | 205-236 |
| `electron/src/main/server/modules/task/task.service.ts` | `resolveExecutionOrder` 方法 | 244-280 |
| `electron/src/main/server/modules/task/task.service.ts` | `findNextInTask` 算法（5 个分支） | 288-346 |
| `electron/src/main/server/modules/task/task.service.ts` | `findNextTask` 入口方法 | 351-403 |
| `electron/src/main/mcp/mcp-server.ts` | `get_next_task` MCP 工具定义 | 192-208 |
| `electron/src/main/mcp/mcp-server.ts` | `get_next_task` 工具实现 | 1210-1235 |

### 附录 E：术语表

| 术语 | 说明 |
| --- | --- |
| 深度优先 | 算法优先沿任务树向下深入，直到叶子节点再回溯 |
| 阻塞深入 | blockDeep=true 时，算法不深入子任务，直接返回该任务本身 |
| 回溯 | 某层任务全部完成时，算法返回 null，由上层继续处理下一个兄弟任务 |
| executionOrder | 父任务对直接下级任务执行顺序的显式声明（UUID 数组） |
| order | 任务排序的兜底字段，无 executionOrder 时使用 |
| dependencies | 任务间依赖关系，通过 TaskDependency 实体表达 |
| 叶子节点 | 无子任务的任务节点 |
| 兄弟任务 | 同一父任务下的同级任务 |
