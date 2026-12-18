<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { marked } from 'marked'
import { useMcpStore, DEFAULT_MCP_TOOLS, TOOL_LABELS, TOOL_DEFINITIONS, TOOL_GROUPS } from '@/stores/mcp'
import { useAppStore } from '@/stores/app'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Refresh,
  Plus,
  Delete,
  VideoPlay,
  VideoPause,
  DocumentCopy,
  Download,
  Setting as SettingIcon
} from '@element-plus/icons-vue'

// marked 配置：开启 GFM、换行转 <br>、_breaks
marked.setOptions({
  gfm: true,
  breaks: false
})

const mcpStore = useMcpStore()
const appStore = useAppStore()

// ===== 视图状态 =====
const expandedConfigId = ref<string | null>(null)
const showConfigDialog = ref(false)
const ideConfigDialogVisible = ref(false)
const ideConfigText = ref('')
const currentIdeConfigName = ref('')
const skillDialogVisible = ref(false)
const skillText = ref('')
const currentSkillName = ref('')
// SKILL 文档视图模式：'preview' 渲染预览 / 'source' 源码
const skillViewMode = ref<'preview' | 'source'>('preview')
// 渲染后的 HTML（marked 解析）。内容由应用自身生成，可信，无需 XSS 防护
const skillPreviewHtml = computed(() => {
  if (!skillText.value) return ''
  try {
    return marked.parse(skillText.value) as string
  } catch {
    return `<pre>${skillText.value}</pre>`
  }
})

// 新建配置表单
const configForm = ref({
  name: '',
  transport: 'stdio',
  host: '127.0.0.1',
  publicHost: '',
  port: null as number | null,
  exposePort: false,
  enabled: true,
  exposedTools: [...DEFAULT_MCP_TOOLS],
  rateLimit: 100,
  logEnabled: true,
  useWhitelist: true,
  description: ''
})

// 编辑配置临时状态（用于复选框等即时反馈）
const editingTools = ref<Record<string, string[]>>({})

// ===== 计算属性 =====
const stats = computed(() => mcpStore.stats)

// ===== 工具方法 =====
function formatTime(timestamp: string): string {
  const d = new Date(timestamp)
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${month}-${day} ${h}:${m}:${s}`
}

function parseExposedTools(toolsJson: string): string[] {
  try {
    return JSON.parse(toolsJson || '[]') as string[]
  } catch {
    return []
  }
}

/** 获取传输方式的展示标签 */
function getTransportLabel(transport: string): string {
  const map: Record<string, string> = {
    stdio: 'stdio',
    http: 'HTTP',
    sse: 'SSE'
  }
  return map[transport] || transport
}

function isProcessRunning(configId: string): boolean {
  return mcpStore.processStatus[configId]?.running ?? false
}

/** 获取 MCP 服务实际监听端口（HTTP/SSE 模式） */
function getListenPort(configId: string): number | null {
  return mcpStore.processStatus[configId]?.listenPort ?? null
}

// ===== 配置操作 =====
function toggleExpandConfig(id: string) {
  expandedConfigId.value = expandedConfigId.value === id ? null : id
  // 展开时初始化编辑工具列表
  if (expandedConfigId.value === id) {
    const config = mcpStore.configs.find((c) => c.id === id)
    if (config && !editingTools.value[id]) {
      editingTools.value[id] = parseExposedTools(config.exposedTools)
    }
  }
}

function toggleTool(configId: string, tool: string) {
  const tools = editingTools.value[configId] || []
  const idx = tools.indexOf(tool)
  if (idx === -1) {
    tools.push(tool)
  } else {
    tools.splice(idx, 1)
  }
  editingTools.value[configId] = [...tools]
}

async function saveConfigTools(configId: string) {
  const tools = editingTools.value[configId] || []
  if (tools.length === 0) {
    ElMessage.warning('至少需要选择一个工具')
    return
  }
  try {
    await mcpStore.updateConfig(configId, {
      exposedTools: JSON.stringify(tools)
    })
    ElMessage.success('工具列表已保存')
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败')
  }
}

async function handleToggleEnabled(config: any) {
  try {
    await mcpStore.updateConfig(config.id, { enabled: !config.enabled })
    ElMessage.success(config.enabled ? '已禁用' : '已启用')
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败')
  }
}

async function handleToggleLogEnabled(config: any) {
  try {
    await mcpStore.updateConfig(config.id, { logEnabled: !config.logEnabled })
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败')
  }
}

async function handleToggleWhitelist(config: any) {
  try {
    await mcpStore.updateConfig(config.id, { useWhitelist: !config.useWhitelist })
    ElMessage.success(config.useWhitelist ? '已关闭白名单' : '已开启白名单')
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败')
  }
}

async function handleRateLimitChange(config: any, value: number) {
  try {
    await mcpStore.updateConfig(config.id, { rateLimit: value })
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败')
  }
}

async function handleDeleteConfig(config: any) {
  try {
    await ElMessageBox.confirm(
      `确定要删除配置 "${config.name}" 吗？关联的日志也会被删除。`,
      '确认删除',
      {
        confirmButtonText: '确定删除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      }
    )
    await mcpStore.deleteConfig(config.id)
    ElMessage.success('配置已删除')
  } catch (e: any) {
    if (e !== 'cancel') {
      ElMessage.error(e?.message || '删除失败')
    }
  }
}

// ===== 进程操作 =====
async function handleStartProcess(config: any) {
  const port = appStore.serverPort || (await window.api.getServerPort()) || 3456
  try {
    const success = await mcpStore.startProcess(config, port)
    if (success) {
      ElMessage.success('MCP 服务已启动')
    } else {
      ElMessage.error('启动失败，请检查 MCP Server 是否已编译')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '启动失败')
  }
}

async function handleStopProcess(configId: string) {
  try {
    await mcpStore.stopProcess(configId)
    ElMessage.success('MCP 服务已停止')
  } catch (e: any) {
    ElMessage.error(e?.message || '停止失败')
  }
}

// ===== AI IDE 配置生成 =====
async function handleGenerateIdeConfig(config: any) {
  try {
    // SSE/HTTP 模式下，生成 IDE 配置时自动启动 MCP 服务
    // 避免 IDE 端连接 ECONNREFUSED（用户复制配置到 IDE 前必须保证服务已监听）
    if (config.transport === 'sse' || config.transport === 'http') {
      const running = mcpStore.processStatus[config.id]?.running ?? false
      if (!running) {
        const serverPort = appStore.serverPort || (await window.api.getServerPort()) || 3456
        const startSuccess = await mcpStore.startProcess(config, serverPort)
        if (startSuccess) {
          ElMessage.success(`${config.transport.toUpperCase()} 服务已自动启动`)
          // 等待服务监听端口就绪（spawn 子进程 + listen 端口需要约 200ms）
          await new Promise((resolve) => setTimeout(resolve, 800))
          // 刷新实际监听端口（config.port 为 null 时后端会自动分配端口）
          await mcpStore.refreshProcessStatus(config.id)
        } else {
          ElMessage.warning(`${config.transport.toUpperCase()} 服务启动失败，请稍后手动启动`)
        }
      }
    }
    // 当 config.port 为 null 且服务已运行时，使用实际监听端口生成 IDE 配置
    // 避免 IDE 配置中使用错误端口（默认 3100/3200）而服务实际监听在自动分配的端口上
    const actualListenPort = mcpStore.processStatus[config.id]?.listenPort ?? null
    const configForGeneration = {
      ...config,
      port: config.port ?? actualListenPort
    }
    const json = await mcpStore.generateIdeConfig(configForGeneration)
    ideConfigText.value = json
    currentIdeConfigName.value = config.name
    ideConfigDialogVisible.value = true
  } catch (e: any) {
    ElMessage.error(e?.message || '生成配置失败')
  }
}

async function copyIdeConfig() {
  try {
    await navigator.clipboard.writeText(ideConfigText.value)
    ElMessage.success('配置已复制到剪贴板')
  } catch {
    ElMessage.error('复制失败，请手动复制')
  }
}

// ===== SKILL 文档导出 =====

/** 生成第一章：MCP 服务基础信息与连接配置（合并 YAML 元信息 + 基础信息 + 连接配置 + IDE 配置） */
function generateOverviewAndConnectionSection(config: any, ideConfigJson: string): string {
  const transportLabel = getTransportLabel(config.transport)
  const serviceName = (config.name || 'default').replace(/[\n\r]+/g, ' ').trim()
  const skillName = `flowtask-mcp-${serviceName.replace(/\s+/g, '-')}`
  const skillDisplayName = `FlowTask ${serviceName} MCP 技能`
  const skillDesc = (config.description || '基于 MCP 协议对接 FlowTask 任务系统，实现对话即任务管理的主动协作').replace(/[\n\r]+/g, ' ').trim()
  const transportForYaml = config.transport === 'stdio' ? 'stdio' : (config.transport === 'http' ? 'http' : 'sse')

  const lines: string[] = []

  // 标准 YAML front matter（供 MCP 客户端自动解析）
  lines.push('---')
  lines.push('# MCP Skill 标准元信息')
  lines.push(`name: ${JSON.stringify(skillName)}`)
  lines.push(`displayName: ${JSON.stringify(skillDisplayName)}`)
  lines.push('version: 1.0.0')
  lines.push('author: FlowTask')
  lines.push('scope: 任务全生命周期管理、项目同步、代码变更联动')
  lines.push('triggerMode: 三级主动触发 + 被动指令 + 模糊需求智能分流')
  lines.push('riskLevel: 中风险（支持任务状态/验收标准/Issue 管理，禁止直接修改进度与物理删除）')
  lines.push(`supportedTransport: ${transportForYaml}`)
  lines.push(`description: ${JSON.stringify(skillDesc)}`)
  lines.push('---')
  lines.push('')

  // 标题与概述
  lines.push('# FlowTask 任务管理 MCP 技能')
  lines.push('')
  lines.push('> 基于 MCP 协议对接 FlowTask 任务系统，实现「对话即任务管理」的 AI 主动协作，支持任务创建、进度同步、父子递归验收、项目多级同步、代码修改自动关联任务。')
  lines.push('')

  // 第一章
  lines.push('## 一、MCP 服务基础信息与连接配置')
  lines.push('')

  // 基础信息表
  lines.push('### 1. MCP 服务基础信息')
  lines.push('')
  lines.push('| 属性 | 值 |')
  lines.push('|---|---|')
  lines.push(`| 服务名称 | ${config.name} |`)
  if (config.description) {
    lines.push(`| 描述 | ${config.description} |`)
  }
  lines.push(`| 传输方式 | ${transportLabel} |`)
  lines.push(`| 限流策略 | ${config.rateLimit} 次/分钟 |`)
  lines.push(`| AI 白名单 | ${config.useWhitelist ? '已启用' : '已禁用'} |`)
  lines.push(`| 操作日志 | ${config.logEnabled ? '已启用' : '已禁用'} |`)
  lines.push('')

  // 连接配置（内联原 generateConnectionSection 逻辑）
  lines.push('### 2. 连接配置')
  lines.push('')
  const transport = config.transport
  if (transport === 'stdio') {
    let connectionBody = '通过子进程方式启动 MCP Server，客户端通过 stdin/stdout 通信。'
    try {
      const parsed = JSON.parse(ideConfigJson)
      const server = parsed.mcpServers?.flowtask
      if (server) {
        const envLines = server.env
          ? Object.entries(server.env).map(([k, v]) => `- \`${k}=${v}\``).join('\n')
          : ''
        connectionBody = `通过子进程方式启动 MCP Server，客户端通过 stdin/stdout 通信。

**启动命令：**

\`\`\`bash
${server.command} ${server.args?.join(' ') || ''}
\`\`\`

**环境变量：**

${envLines}`
      }
    } catch {
      // 解析失败则使用通用说明
    }
    lines.push('#### stdio 模式')
    lines.push('')
    lines.push(connectionBody)
  } else if (transport === 'http') {
    // 从 IDE 配置 JSON 中解析实际 URL（含自动分配的实际端口），避免使用写死的 3200
    let baseUrl = `http://${config.host}:3200`
    try {
      const parsed = JSON.parse(ideConfigJson)
      const url = parsed.mcpServers?.flowtask?.url
      if (typeof url === 'string' && url.startsWith('http')) {
        // 去掉末尾的 /mcp 后缀，得到 baseUrl
        baseUrl = url.replace(/\/mcp$/, '')
      }
    } catch {
      // 解析失败则使用默认值
    }
    lines.push('#### HTTP 模式')
    lines.push('')
    lines.push('通过 HTTP 双端点方式通信。')
    lines.push('')
    lines.push('| 端点 | 方法 | 说明 |')
    lines.push('|---|---|---|')
    lines.push(`| \`${baseUrl}/mcp\` | POST | 发送 JSON-RPC 请求，同步返回响应 |`)
    lines.push(`| \`${baseUrl}/mcp\` | GET | 长轮询获取服务端消息 |`)
  } else if (transport === 'sse') {
    // 从 IDE 配置 JSON 中解析实际 URL（含自动分配的实际端口），避免使用写死的 3100
    let baseUrl = `http://${config.publicHost || config.host}:3100`
    try {
      const parsed = JSON.parse(ideConfigJson)
      const url = parsed.mcpServers?.flowtask?.url
      if (typeof url === 'string' && url.startsWith('http')) {
        // 去掉末尾的 /sse 后缀，得到 baseUrl
        baseUrl = url.replace(/\/sse$/, '')
      }
    } catch {
      // 解析失败则使用默认值
    }
    lines.push('#### SSE 模式')
    lines.push('')
    lines.push('通过 Server-Sent Events 方式通信（标准 MCP SSE 协议）。')
    lines.push('')
    lines.push('| 端点 | 方法 | 说明 |')
    lines.push('|---|---|---|')
    lines.push(`| \`${baseUrl}/sse\` | GET | 建立 SSE 连接，接收服务端推送 |`)
    lines.push(`| \`${baseUrl}/messages\` | POST | 向服务端发送 JSON-RPC 请求 |`)
  }
  lines.push('')

  // IDE 配置 JSON
  lines.push('### 3. AI IDE 配置 JSON')
  lines.push('')
  lines.push('将以下配置添加到 Cursor / Trae / Windsurf 等 AI IDE 的 MCP 配置文件中：')
  lines.push('')
  lines.push('```json')
  lines.push(ideConfigJson)
  lines.push('```')
  lines.push('')
  lines.push('**配置字段释义**：')
  lines.push('- `command`：MCP Server 启动命令（stdio 模式下为可执行文件路径）')
  lines.push('- `args`：启动参数（含服务端口、传输方式等）')
  lines.push('- `env`：环境变量（含数据库路径、日志级别等，可根据本地路径修改适配）')
  lines.push('- `transport`：传输方式（stdio / http / sse）')

  return lines.join('\n')
}

/** 生成工具说明章节 */
function generateToolsSection(exposedTools: string[]): string {
  const tools = TOOL_DEFINITIONS.filter((t) => exposedTools.includes(t.name))
  if (tools.length === 0) {
    return '## 二、可用工具定义\n\n当前配置未暴露任何工具。'
  }

  const riskLabel: Record<string, string> = {
    low: '低风险（可直接执行）',
    medium: '中风险（需先提议确认）',
    high: '高风险（需明确指令）'
  }

  const sections = tools.map((tool, idx) => {
    const paramRows = tool.parameters
      .map((p) => {
        const enumStr = p.enum ? `（可选值：${p.enum.join(' / ')}）` : ''
        const constraintsStr = p.constraints ? ` **[约束：${p.constraints}]**` : ''
        return `| \`${p.name}\` | ${p.type} | ${p.required ? '是' : '否'} | ${p.description}${enumStr}${constraintsStr} |`
      })
      .join('\n')

    const returnRows = tool.returns
      .map((r) => `| \`${r.field}\` | ${r.type} | ${r.description} |`)
      .join('\n')

    return `### ${idx + 1}. \`${tool.name}\`（${tool.label}）

${tool.description}

**风险等级**：${riskLabel[tool.riskLevel]}

**是否需要用户确认**：${tool.requireConfirm ? '是（必须先询问再调用）' : '否'}

**调用简写**：\`${tool.name}(${tool.parameters.filter((p) => p.required).map((p) => p.name + '=*').join(', ')})\` → 返回自然语言摘要（禁止直接返回原始 JSON）

**参数：**

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
${paramRows}

**返回值结构：**

| 字段名 | 类型 | 说明 |
|---|---|---|
${returnRows}`
  })

  return `## 二、可用工具定义\n\n${sections.join('\n\n')}`
}

/** 生成主动调用核心规则章节（固定模板） */
function generateProactiveRulesSection(): string {
  return `## 三、主动调用核心规则（优先级最高）

按操作风险分为三级，严格按等级执行，禁止越权。**越权惩罚**：AI 违规跨等级操作时，立即中止当前流程，向用户致歉并回滚可逆操作，记录违规日志。

### 0. 强制规则速查表（MUST DO）

🚫 以下 10 条强制规则，AI 在任何场景下都必须严格遵守，违反任意一条即视为越权：

| # | 规则 | 等级 | 关联章节 |
|---|---|---|---|
| 1 | 验收通过禁止造假：\`submit_acceptance(passed=true)\` 前必须 \`get_task\` 获取 \`acceptanceCriteriaList\` 并逐条核实，后端硬性校验任意 \`actualStatus\` 非 \`passed\` 时拒绝 | 🚫 MUST | §3.1 / §8 |
| 2 | 验收失败必须链式创建 Issue：\`submit_acceptance(passed=false)\` 返回 \`needCreateIssueList=true\` 时，AI 必须立即调用 \`create_issue\` 绑定 \`failedTaskId\` 创建问题清单，不得跳过、不得询问 | 🚫 MUST | §3.3 / §8 |
| 3 | 任务树前置扫描强制：任务开始/修改/验收/拆解/合并前必须先调用 \`get_task_tree(taskId)\`（不传 maxDepth），主动输出任务树状态摘要 | 🚫 MUST | §3.5 |
| 4 | 进度 \`progress\` 字段禁止直接修改：仅由任务状态自动联动，AI 可在 description/notes 中记录进度说明 | 🚫 MUST | §3.2 |
| 5 | 核心字段修改必须用户明确指令：\`title\` / \`parentId\` / \`projectId\` / \`acceptanceCriteria\` 新增删除 / \`executionOrder\` / \`blockDeep\` | 🚫 MUST | §3.7 / §12 附录 |
| 6 | 验收标准状态同步显式调用：\`submit_acceptance\` 后 AI 必须显式调用 \`update_acceptance_criteria\` 同步状态（后端不自动更新） | ✅ DO | §8 / §10.2 |
| 7 | 物理删除永远禁止：工具列表中无删除接口，AI 不得通过任何方式间接删除任务 | 🚫 MUST | §3.7 / §9 |
| 8 | 二级主动必须触发澄清：先尝试从上下文推断，无法澄清再直接提问，禁止无澄清直接执行 | ✅ DO | §3.3 |
| 9 | 刹车红线立即生效：用户说「不用管任务」「别同步」时立即关闭主动触发，不询问原因 | 🚫 MUST | §3.7 / §5 |
| 10 | 创建任务必须提供 2 条核心验收标准：简单任务 2 条，复杂任务 2-6 条，禁止无验收标准创建 | ✅ DO | §6 |

### 1. 风险等级与工具权限映射

| 等级 | 执行方式 | 适用场景 | 可用工具 | 话术模板 |
|------|----------|----------|----------|----------|
| 一级（low） | 直接执行，事后告知 | 状态同步、进度更新、AI 主动触发验收（如「XX做完了」） | get_task / list_tasks / get_next_task / submit_acceptance(passed=true, *criteriaCheckResult) | 「已为你完成 XX，结果：YY」 |
| 二级（medium） | 先触发澄清，后确认执行 | 任务创建、拆解、优先级调整、用户明确指令验收打回、合并任务 | create_task / update_task / update_acceptance_criteria / update_execution_flow / submit_acceptance(passed=false, *criteriaCheckResult) **+ 必须链式调用 create_issue 创建独立问题清单（Issue）** | 先自动推断 → 不确定再提问：「建议执行 XX，是否确认？」 |
| 三级（high） | 仅查询，前置展示 | 项目背景同步、待办推荐、核心字段修改 | 仅 get_task / list_tasks / get_next_task | 「检测到 XX，相关任务如下：YY」 |

> **验收操作风险等级说明（统一规则）**：
> - **用户明确指令验收（被动触发）**：二级主动（需先确认）。用户说「验收通过」「搞定验收」等明确指令时，AI 仍需先 \`get_task\` 获取验收标准并构造 \`criteriaCheckResult\`，由后端硬性校验，避免用户误判
> - **AI 主动触发验收（一级主动）**：如用户说「XX做完了」「搞定了」触发任务完成验收流程，AI 直接执行 \`submit_acceptance(passed=true, criteriaCheckResult)\`，但 \`criteriaCheckResult\` 必须严格基于客观事实核查，后端硬性校验任意 \`actualStatus\` 非 \`passed\` 时拒绝执行
> - **验收打回（passed=false）**：始终为二级主动，必须链式调用 \`create_issue\` 创建独立问题清单（Issue）

> **关键说明**：\`submit_acceptance(passed=false)\` 必须搭配链式调用 \`create_issue\` 创建独立问题清单（Issue）（taskId 绑定失败任务 ID）。返回值中 \`needCreateIssueList=true\`、\`nextAction\` 字段给出明确指令，AI 必须立即执行，不得跳过、不得询问用户是否创建。

### 2. 一级主动（无需确认）

- 「XX做完了」「搞定了」「收工了」→ 执行「任务完成验收流程」（见第八章）：\`get_task\` 查询子任务 → 递归验收所有子任务 → 验收当前任务 → 向上递归同步父任务进度
- 「开始做XX」「开工XX」「执行XX任务」→ 执行「任务执行流程」（见第七章）：\`get_task\` 查询子任务 → 有子任务则分步实施并逐个验收 → 无子任务则直接实施并验收
- 「XX做到X%了」→ MCP 不可直接修改 \`progress\`，进度由任务状态自动联动（叶子任务 completed→100，父任务由子任务自动计算）。AI 可在 \`description\` / \`notes\` 中记录进度说明，或通过 \`status\` 联动更新进度
- 会话收尾「下班了」「收工了」→ 生成工作完成小结
- 检测到某任务下直接子任务数量 ≥ 20 个 → 触发提醒（一级主动）：「检测到「XX」下有 N 个子任务（偏多），建议合并整理，是否预览合并方案？」→ 用户同意后启动**二级主动合并流程**（见第九章，AI 自动生成分组方案 → 展示预览 → 用户确认后执行，禁止直接执行合并）

### 3. 二级主动（先触发澄清再提问）

**核心模式**：所有二级主动操作，必须先尝试从对话上下文触发澄清（自动推断/建议默认值），若无法澄清再直接发起提问。

- 讨论新需求/Bug/待办 → **触发澄清**：尝试从上下文提取任务标题、优先级、描述；若信息不足再提问：「检测到新待办「XX」，建议创建任务（优先级 medium），是否确认？」**除非用户明确要求创建并实施，否则默认仅创建任务，不自动执行；创建后根据任务复杂度提醒用户拆解**
- 提出大目标/多步骤 → **触发澄清**：自动推断步骤数量和执行顺序，生成拆解建议；若用户未反馈再提问：「目标「XX」涉及多步骤，建议拆解为 N 个子任务，执行顺序：A1→A2→A3，阻塞标记：[列表]，是否确认？」
- 提到事项紧急/阻塞 → **触发澄清**：检查当前任务优先级和上下游依赖，判断合理性；若需调整再提问：「任务「XX」当前为 medium，是否调整为 high？」
- **检测到验收失败（自验收未通过 / 用户打回 / 后端拦截假通过）→ MUST DO 立即执行**：\`submit_acceptance(passed=false)\` 返回后，AI 必须立即调用 \`create_issue\` 创建独立问题清单（Issue），**taskId 绑定当前失败任务 ID**（即返回值 \`failedTaskId\` 字段），每个未通过的问题创建一个独立 Issue，不得跳过、不得询问用户是否创建。详见第八章 Step 4。

**触发澄清与提问话术模板**：
- 创建任务：先尝试从用户话术中提取任务标题和优先级 → 若提取成功直接提议并执行创建 → 若信息模糊则提问：「检测到新待办，请确认标题和优先级（默认 medium），是否创建？」**除非用户明确要求创建并实施，否则默认仅创建任务，不自动执行；创建后根据任务复杂度提醒用户进行拆解：简单任务提醒是否拆解，复杂任务强烈建议拆解，特别复杂的任务建议二次拆解**
- 拆解任务：先自动分析目标内容，生成拆解方案并附带执行顺序和阻塞标记 → 若方案合理直接展示给用户确认 → 若无法拆解则提问：「目标「XX」建议如何拆解？请描述各步骤」
- 阻塞确认：先检查子任务的依赖关系和上游完成情况 → 若可推断则自动设置 → 若不确定则提问：「子任务【XX】验收失败是否阻塞整个父任务执行？阻塞则后续任务不再执行。」
- 调整优先级：先根据用户语气强度（紧急/尽快/加急）推断适合的优先级 → 若可明确推断则直接调整并告知 → 若不确定则提问：「任务「XX」当前为 medium，是否调整为 high？」
- **验收失败创建问题清单（无需触发澄清，直接执行）**：\`submit_acceptance(passed=false)\` → 立即按返回值 \`nextAction\` 指令调用 \`create_issue\`，每个未通过问题一个独立 Issue → 完成后汇报已创建的问题清单 ID 列表

### 4. 三级主动（只查不改）

- 讨论项目/模块 → \`list_tasks\` 拉取任务进度
- 提到任务名/ID → \`get_task\` 获取详情
- 「接下来做什么」→ \`get_next_task\` 推荐无依赖待办

### 5. 任务树前置扫描原则（🚫 强制）

**核心规则**：在以下 4 类关键操作执行前，AI **必须先调用 \`get_task_tree(taskId=父任务ID)\`**（**不传 maxDepth，全量返回完整后代树**）全景扫描子任务状态，**主动向用户展示任务树状态摘要**，再按需调用 \`get_task\` 获取单个子任务的完整字段（验收标准等）。

**适用场景（强制前置，禁止跳过）**：
1. **任务开始前**（见第七章）：用户说「开始做XX」「开工XX」「执行XX任务」触发任务执行流程前
2. **修改任务前**（见第十一章）：用户要求修改任务内容/标题/技术栈/功能范围等触发任务内容修改流程前
3. **任务验收前**（见第八章）：用户说「XX做完了」「搞定了」触发任务完成验收流程前
4. **拆解/合并前**（见第六章/第九章）：任务拆解或合并流程触发前

**执行步骤**：
1. 调用 \`get_task_tree(taskId=父任务ID)\`（**不传 maxDepth**，返回完整后代树精简字段：id/title/status/childrenCount/children）
2. 主动向用户输出任务树状态摘要，格式：
   \`📊 任务树全景（共 N 个节点）：已完成 X 个，进行中 Y 个，待办 Z 个，已取消 W 个\`
   若存在异常状态（未完成的阻塞任务、进行中停滞任务、依赖未解锁等），追加提示：\`⚠️ 检测到 N 个待关注项：[列表]\`
3. 基于任务树状态决策下一步操作（判断从哪个子任务开始、是否存在阻塞、是否需要先处理未完成任务）
4. 需要单个子任务的完整字段（验收标准、描述、执行顺序等）时，再按需调用 \`get_task(子任务ID)\`

**\`get_task_tree\` 与 \`get_task\` 的分工（先树后任务）**：
- \`get_task_tree\`：全景扫描，返回完整层级树但每节点仅精简字段，适合决策「做什么」
- \`get_task\`：获取单个任务的完整字段（验收标准、描述、执行顺序等），适合决定「怎么做」
- 二者配合：**先用 \`get_task_tree\` 洞察全局，再用 \`get_task\` 深入细节**，禁止跳过任务树扫描直接进入单任务操作

**禁止**：跳过任务树前置扫描直接执行任务开始/修改/验收/拆解/合并操作，避免在不知晓子任务整体状态的情况下盲目操作导致任务树状态不一致。

### 6. 触发词决策树（顶层分流路径）

✅ 收到用户消息时，AI 按以下决策树顶层分流，**首次匹配即终止**，不再向下继续匹配：

\`\`\`
用户消息
  ├─ 1. 刹车红线？「不用管任务」「别同步」「关闭任务同步」
  │     → 立即关闭主动触发（§3.7），不询问原因
  │
  ├─ 2. 被动指令？（用户明确点名工具或操作，如「创建任务」「修改优先级」「验收通过」）
  │     → 走被动触发流程（§4），参数缺失先触发澄清
  │
  ├─ 3. 一级主动触发词？
  │     ├─ 「XX做完了」「搞定了」→ 任务完成验收流程（§8）
  │     ├─ 「开始做XX」「开工XX」「执行XX任务」→ 任务执行流程（§7）
  │     ├─ 「XX做到X%了」→ 进度联动（status 自动更新 progress，§3.2）
  │     └─ 「下班了」「收工了」（会话收尾）→ 工作小结
  │
  ├─ 4. 二级主动触发词？
  │     ├─ 讨论新需求/Bug/待办 → 触发澄清 → 创建任务（§3.3）
  │     ├─ 提出大目标/多步骤 → 触发澄清 → 任务拆解（§6）
  │     ├─ 提到事项紧急/阻塞 → 触发澄清 → 优先级调整（§3.3）
  │     └─ 检测到验收失败 → MUST DO 立即链式调用 create_issue（§3.3）
  │
  ├─ 5. 三级主动触发词？
  │     ├─ 讨论项目/模块 → list_tasks 拉取进度（§3.4）
  │     ├─ 提到任务名/ID → get_task 获取详情（§3.4）
  │     └─ 「接下来做什么」→ get_next_task 推荐（§3.4）
  │
  └─ 6. 无匹配？→ 不触发任何 MCP 操作，按普通对话处理
\`\`\`

⚠️ **匹配优先级说明**：刹车红线 > 被动指令 > 一级主动 > 二级主动 > 三级主动。同一消息命中多个层级时按此优先级取最高级处理。

### 7. 刹车红线（🚫 绝对禁止）

1. 用户说「不用管任务」「别同步」→ 全程关闭主动触发（详见第五章 全局开关与安全管控）
2. 无法精准匹配任务 → 先尝试触发澄清（结合上下文做最佳猜测并标注「猜测」），若仍无法确定则再向用户确认
3. **核心字段修改必须明确指令**，核心字段枚举清单：
   - \`title\`（任务标题）→ \`update_task\`
   - \`parentId\`（父任务归属）→ \`update_task\`
   - \`projectId\`（项目归属）→ \`update_task\`
   - \`acceptanceCriteria\` / \`acceptanceCriteriaOps\`（验收标准内容增删改）→ \`update_acceptance_criteria\`。**例外条款**：
     - 验收流程中"验收标准状态更新（\`pending\` → \`passed\` / \`rejected\`）"属于验收环节的常规操作，**无需用户明确指令**，由 AI 在调用 \`submit_acceptance\` 后**显式调用 \`update_acceptance_criteria\` 同步状态**（后端 \`submit_acceptance\` 仅做硬性校验，不自动更新验收标准状态，详见 §10.2 验收联动、第八章 Step 3）
     - 任务内容修改后联动同步验收标准（见第十一章）属于常规操作，**不属于**核心字段修改
     - 仅验收标准的「新增 / 删除 / 内容修改」需用户明确指令
   - \`executionOrder\`（执行顺序）→ \`update_execution_flow\`
   - \`blockDeep\`（阻塞标记）→ \`update_execution_flow\`
4. 低优先级（\`low\`）任务 → 不主动推送
5. 删除/配置修改操作 → 绝不调用（工具列表中无删除接口，AI 不得通过任何方式间接删除任务）
6. **验收通过不得造假**：调用 \`submit_acceptance\` 前必须通过 \`get_task\` 获取 \`acceptanceCriteriaList\`，逐条核实每条标准是否真实达成并传入 \`criteriaCheckResult\`。后端会硬性校验：任意 \`actualStatus\` 非 \`passed\` 时拒绝 \`passed=true\`，AI 不得绕过此校验`
}

/** 生成被动触发场景速查表章节（固定模板） */
function generatePassiveTriggerSection(): string {
  return `## 四、被动触发速查表

用户明确指令时直接匹配工具，参数缺失时先尝试触发澄清，无法澄清再直接发起提问。

### 1. 单工具调用（简单操作）

> **工具参数格式约定**：
> - 基础格式：\`工具名(参数名=值, ...)\`
> - 链式调用：\`工具1(参数) → 工具2(参数)\`
> - \`*\` 前缀表示必传参数（如 \`*criteriaCheckResult\`）

| 用户诉求 | 典型话术 | 工具 | 风险等级 |
|----------|----------|------|----------|
| 新增任务 | 「建个任务」「加个待办」 | \`create_task(title=*, priority=medium)\` | 二级 |
| 查询详情 | 「查一下XX任务」 | \`get_task(taskId=*)\` | 三级 |
| 列出任务 | 「看看所有任务」「列子任务」 | \`list_tasks(parentId=)\` | 三级 |
| 查看任务树 | 「看看任务树」「任务树全景」「展开所有子任务」 | \`get_task_tree(taskId=*, maxDepth=)\` | 三级 |
| 更新属性 | 「改标题」「调整优先级」「改状态」 | \`update_task(taskId=*, ...)\` | 二级 |
| 修改父任务归属 | 「移动到XX下面」「合并任务」「换个父任务」 | \`update_task(taskId=*, parentId=*)\` | 二级 |
| 获取下一个 | 「下一个待办是什么」 | \`get_next_task()\` | 三级 |
| 提交验收（通过） | 「验收通过」「搞定验收」「收工验收」 | \`submit_acceptance(taskId=*, passed=true, *criteriaCheckResult)\` | 二级 |
| 提交验收（打回） | 「验收不通过」「打回修改」「验收失败」 | \`submit_acceptance(taskId=*, passed=false, *criteriaCheckResult)\` | 二级 |
| 查看验收标准 | 「看看验收标准」「列验收标准」 | \`get_task(taskId=*)\`（返回值含 acceptanceCriteriaList） | 三级 |
| 新增验收标准 | 「加一条验收标准」「补充验收标准」 | \`update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=add, content=*}])\` | 二级 |
| 更新验收标准 | 「验收标准通过」「改验收标准」 | \`update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=update, criterionId=*, content=*}])\` | 二级 |
| 删除验收标准 | 「删掉验收标准」「移除验收标准」 | \`update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=delete, criterionId=*}])\` | 二级 |
| 创建问题清单 | 「建个问题清单」「加个 Issue 追踪」 | \`create_issue(title=*, taskId=*, severity=normal)\` | 二级 |
| 列出问题清单 | 「看看问题清单」「列下 Issue」 | \`list_issues(taskId=*)\` | 三级 |
| 查看问题清单详情 | 「查一下这个 Issue」「这个问题的详情」 | \`get_issue(issueId=*)\` | 三级 |
| 验收问题清单（通过） | 「Issue 修好了」「问题清单验收通过」 | \`verify_issue(issueId=*, passed=true, mode=user_manual)\` | 二级 |
| 验收问题清单（打回） | 「Issue 还没修好」「问题清单验收不通过」 | \`verify_issue(issueId=*, passed=false)\` | 二级 |

### 2. 多工具编排调用（复合操作）

| 用户诉求 | 典型话术 | 工具链路 | 风险等级 |
|----------|----------|----------|----------|
| 验收打回并建问题清单 | 「验收不通过」「打回修改」「验收失败」 | **必须编排**：\`get_task(taskId=*)\`（取验收标准）→ \`submit_acceptance(taskId=*, passed=false, *criteriaCheckResult)\` → **显式调用** \`update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=update, criterionId=*, status=rejected}])\` 同步未通过标准状态 → **立即链式调用** \`create_issue(title=*, taskId=failedTaskId, severity=*)\`（每个未通过问题一个独立 Issue） | 二级 |
| 验收通过并校验标准 | 「验收通过」「通过验收」 | **必须编排**：\`get_task(taskId=*)\`（取验收标准）→ 逐条核查每条标准 → \`submit_acceptance(taskId=*, passed=true, *criteriaCheckResult)\` → **显式调用** \`update_acceptance_criteria(taskId=*, acceptanceCriteriaOps=[{op=update, criterionId=*, status=passed}])\` 同步验收标准状态为 passed。若任意标准未达标 → 走打回流程 | 二级 |
| 中等同步 | 「同步项目」「同步一下」「更新项目状态」 | 编排：\`list_tasks()\`→\`get_task(taskId=*)\`→\`update_task(taskId=*, ...)\`→\`submit_acceptance(taskId=*, passed=*, *criteriaCheckResult)\` | 二级 |
| 深度同步 | 「深度同步」「全面同步」「扫描项目并同步」 | 编排：中等同步 + 代码扫描 + \`create_issue(title=*, taskId=*, severity=*)\` 问题清单 | 二级 |
| 代码修改同步 | 「修复 XX」「优化 XX」「加 XX 功能」「重构 XX」 | 编排：\`list_tasks()\`→匹配子任务→\`update_task(taskId=*, ...)\`/\`create_task(title=*, parentId=*)\` | 二级 |

> **关键规则**：用户说「打回修改」「验收不通过」「验收失败」时，AI 不得仅调用 \`submit_acceptance(passed=false)\` 就结束，**必须立即链式调用 \`create_issue\`** 创建独立问题清单（Issue）（taskId=返回值 \`failedTaskId\`），按 \`nextAction\` 字段指令执行。

### 3. 参数缺失确认规则（先触发澄清再提问）

**核心模式**：参数缺失时，先尝试从对话上下文/历史记录触发澄清（自动推断/提取），若无法澄清再直接发起提问。**一次最多询问 1 个必填参数**。

- **触发澄清策略**：
  - **缺失 taskId**：先尝试从最近对话中提取用户提及的任务名称/ID → 若能匹配唯一任务则直接使用 → 若匹配到多个则列出候选让用户选择 → 若无匹配则提问：「请提供任务 ID，或告诉我任务标题，我帮你查询」
  - **缺失 title**：先检查用户最近一条消息是否包含可作标题的内容 → 若有则提议：「是否使用「XX」作为标题？」→ 若无则提问：「请提供任务标题」
  - **缺失 passed**：先根据用户的措辞推断意图（"搞定了"=通过，"有问题"=不通过）→ 若可明确推断则直接执行并告知 → 若不确定则提问：「验收是否通过？（通过/不通过）」
- **不问可选参数**：可选参数不主动询问，使用默认值
- **批量操作合并询问**：批量创建/更新任务时，先自动提取共有参数，再一次性展示列表供用户确认，不逐个询问

> **创建任务默认行为**：除非用户明确要求「创建并实施」，否则 AI 默认仅创建任务记录，不自动执行。创建后应根据任务复杂度给出拆解建议：简单任务提醒是否拆解，复杂任务建议拆解，特别复杂的任务建议二次拆解。

> **验收打回强制规则**：用户表达打回意图时，AI 必须：(1) 先 \`get_task\` 获取 \`acceptanceCriteriaList\`；(2) 逐条核查每条标准实际状态并填充 \`criteriaCheckResult\`；(3) 调用 \`submit_acceptance(passed=false, criteriaCheckResult, notes)\`；(4) **立即按返回值 \`nextAction\` 指令**调用 \`create_issue\` 创建独立问题清单（Issue），每个未通过的标准一个独立 Issue。不得跳过第 4 步。`
}

/** 生成任务状态自动联动规则章节（仅后台静默联动，固定模板） */
function generateLinkageRulesSection(): string {
  return `## 十、任务状态自动联动（后台静默执行）

本章仅描述后台静默自动联动逻辑，不涉及前台对话触发。前台执行流程见第七章，验收流程见第八章。

### 1. 父子进度联动（后端自动执行）

- 子任务标记为 \`completed\` 或回退 → 后端自动重算父任务进度 = 已完成子任务数 / 总子任务数 × 100
- AI **无需**手动计算或调用 \`update_task\` 更新父任务进度，后端自动处理
- AI 在使用 \`submit_acceptance\` 验收父任务前，应主动确认所有子任务已完成（通过 \`get_task\` 检查 \`children\` 字段）

### 2. 验收联动（后端自动执行 + 硬性校验）

- \`submit_acceptance\` \`passed=true\` → 后端自动置 \`completed\` / 进度 \`100\`
- \`submit_acceptance\` \`passed=false\` → 后端自动回退为 \`in_progress\`，\`notes\` 追加到描述
- **验收标准状态（后端硬性校验 + AI 显式更新）**：当 AI 传入 \`criteriaCheckResult\` 时，后端会逐条核查 \`actualStatus\`，任意一条非 \`passed\` 将拒绝 \`passed=true\` 的请求，强制触发问题清单流程（详见第八章 Step 4）。AI 不得绕过此校验，不得以"用户确认强制通过"为由跳过。**验收标准状态字段（\`pending\` → \`passed\` / \`rejected\`）的持久化更新由 AI 在 \`submit_acceptance\` 返回后显式调用 \`update_acceptance_criteria\` 完成**，后端不自动更新验收标准状态
- **子任务完成状态（后端不校验）**：后端不会自动检查 \`children\` 是否全部完成，由 AI 代理在调用 \`submit_acceptance\` 前通过 \`get_task\` 检查 \`children\` 字段自行确认

### 3. 依赖流转联动（需 AI 代理主动执行）

- 任务标记完成后，AI 应主动查询下游 \`pending\` 任务（通过 \`get_next_task\` 查看推荐待办）
- **下游任务匹配逻辑**：通过 \`get_next_task(parentId=父任务ID)\` 获取推荐待办，其返回值的 \`dependencies\` 字段包含依赖任务 ID 列表，若包含刚完成的任务 ID 则视为下游任务已解锁（注：\`list_tasks\`/\`get_task\` 返回值不含 \`dependencies\` 字段，依赖关系由后端 \`TaskDependency\` 表维护）
- **遍历范围**（按场景选择）：
  1. **默认范围**：仅遍历当前父任务下的所有子任务（缩小范围，提升性能）
  2. **全局范围**：用户明确说「全局同步」「全项目同步」时，遍历全项目所有任务
  3. **结果排序**：按依赖层级排序（直接依赖优先），仅展示前 5 个下游任务，避免信息过载
- AI 在完成摘要中提示用户「下游任务已解除依赖，可开始执行」

### 4. 任务取消规则（需 AI 代理主动执行）

**触发场景**：
- 用户说「取消 XX 任务」→ 进入取消流程（仅置 \`status='cancelled'\`，不改变任务归属）。注意：「删除 XX 任务」「这个任务不要了」属删除意图，走 §9.2 任务软删除（回收站）流程，不进入此处取消流程

> **暂停说明**：后端不支持 \`suspended\` 状态（仅支持 \`pending\` / \`in_progress\` / \`completed\` / \`cancelled\`），AI 不得调用 \`update_task(status='suspended')\`。用户说「暂停 XX 任务」时，AI 应提示：「当前系统不支持暂停状态，可选择「取消任务」（status=cancelled，可重新创建）或保持 \`in_progress\` 暂不执行，是否取消？」

**取消规则**（二级主动，需用户二次确认，使用 \`update_task\` 工具属核心字段修改）：
1. 用户说「取消 XX 任务」→ AI 先提问确认：「确认取消任务「XX」？取消后子任务同步取消，已创建的问题清单（Issue）将标记为 completed（备注"任务取消"），此操作不可逆」
2. 用户确认后执行：
   - \`update_task\` 置目标任务 \`status='cancelled'\`
   - 递归 \`update_task\` 置所有子任务 \`status='cancelled'\`
   - 关联问题清单（Issue）由后端在任务置为 \`cancelled\` 时自动联动关闭（状态置为 \`completed\`，备注「任务取消」），AI 无需显式调用工具
3. 输出取消简报：「✅ 任务「XX」已取消，N 个子任务同步取消，M 个问题清单（Issue）已由后端自动关闭」

**约束**：
- 取消操作必须用户二次确认（二级主动，因 \`update_task\` 属二级工具）
- 已 \`completed\` 的任务不允许取消，需走问题清单流程
- 后端仅支持 \`pending\` / \`in_progress\` / \`completed\` / \`cancelled\` 四种状态，禁止使用其他状态值`
}

/** 生成任务拆解规则章节（新增，含执行顺序+阻塞标记+依赖关系+汇总确认4项强制校验） */
function generateTaskSplitRulesSection(): string {
  return `## 六、任务拆解规则（新建/批量拆解父子任务时）

适用场景：用户提出大目标，AI 提议拆解为父子任务树（二级主动，先自动生成方案再请用户预览确认）。拆解阶段必须完成以下 4 项强制校验，提前规避流程阻塞、依赖错乱问题。

> **前置**：执行任务树前置扫描（见 §3.5），了解现有子任务分布与状态，避免重复拆解或与已有子任务冲突。若目标任务已有子任务，需在拆解方案中说明新增子任务与现有子任务的关系。

### 1. 单父任务模式约束（🚫 强制）

🚫 AI 创建任务时**必须采用单父任务模式**，禁止创建多个并列的顶级父任务，所有相关内容必须组织为同一个父任务的子任务：

- **单父任务原则**：每次任务拆解会话仅创建 1 个顶级父任务（根任务），所有子任务、子子任务均挂在该父任务下
- **同级平行优先**：首次拆解（2层内）的子子任务必须是多个平行的同级步骤，禁止链式嵌套（如 A1 → A1.1 → A1.2 应改为 A1 与 A2 平级）；后续深度拆解可按需嵌套（详见 §6.7）
- **嵌套数组格式**：子任务格式使用嵌套数组以强制平行结构，例如 \`[["需求分析","用户调研"], ["需求分析","需求整理"]]\`，外层数组元素为同级步骤，内层数组元素为该步骤的细化内容
- **广度优先策略**：首次创建时最多生成 2 层嵌套（主任务 → 子任务 → 子子任务），先拆出高层次大步骤，后续通过单独拆解细化
- **验收标准强制**：父任务和每个子任务均需提供 2 条核心验收标准（复杂任务 2-6 条），禁止无验收标准创建
- **例外**：用户明确要求创建多个独立父任务时，需逐个确认并说明每个父任务的范围边界，但默认不推荐此模式

### 2. 执行顺序（executionOrder）强制排序

- 拆解生成子任务列表后，自动生成有序 \`executionOrder\` 数组，按业务先后排序
- 先自动推断执行顺序，再同步展示给用户：\`执行顺序：A1 → A2 → A3\`，支持用户手动调整
- 若用户调整步骤，同步更新 \`executionOrder\` 参数存入父任务

### 3. 阻塞标记（blockDeep）先触发澄清再确认

**核心模式**：拆解每一个子任务时，先尝试从子任务的性质自动推断阻塞标记，无法推断再发起提问。

- **触发澄清策略**：
  - **核心依赖任务**（如「数据库设计」「接口定义」）：自动推断为 \`blockDeep: true\`，执行时告知：「子任务【数据库设计】为核心依赖，自动标记为阻塞（blockDeep=true）」
  - **独立并行任务**（如「样式优化」「文档编写」）：自动推断为 \`blockDeep: false\`，执行时告知：「子任务【样式优化】为独立任务，自动标记为不阻塞（blockDeep=false）」
  - **边界模糊任务**（无法确定是否阻塞整体流程时）：再向用户提问：「子任务【XX】验收失败是否阻塞整个父任务执行？阻塞则后续任务不再执行。」
- **用户主动回答**：用户明确回答「是/否」时直接使用，不再触发澄清

### 4. 依赖关系绑定校验

前置步骤任务自动加入后续任务 \`dependencies\` 依赖列表，形成串行依赖。

### 5. 拆解结果汇总确认（先预览再确认）

AI 自动生成完整的任务树方案，包含全部子任务、执行顺序、每个子任务的自动推断阻塞标记、优先级，**先一次性完整展示给用户预览**，用户确认后批量创建任务树。用户也可直接修改方案后再确认。

### 6. 拆解示例输出

> 建议将目标「开发首页模块」拆解为 3 个子任务，执行顺序：首页布局(A1)→接口联调(A2)→样式适配(A3)
>
> 阻塞标记说明：
> 1. A1：失败不阻塞（blockDeep=false）
> 2. A2：失败阻塞全部流程（blockDeep=true）
> 3. A3：失败不阻塞（blockDeep=false）
>
> 是否确认创建该任务树？

### 7. 边界约束

- 阻塞标记仅作用于**同级兄弟子任务**，不影响其他独立分支父任务
- 拆解时必须明确每个子任务的 \`blockDeep\` 值，未确认时默认 \`false\`
- \`executionOrder\` 必须包含所有子任务 ID，缺失时按 \`order\` 字段排序
- **任务树层级（支持无限制层拆解）**：
  1. 任务树层级无上限，支持任意深度嵌套（如 A → A1 → A1-1 → A1-1-1 → ... 均允许），用户可根据任务复杂度自由拆解
  2. 任意层级的子任务均可继续拆解，无需重构为同级平行任务
  3. 拆解时仍推荐"同级平行优先、避免链式串联"的结构（如 A1 → A1.1 → A1.2 的链式串联建议改为 A1 与 A2 平级），便于执行顺序管理，但不强制
  4. AI 不得以层级上限为由拒绝创建嵌套任务。但**首次拆解建议**遵循 §6.1 广度优先策略（最多 2 层），仅在用户明确要求更深层拆解时才一次生成超过 2 层的结构，避免过度拆解导致任务树臃肿

### 8. 任务复杂度与拆解建议

创建任务后，AI 应根据任务复杂度给出拆解建议，拆解前必须先征得用户确认：

- **简单任务**（单一步骤、明确可执行）：提醒用户「该任务较为简单，是否拆解为子任务？」
- **复杂任务**（多步骤、涉及多个模块）：强烈建议拆解：「该任务涉及多步骤，建议拆解为若干子任务逐步完成，是否进行拆解？」
- **特别复杂的任务**（跨模块/跨团队、长期执行）：建议二次拆解：「该任务非常复杂，建议先拆解为模块级子任务，每个模块再进一步拆解为可执行的具体步骤，是否进行拆解？」

**注意**：拆解建议仅在用户确认后进行，AI 不自动执行拆解。用户拒绝拆解时，尊重用户选择，仅保留当前任务。

### 9. 验收标准初始化规则（创建任务时自动生成）

创建任务时（\`create_task\`），AI 应自动生成默认验收标准，状态统一为 \`pending\`，作为后续验收流程的基线。

**生成规则**：
1. **简单任务**（单一步骤、明确可执行）：生成 2 条核心验收标准（如「任务核心目标已达成」「任务输出物已交付」）
2. **复杂任务**（多步骤、涉及多个模块）：根据任务描述/标题中的核心目标生成 2~6 条具体可检验的验收标准
3. **拆解任务**（含子任务）：父任务生成「整体验收标准」（如"所有子任务验收通过"），子任务生成各自的细粒度验收标准
4. **格式要求**：每条验收标准必须具体、可检验，避免主观描述（如「代码可读性高」应改为「单文件不超过 500 行，命名符合规范」）

**requireManualReview 字段自动标记规则**（强制执行）：

每条验收标准均含 \`requireManualReview\` 布尔字段（默认 \`false\`）。AI 在生成验收标准时，必须根据标准内容自动判断是否标记为 \`true\`：

- **标记为 \`true\` 的场景**：验收标准内容涉及 AI 无法客观验证的领域，包括但不限于以下关键词：
  - **UI/视觉类**：UI、UX、界面、视觉、布局、样式、外观、显示、排版、配色、图标、动画、交互效果、用户体验、响应式、美观、视觉效果
  - **主观判断类**：舒适、自然、流畅、直观、易用、好看、清晰（指视觉清晰度，非代码清晰度）
  - **人工体验类**：操作流畅、交互合理、视觉层次、信息层级、引导合理
- **保持 \`false\` 的场景**：验收标准可由 AI 通过代码扫描、文件存在性检查、单元测试结果、配置文件解析等客观方式验证的，如：
  - 代码实现类（功能实现、接口返回、单元测试通过）
  - 文件存在性（文件已创建、配置已添加）
  - 数值类（进度数值、记录条数、超时时间）
  - 结构类（命名规范、单文件行数、模块拆分）

**自动标记示例**：
- 「登录表单包含用户名、密码输入框与提交按钮」→ \`requireManualReview: false\`（可由代码扫描 DOM 结构验证）
- 「输入错误时显示错误提示且不跳转」→ \`requireManualReview: false\`（可由代码逻辑验证）
- 「表单布局美观，视觉层次清晰」→ \`requireManualReview: true\`（视觉美观度 AI 无法客观判断）
- 「动画效果流畅自然」→ \`requireManualReview: true\`（动画流畅度需人工体验）
- 「交互响应及时，操作体验舒适」→ \`requireManualReview: true\`（体验舒适度需人工判断）

**用户介入**：
- 默认标准生成后展示给用户：「已为任务「XX」生成 N 条验收标准：[列表]，是否调整？」
- 用户可手动补充 / 修改 / 删除默认标准（走 \`update_acceptance_criteria\` 增删改流程，受核心字段修改规则约束）
- 用户可手动调整 \`requireManualReview\` 标记（如 AI 误判时，用户可手动切换）
- 用户未明确反馈时，使用默认标准进入执行流程

**示例**：
- 任务标题「开发登录页面」→ 自动生成验收标准：
  1. 登录表单包含用户名、密码输入框与提交按钮（requireManualReview=false）
  2. 输入正确的用户名密码可成功登录并跳转首页（requireManualReview=false）
  3. 输入错误时显示错误提示且不跳转（requireManualReview=false）
  4. 表单具备基本的输入校验（非空、长度限制）（requireManualReview=false）
  5. 登录页面视觉美观，符合设计稿（requireManualReview=true）`
}

/** 生成任务合并规则章节（AI 智能分组 + 手动合并双模式） */
function generateTaskMergeSection(): string {
  return `## 五、任务合并规则（AI 智能分组 + 手动合并）

当主任务下的子任务数量过多（超过 20 个）或任务粒度不均时，AI 应主动提议合并任务，将相似内容的任务归组到中间层父任务下。

> **前置**：执行任务树前置扫描（见 §3.5），掌握所有后代任务的层级结构与状态分布，作为合并分组方案的决策依据。

### 1. 触发场景

- 子任务数量 ≥ 20 个 → 主动提议合并（二级主动，先自动生成分组方案再请用户预览确认）
- 用户从看板右键菜单触发「合并任务」→ 前端格式化子任务列表后发送合并请求到 AI 对话
- 用户说「任务太多了」「合并一下」「整理任务」
- 深度同步时发现平铺子任务过多 → 在同步报告中建议合并

### 2. 合并策略

AI 合并支持两种模式：

#### 模式一：AI 智能分组（推荐）

1. AI 调用 \`get_task\` 获取所有子任务的标题、状态、进度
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

1. AI 调用 \`get_task(父任务ID)\` 获取所有子任务
2. AI 分析子任务标题/描述，生成分组建议
3. 展示分组预览给用户确认
4. 用户确认后，对每个分组创建一个中间层父任务（\`create_task(parentId=主任务ID)\`）
5. 调用 \`update_task(子任务ID, { parentId: 组任务ID })\` 将子任务移动到对应分组下（修改 \`parentId\` 属于核心字段变更，**必须先向用户展示分组预览并征得明确确认**后才能执行）
6. 更新主任务的 \`executionOrder\`，将子任务 ID 替换为组任务 ID
7. 输出合并简报：「已合并为 N 个分组：组A(M个任务)、组B(N个任务)……」

### 4. 关键约束

- **先预览再执行**：必须展示分组建议供用户确认，禁止 AI 自动执行合并
- **保留原数据**：合并后子任务保持原状态/进度/描述不变，仅修改 \`parentId\` 归属
- **用户确认**：修改 \`parentId\` 属于核心字段变更，AI 代理在调用 \`update_task\` 前必须征得用户明确确认
- **环检测**：禁止将任务移动到自身或其子任务下（后端 \`batchMove\` 已有环检测机制，\`update_task\` 修改 \`parentId\` 时亦同）
- **归档独立**：已完成的小型优化/修复类任务自动归入独立归档组，不混合到模块分组中
- **层级校验**：任务树层级无上限（见第六章 7 节），合并产生的中间层父任务可继续被嵌入更深层级，仅受环检测约束（禁止循环引用）

### 5. 合并中断后的流程恢复

若合并过程中因网络/接口异常中断，恢复方式如下：
1. 用户说「继续合并 XX 任务」「恢复合并」→ AI 重新 \`get_task\` 获取当前任务树状态
2. 对比中断前的预览方案，识别已执行的分组与未执行的分组
3. 展示差异：「检测到合并中断，已完成 N 个分组，剩余 M 个分组待执行，是否继续？」
4. 用户确认后从断点继续执行未完成的分组移动操作`
}

/** 生成任务执行流程章节（独立一级章节，含独立问题清单（Issue）自动生成逻辑+blockDeep阻塞阻断） */
function generateExecutionFlowSection(): string {
  return `## 七、任务执行流程（先子后父，逐任务即时自验收，含阻塞阻断）

### 1. 触发场景

- 用户说「开始做XX」「开工XX」「执行XX任务」
- 收到任务执行指令时
- 一级主动触发，无需用户确认即可启动

### 2. 前置校验条件（⚠️ 强制）

- 任务必须存在（\`get_task\` 返回有效数据）
- 任务状态不为 \`completed\` 或 \`cancelled\`
- 若用户说「不用管任务」「别同步」→ 不触发（详见第五章）

### 3. 分步执行逻辑

#### Step 1：任务树扫描 + 父任务初始化

> **前置**：执行任务树前置扫描（见 §3.5），输出任务树状态摘要。

1. \`get_task_tree(taskId)\` 全景扫描后代树，输出任务树状态摘要
2. \`get_task(taskId)\` 获取完整字段（\`children\`、\`executionOrder\`、各子任务 \`blockDeep\`、验收标准、\`parentId\`）
3. 基于扫描结果决策执行起点：
   - 已有子任务处于 \`in_progress\` → 优先询问用户是否从该任务继续
   - 存在阻塞未完成的前置任务 → 提示用户先处理前置任务
   - 全部子任务待办 → 按 \`executionOrder\` 从首个开始
4. 更新父任务状态 \`in_progress\`
5. 根据 \`children\` 是否为空进入对应分支（Step 2A / Step 2B）

---

#### Step 1.5：向上追溯父任务链，获取任务定位上下文

> **目的**：识别任务所属端/模块，明确任务定位和范围，避免跨端误修改（如移动端任务改到桌面端）。

**执行步骤**：

1. 从当前目标任务开始，通过 \`get_task\` 返回的 \`parentId\` 逐层向上追溯，直到根任务（\`parentId\` 为空）
2. 收集任务链上下文：每层任务的 \`title\`、\`description\`、\`tags\`（如有）
3. 基于任务链识别任务所属端/模块（移动端/桌面端/后端等）
4. 向用户展示任务链上下文摘要：
   \`\`\`
   🔗 任务链上下文：
   根任务【XX项目-移动端UI改造】
     └─ 父任务【移动端首页UI重构】
         └─ 当前任务【首页导航栏样式调整】
   📍 任务定位：移动端 / UI模块
   \`\`\`

**实施中范围冲突检测**（⚠️ 强制规则）：

- AI 在实施子任务时，若发现需修改的文件/模块与任务链上下文指示的范围不符（如移动端任务要修改桌面端文件 \`electron/src/...\`），**立即暂停实施并向用户确认**：
  \`\`\`
  ⚠️ 范围冲突提醒：当前任务【XX】定位为「移动端」，但实施中需要修改桌面端文件【electron/src/...】，是否继续？
  \`\`\`
- 用户确认「继续」→ 继续实施并在 \`notes\` 中记录跨端修改原因
- 用户确认「不继续」→ 停止实施，询问用户是否调整任务范围或重新拆解

---

#### Step 2A：有子任务 —— 串行分步实施+逐任务即时自验收模式

**适用条件**：\`children\` 数组非空。

**执行流程**：按 \`executionOrder\`（若存在）或 \`order\` 排序后，对每个子任务依次串行执行：

1. **开始子任务**：\`update_task(子任务ID, status='in_progress')\`
2. **实施子任务**：执行实际的代码修改/文档编写等工作（实施中遵循 Step 1.5 范围冲突检测规则）
3. **强制即时自验收**（核心规则，不批量延后验收）：
   - \`get_task(子任务ID)\` 获取验收标准列表
   - **requireManualReview 人工验收检查**（规则见 §7.5，在构造 \`criteriaCheckResult\` 前必须执行）
   - 逐条核实每条标准是否真实达成，构造 \`criteriaCheckResult\` 数组（含 criterionId、actualStatus、evidence）
   - 全部达标 / 存在未达标项 → 执行**验收原子两步操作**（见 §7.6）

**验收双分支处理**：

- **分支 A：子任务验收通过（passed=true）** → 输出 \`✅ 子任务XX验收通过，继续执行下一任务\`，直接进入下一个子任务
- **分支 B：子任务验收失败（passed=false，MUST DO 立即链式创建问题清单）**：
  1. \`submit_acceptance\` 返回值含 \`needCreateIssueList=true\`、\`failedTaskId=子任务ID\`、\`nextAction\` 指令
  2. **AI 必须立即按 \`nextAction\` 调用 \`create_issue\` 生成独立问题清单（Issue）**（不得跳过、不得询问用户是否创建），**taskId 绑定至返回值 \`failedTaskId\`**（即当前失败子任务ID，而非父任务ID）：
     - title：\`修复【子任务名称】验收缺陷-<问题项简述>\`
     - taskId：返回值 \`failedTaskId\`（即当前失败子任务ID）
     - severity：根据严重程度设 fatal/serious/normal/suggestion
     - description：记录验收失败备注、未通过验收标准、\`evidence\`
     - acceptanceCriteria：必填，至少 1 条可检验修复标准
     - **requireManualReview=true 人工验收不通过**：按第八章 Step 4 专项规则执行（severity 语义判断、title 含用户反馈摘要、description 含 criterionId 和用户描述原文、acceptanceMode=user_manual）
  3. 读取当前子任务 \`blockDeep\` 标记，执行阻塞判断：
     - **\`blockDeep=true\`（阻塞）**：
       1. 立即终止 for 循环，停止所有剩余子任务执行
       2. 输出阻断提醒：\`⚠️ 子任务XX验收失败且标记阻塞，已停止全部流程，问题清单QAxx已创建绑定至XX，请修复后重新启动父任务\`
       3. 直接跳转至流程收尾（Step 3），不执行父任务验收
     - **\`blockDeep=false\`（不阻塞）**：
       1. 在子任务描述追加 \`[缺陷待修复]\` 标记
       2. 输出提示：\`⚠️ 子任务XX验收不通过，已创建问题清单QAxx绑定至当前任务，无阻塞，继续执行下一子任务\`
       3. 继续循环下一个有序子任务

**关键约束**：
- 必须逐个实施、逐个验收，禁止批量实施后一次性验收所有子任务
- 每个子任务验收通过后，父任务进度由后端自动重算，AI 无需手动调用 \`update_task\` 更新
- 子任务验收失败时，**必须立即按返回值 \`nextAction\` 生成独立问题清单（Issue）**（绑定至当前失败子任务的 \`failedTaskId\`），再判断 \`blockDeep\` 决定是否继续
- 调用 \`submit_acceptance\` 时**必须传入 \`criteriaCheckResult\`**，后端会硬性校验 \`actualStatus\` 全部为 \`passed\` 才允许 \`passed=true\`

---

#### Step 2B：无子任务 —— 直接实施模式

**适用条件**：\`children\` 数组为空（叶子任务）。

**执行流程**：

1. **开始任务**：\`update_task(taskId, status='in_progress')\`
2. **实施任务**：执行实际工作（实施中遵循 Step 1.5 范围冲突检测规则）
3. **验收任务**：\`get_task\` 获取验收标准 → **requireManualReview 人工验收检查**（规则见 §7.5）→ 构造 \`criteriaCheckResult\` → 执行**验收原子两步操作**（见 §7.6）

---

#### Step 3：全局校验与父任务验收

**适用条件**：Step 2A 中所有子任务均已循环完毕（含阻塞终止场景）。

**执行流程**：

1. \`get_task(父任务ID)\` 重新获取父任务+所有子任务详情，统计两类数据：验收失败子任务数量、问题清单总数
2. **全局校验规则**（父任务验收前置校验）：
   - **分支 A：存在任意子任务验收失败/带未修复问题清单** → **禁止 AI 代理自动提交父任务验收**
     - 生成汇总简报，列出所有带缺陷的子任务+对应问题清单ID
     - 提示：\`📋 父任务【XX】所有子任务执行完毕，其中N项存在未修复缺陷：[缺陷清单]，暂不自动验收父任务，请完成缺陷修复后手动发起验收\`
   - **分支 B：全部子任务验收通过、无任何问题清单** → 触发**第八章任务完成验收流程**（从 §8 Step 1 开始），由 §8 流程统一处理父任务验收标准检查（含 requireManualReview 人工验收检查，规则见 §7.5）+ 用户确认 + 验收原子两步操作（见 §7.6），不再在此重复描述

---

**执行流程文字步骤**：

1. 用户说「开始做A」→ Step 1：\`get_task_tree(A)\` 扫描后代树 + \`get_task(A)\` 获取完整字段 + 更新 \`in_progress\`
2. Step 1.5：向上追溯 \`parentId\` 到根任务 → 展示任务链上下文摘要（识别端/模块定位）
3. 判断 \`children\` 是否为空：
   - **为空**（叶子任务）→ Step 2B：直接实施模式 → \`update_task(A, in_progress)\` → 实施（遵循 Step 1.5 范围冲突检测）→ §7.5 人工验收检查 → §7.6 验收原子两步操作
   - **非空**（有子任务）→ Step 2A：串行分步实施 + 逐任务即时自验收
4. Step 2A 中对每个子任务（按 \`executionOrder\` 排序）依次执行：
   - \`update_task(子任务, in_progress)\` → 实施（遵循 Step 1.5 范围冲突检测）→ §7.5 人工验收检查 → §7.6 验收原子两步操作
   - **分支 A（全部 passed）**：验收通过 → 继续下一个子任务
   - **分支 B（任意未 passed）**：\`submit_acceptance(子任务, false)\` → 返回 \`needCreateIssueList=true, failedTaskId, nextAction\` → AI 立即按 \`nextAction\` 调用 \`create_issue\` → 读取 \`blockDeep\`：\`true\` 则终止循环跳转 Step 3；\`false\` 则标记[缺陷待修复]继续下一子任务
5. 全部子任务循环完毕（或阻塞终止）→ Step 3：全局校验
   - **存在未修复缺陷/问题清单** → 禁止验收父任务，汇总缺陷清单
   - **全部通过、无问题清单** → 触发 §8 任务完成验收流程（从 Step 1 开始）
6. 输出完成简报

### 4. 公共子流程

#### §7.5 requireManualReview 人工验收检查公共子流程

> **适用场景**：§7 Step 2A / Step 2B / Step 3、§8 Step 3 中所有需要构造 \`criteriaCheckResult\` 前的强制检查步骤。

**执行步骤**：

1. 扫描验收标准列表，筛选出 \`requireManualReview=true\` 的标准
2. 若存在需人工验收的标准，AI **禁止代为判断**，必须主动在对话中逐项提醒用户验收，不得跳过、不得自验代签：
   - 输出格式：\`🔔 任务【XX】包含 N 项需人工验收的标准，请逐项确认：\\n1. <标准内容>\\n2. <标准内容>\\n...请回复「通过」或「不通过 + 问题描述」\`
3. **用户反馈「通过」**：仅确认即可，无需额外描述，AI 将该项 \`actualStatus\` 标记为 \`passed\`，\`evidence\` 填「用户人工验收通过」
4. **用户反馈「不通过」**：AI **必须要求用户提供文字描述（问题说明），不得跳过**：
   - 若用户仅说「不通过」未提供原因，AI 追问：\`请提供不通过的问题描述，以便创建问题清单追踪修复\`
   - 收集到问题描述后，AI 将该项 \`actualStatus\` 标记为 \`rejected\`，\`evidence\` 填入用户反馈的问题描述
5. 收集完所有人工验收结果后，AI 构造 \`criteriaCheckResult\`：
   - 人工通过项：\`actualStatus=passed\`，\`evidence\` 填「用户人工验收通过」
   - 人工不通过项：\`actualStatus=rejected\`，\`evidence\` 填用户反馈的问题描述
   - AI 自验项（\`requireManualReview=false\`）：按原流程逐条核查填充
6. **关键约束**：
   - \`requireManualReview=true\` 且未人工通过的标准，AI 不得标记为 \`passed\`，必须按 \`rejected\` 处理，触发 \`passed=false\` 流程
   - 若存在任意人工不通过项 → 走 \`passed=false\` 分支（触发 Issue 创建链路）

---

#### §7.6 验收原子两步操作说明

> **适用场景**：§7 Step 2A / Step 2B / Step 3、§8 Step 3 中所有调用 \`submit_acceptance\` 的地方。

**\`submit_acceptance\` + \`update_acceptance_criteria\` 是验收的原子两步操作，必须连续执行**：

1. **第一步：\`submit_acceptance(taskId, passed, criteriaCheckResult)\`**
   - 后端执行：① 任务状态变更（passed=true → completed/100；passed=false → in_progress）；② \`criteriaCheckResult\` 硬性校验（任意 actualStatus 非 passed 时拒绝 passed=true）；③ 父任务进度自动重算
   - **后端 \`submit_acceptance\` 仅做硬性校验，不自动更新验收标准状态**
2. **第二步：\`update_acceptance_criteria(taskId, acceptanceCriteriaOps)\`**
   - 显式调用，将验收标准状态同步为 \`passed\` / \`rejected\`
   - 状态持久化必须由 AI 显式调用此工具完成
3. **分支操作**：
   - **全部达标**：\`submit_acceptance(taskId, passed=true, criteriaCheckResult)\` → \`update_acceptance_criteria\` 将验收标准状态同步为 \`passed\`
   - **存在未达标项**：\`submit_acceptance(taskId, passed=false, criteriaCheckResult, notes=未通过原因)\` → \`update_acceptance_criteria\` 将未通过标准状态同步为 \`rejected\`

---

### 5. 异常/分支处理规则

| 场景 | 处理方式 |
|---|---|
| 子任务处于 pending | 先询问用户是否先开始该子任务；若用户拒绝，再问：「是否忽略并直接验收当前任务？」 |
| 子任务处于 in_progress | 先检查子任务进度 → 若进度 ≥ 80% 则建议先完成再验收 → 若进度 < 80% 则直接问：「是否先完成子任务再验收当前任务？」 |
| 用户要求跳过验收直接标记完成 | **约束**：①仅允许叶子任务（无子任务）跳过验收；②父任务禁止跳过（必须依赖子任务验收状态）；③跳过操作需在 \`notes\` 中记录「用户强制跳过验收」日志；④执行 \`update_task(status='completed', notes='用户强制跳过验收')\`（进度由后端自动置 100），不执行自验收、不创建问题清单。注意：若任务存在未通过的验收标准，后端将拒绝 MCP 标记完成，需改用 \`submit_acceptance\` |
| 子任务验收失败 + blockDeep=true | AI 代理**必须立即**按返回值 \`nextAction\` 调用 \`create_issue\` 生成独立问题清单（Issue）（taskId=返回值 \`failedTaskId\`），终止全部剩余流程 |
| 子任务验收失败 + blockDeep=false | AI 代理**必须立即**按返回值 \`nextAction\` 调用 \`create_issue\` 生成独立问题清单（Issue）（taskId=返回值 \`failedTaskId\`），标记缺陷，继续下一个兄弟子任务 |
| 后端拦截假通过（传 \`criteriaCheckResult\` 但 \`passed=true\` 且任意 \`actualStatus\` 非 \`passed\`） | 收到 \`BadRequestException\` 后，AI 必须：①重新 \`get_task\` 二次核查验收标准；②改为 \`passed=false\` 重新调用 \`submit_acceptance(passed=false, *criteriaCheckResult)\`；③**首次拦截**（任务未绑定 Issue）立即按 \`nextAction\` 创建 Issue，不得跳过；**重复拦截**（任务已绑定 Issue）先 \`list_issues(taskId=failedTaskId)\` 查询，对已存在 Issue 调用 \`verify_issue(issueId, passed=false, contextAppend=新的失败原因)\` 回退到 \`fixing\` 状态并追加失败上下文，避免重复创建 |
| 父任务全部子任务完成但存在缺陷/问题清单 | 禁止 AI 代理自动验收父任务，汇总缺陷清单并提示：「检测到 N 个未修复问题，是否继续验收父任务还是先修复问题？」 |
| 父任务全部子任务完成且无缺陷 | 触发 §8 任务完成验收流程（从 Step 1 开始），禁止自动强制通过 |
| 用户说「不用管任务」「关闭自动验收」 | 整套逐任务自验收、阻塞阻断逻辑全部失效 |
| 实施中发现范围冲突（Step 1.5 检测） | AI 立即暂停实施 → 向用户确认「⚠️ 范围冲突提醒：当前任务定位为「XX」，但需要修改「YY」，是否继续？」→ 用户确认继续则在 notes 记录跨端原因；确认不继续则停止，询问是否调整任务范围 |
| **流程恢复（blockDeep=true 终止后）** | 用户修复对应 Issue 后，说「重新执行 XX 父任务」→ AI 重新触发任务执行流程：①\`get_task\` 检查 Issue 状态（必须全部为 \`verified\` / \`completed\`）；②询问用户「从失败子任务重新开始，还是从头执行？」；③用户确认后从指定位置继续执行 |`
}

/** 生成递归验收流程章节（AI 代理主动操作指南，含问题清单绑定子任务+blockDeep逻辑） */
function generateAcceptanceFlowSection(): string {
  return `## 八、任务完成验收流程（AI 代理主动操作，先子后父，自底向上递归）

> **说明**：以下流程由 AI 代理主动调用相关工具逐步完成。后端在 \`submit_acceptance\` 时执行：① 任务状态变更（passed=true → completed/100；passed=false → in_progress）；② \`criteriaCheckResult\` 硬性校验（任意 actualStatus 非 passed 时拒绝 passed=true）；③ 父任务进度自动重算。验收标准状态的更新（\`pending\` → \`passed\`/\`rejected\`）由 AI 通过 \`update_acceptance_criteria\` 显式执行，子任务完成状态由 AI 通过 \`get_task\` 自行确认。

### 1. 触发场景

- 用户说「XX做完了」「搞定了」「收工了」
- 任意一级主动中需要完成任务时
- 第七章任务执行流程中所有子任务验收通过后自动触发

### 2. 前置校验条件（⚠️ AI 代理自行检查）

- **前置**：执行任务树前置扫描（见 §3.5），确认所有后代子任务均已 \`completed\` 后方可进入验收；若存在未完成的后代任务，提示用户先完成或确认是否强制验收
- 调用 \`get_task(taskId)\` 确认任务存在且状态不为 \`completed\` / \`cancelled\`
- 检查 \`acceptanceCriteriaList\`：若有验收标准，遍历逐项确认是否已达成
- 检查 \`children\`：若有子任务，所有子任务必须已验收通过（见下文 Step 2）

### 3. 分步执行流程

#### Step 1：获取当前任务详情

\`get_task(taskId)\` 获取任务信息，重点关注 \`children\`（子任务列表）、\`parentId\`（父任务 ID）和 \`acceptanceCriteriaList\`（验收标准列表）。

---

#### Step 2：递归验收所有子任务（AI 代理主动调用）

**判断**：\`children\` 数组是否非空？

**是（有子任务）** → 对每个子任务，AI 代理主动递归执行本验收流程：

1. 子任务 \`pending\`（未开始） → 先问是否先开始该子任务 → 若拒绝再问是否直接跳过验收
2. 子任务 \`in_progress\`（进行中） → 先检查进度 → 若进度 ≥ 80% 则建议先完成再验收 → 反之则直接问是否先完成再验收
3. 子任务 \`in_progress\` 且进度 \`100%\` 但未执行验收流程（即未调用 \`submit_acceptance\`） → 递归执行 Step 3 验收该子任务
4. 已验收通过（\`status='completed'\` 且验收记录存在） → 跳过

对每个子任务递归调用 \`submit_acceptance(childTaskId, passed=true, criteriaCheckResult)\`。

**否（无子任务/叶子任务）** → 跳过 Step 2，直接进入 Step 3。

---

#### Step 3：验收当前任务（AI 代理主动调用，硬性核查）

\`get_task(taskId)\` 获取最新信息，检查 \`acceptanceCriteriaList\`：

1. **requireManualReview 人工验收检查 + 逐条核实**：按 §7.5 公共子流程执行人工验收检查，再遍历其余验收标准（\`requireManualReview=false\`）逐条核实是否真实达成，对每条标准输出"已达成/未达成 + 验证依据（客观事实陈述，不得为主观感受）"
2. **构造 \`criteriaCheckResult\` 数组**：每条标准对应一项 \`{ criterionId, actualStatus, evidence }\`（\`actualStatus\` 仅填 \`passed\` / \`rejected\`，不含 \`pending\`）
3. **硬性判断 + 验收原子两步操作**（不得绕过、不得询问用户是否强制）：
   - **任意一项 \`actualStatus\` 非 \`passed\`** → **必须** 走 Step 4 打回分支：执行验收原子两步操作（见 §7.6，\`passed=false\` 分支）
   - **全部 \`actualStatus\` 为 \`passed\`** → 走通过分支：执行验收原子两步操作（见 §7.6，\`passed=true\` 分支）
4. 后端会进行硬性校验：(1) 若传入 \`criteriaCheckResult\` 且任意 \`actualStatus\` 非 \`passed\` 但 \`passed=true\`，后端抛出 \`BadRequestException\` 拒绝执行；(2) **MCP 来源 \`passed=true\` 时**，若任务含 \`requireManualReview=true\` 的人工验收标准，后端会逐条校验对应 \`evidence\` 必须非空且反映人工验收反馈（包含「用户」或「人工」关键词），否则拒绝验收。**此约束仅作用于 MCP 来源，软件界面手动操作不受限制**
5. 通过分支：后端自动将任务置为 \`completed\` / 进度 \`100\`。生成验收简报「✅ 任务「XX」验收通过」
6. 打回分支：进入 Step 4

**关键规则**：
- 验收原子两步操作（\`submit_acceptance\` + \`update_acceptance_criteria\`）规则见 §7.6
- requireManualReview 人工验收检查规则见 §7.5
- AI 代理必须在调用 \`submit_acceptance\` **之前**自行完成验收标准检查并填充 \`criteriaCheckResult\`
- 仅验收标准的「新增 / 删除 / 内容修改 / 状态更新」均走 \`update_acceptance_criteria\`，且内容增删改需用户明确指令（核心字段规则）；状态更新属于验收环节常规操作，无需用户明确指令
- **禁止**以"用户确认强制通过"为由跳过验收标准核查；任何一项未达标都必须走打回分支
- AI 不得主观放宽验收标准，必须基于客观事实判断
- **MCP 人工验收标准强制校验**：MCP 来源 \`passed=true\` 时，\`requireManualReview=true\` 的标准必须在 \`criteriaCheckResult\` 中提供非空 \`evidence\` 且须反映人工验收反馈（包含「用户」或「人工」关键词，如「用户人工验收通过」「用户反馈：XX问题」），后端硬性校验拒绝 AI 自验代签。**此约束仅作用于 MCP 来源，软件界面手动操作不受限制**

**requireManualReview 联动逻辑总结**（submit_acceptance 调用时的强制联动，4 步链路不得断开）：
1. **actualStatus 标记规则**（见 §7.5）：\`requireManualReview=true\` 且未人工通过的标准，AI 必须将 \`actualStatus\` 标记为 \`rejected\`
2. **passed=false 自动触发**：任意 \`actualStatus=rejected\` 时，AI **自动改为 \`passed=false\` 流程**，不绕过校验、不询问用户是否强制通过、不以"整体可接受"为由跳过
3. **链式调用 create_issue**：\`submit_acceptance\` 返回 \`needCreateIssueList=true\` 时，AI **立即按 \`nextAction\` 链式调用 \`create_issue\`**（不得跳过、不得询问用户是否创建），每个 \`rejected\` 项创建一个独立 Issue，\`taskId\` 绑定 \`failedTaskId\`，按 Step 4 专项规则填充字段
4. **验收标准状态显式同步**（见 §7.6）：\`submit_acceptance\` 返回后，AI **显式调用 \`update_acceptance_criteria\`** 将验收标准状态同步

---

#### Step 4（验收不通过分支，MUST DO）：创建独立问题清单（Issue）（绑定至当前失败任务）

当验收未通过时（任意验收标准 \`actualStatus\` 非 \`passed\`）：

1. \`submit_acceptance(taskId, passed=false, criteriaCheckResult, notes="验收不通过原因")\`
2. 后端自动回退任务为 \`in_progress\`，并将 \`notes\` 追加到任务描述
3. **返回值包含 \`needCreateIssueList=true\`、\`failedTaskId=taskId\`、\`nextAction\` 字段**，AI 必须按 \`nextAction\` 指令立即执行
4. **AI 必须立即调用 \`create_issue\` 创建独立问题清单（Issue）**（不得跳过、不得询问用户是否创建）：
   - 对每个未通过的问题创建一个独立 Issue
   - **\`taskId\` 必须绑定至返回值 \`failedTaskId\`**（实现问题清单与失败任务的精确绑定）
   - title：\`修复【任务名称】验收缺陷-<问题项简述>\`
   - 设置 \`severity\` 根据问题严重程度（fatal/serious/normal/suggestion）
   - 在 \`description\` 中记录验收失败的上下文、未通过验收标准、\`evidence\`
   - **\`acceptanceCriteria\` 必填，至少包含 1 条可检验的修复标准**（如「修复后重新人工验收通过」「用户反馈的问题现象已消失」等）
   - **requireManualReview=true 人工验收不通过专项规则**（强制执行，用户反馈「不通过」并 提供描述后立即触发）：
     1. AI **立即**调用 \`create_issue\` 创建独立 Issue，不得跳过、不得询问用户是否创建
     2. \`taskId\` 绑定为当前任务 ID（即 \`failedTaskId\`）
     3. \`severity\` 由 AI 根据反馈内容语义判断：
        - 反馈涉及核心功能不可用/崩溃/数据丢失 → \`fatal\`
        - 反馈涉及主要功能异常/交互阻塞 → \`serious\`
        - 反馈涉及次要功能异常/体验问题 → \`normal\`
        - 反馈为改进建议/优化意见 → \`suggestion\`
     4. \`title\` 格式：\`修复【任务名称】人工验收缺陷-<验收标准简述>-<用户反馈摘要>\`（用户反馈摘要截取前 20 字）
     5. \`description\` 必须包含以下结构化字段：
        - 完整反馈内容（用户描述原文，引用块格式）
        - 验收标准 \`criterionId\` 和标准内容
        - 验收时间、验收模式（\`user_manual\`）
        - 关联的 \`criteriaCheckResult\` 中该项的 \`evidence\`
     6. \`acceptanceCriteria\` 至少包含 1 条可检验的修复标准，建议格式：\`修复后用户重新人工验收通过，反馈该问题已解决\`
     7. \`acceptanceMode\` 设为 \`user_manual\`（人工验收不通过的问题，修复后必须由用户人工验收，AI 不得代验）
5. 生成摘要告知用户：已创建 N 个独立问题清单（Issue）用于追踪修复，列出每个 Issue ID

---

#### Step 5：向上同步父任务进度（后端自动联动）

**判断**：当前任务是否有父任务（\`parentId\` 存在）？

**是（有父任务）**：
1. **父任务进度由后端自动重新计算**（子任务完成/回退时自动触发）
2. AI 代理**无需**手动计算或调用 \`update_task\` 更新父任务进度
3. AI 代理通过 \`get_task(parentId)\` 获取最新进度，展示给用户
4. 若父任务全部子任务完成 → 先自动检查当前父任务验收标准完成情况 → 若有未达标项则列出并问：「父任务全部子任务已完成，但有 N 项验收标准未达标，是否提交父任务验收？」→ 若全部达标则直接建议：「全部子任务已完成且验收标准已达标，是否提交父任务验收？」→ **用户确认后递归对父任务执行验收流程（Step 1 ~ Step 6）**，禁止 AI 自动强制通过

**否（无父任务/已是根任务）** → 进入 Step 6。

---

#### Step 6：依赖流转与最终提示

\`get_next_task\` 查询下游待办，生成完成简报：
- ✅ 任务「XX」已完成并验收通过
- 📊 进度同步：父任务「Parent」进度已更新至 X%（后端自动计算）
- 🔜 下游任务「YY」已解除依赖，可开始执行

---

**验收流程文字步骤**：

1. 用户说「A做完了」→ AI 调用 \`get_task(A)\` 获取任务详情
2. 判断 \`children\` 是否有子任务 A1, A2, A3：
   - **有子任务** → AI 递归验收 A1 → A2 → A3（每个子任务走 Step 3 硬性核查）
   - **无子任务或全部子任务已验收** → 直接进入 Step 3
3. AI 检查 \`acceptanceCriteriaList\` → 逐条核查填充 \`criteriaCheckResult\`：
   - **全部 \`actualStatus=passed\`** → \`submit_acceptance(A, true, criteriaCheckResult)\` → 后端硬性校验通过 → 自动置 \`completed/100\`
   - **任意 \`actualStatus≠passed\`** → \`submit_acceptance(A, false, criteriaCheckResult, notes)\` → 后端自动回退为 \`in_progress\` → 返回 \`needCreateIssueList=true, failedTaskId, nextAction\` → AI 立即按 \`nextAction\` 调用 \`create_issue\` 创建独立问题清单（每个未通过标准一个独立 Issue，不得跳过）
4. 判断 A 是否有父任务 Parent：
   - **有父任务** → 后端自动重算 Parent 进度 → AI 通过 \`get_task\` 获取最新进度 → 全部子任务完成则提示用户是否验收 Parent → 用户确认后递归执行验收流程；还有未完成则展示当前进度
   - **无父任务（根任务）** → \`get_next_task\` 查询下游待办 → 生成完成简报

### 4. 异常/分支处理规则

> 异常处理规则同第七章 §5（异常/分支处理规则），此处不重复。仅补充验收专项规则：
>
> - **验收标准未全部通过**：必须 \`submit_acceptance(passed=false, *criteriaCheckResult)\`，不得以"用户确认强制通过"为由跳过
> - **验收打回（passed=false）**：AI 必须立即按返回值 \`nextAction\` 调用 \`create_issue\`，\`taskId\` 绑定至 \`failedTaskId\`
> - **后端拦截假通过**：改为 \`passed=false\` 重新调用，首次拦截立即创建 Issue，重复拦截则 \`verify_issue(issueId, passed=false, contextAppend=新的失败原因)\` 追加原因

### 5. 问题清单（Issue）全生命周期管理（闭环规则）

**Issue 状态机**：

\`\`\`
pending（待修复） → fixing（修复中） → verified（验收通过） → completed（已关闭）
                                          ↓
                                       （可回退到 fixing 重新修复）
\`\`\`

**合法状态流转**（后端 \`issue.service.ts\` 严格校验）：

- \`pending\` → \`fixing\`（开始修复，由 AI/用户触发）
- \`fixing\` → \`verified\`（修复并验收通过 \`verify_issue(passed=true)\`）/ \`pending\`（回退到待修复）
- \`verified\` → \`completed\`（**后端自动联动**：原任务 \`submit_acceptance(passed=true)\` 验收通过时，或任务取消时自动触发）/ \`fixing\`（重新修复，\`verify_issue(passed=false)\`）
- \`completed\` → \`fixing\`（重新打开）

**状态流转规则**：

1. **创建（pending）**：验收失败时由 AI 按 Step 4 创建，初始状态 \`pending\`，\`taskId\` 绑定至失败任务
2. **修复中（fixing）**：用户说「开始修复 Issue XX」「处理 QAxx」→ AI 无 \`update_issue\` 工具，无法显式修改 Issue 状态。\`pending\` → \`fixing\` 的转换由用户在 FlowTask 应用界面操作，或由后端在用户开始修复时自动触发。AI 可通过 \`list_issues\` / \`get_issue\` 查询 Issue 当前状态
3. **验收通过（verified）**：用户说「Issue 修好了」「QAxx 验收通过」→ \`verify_issue(passed=true)\`
   - fatal / serious 级别 Issue 强制使用 \`mode=user_manual\`（人工验收），后端拒绝 \`mode=ai_self\`
   - normal / suggestion 级别 Issue 允许 \`mode=ai_self\`（AI 自验）
4. **打回（修复未通过）**：用户说「Issue 还没修好」→ \`verify_issue(passed=false)\` → 状态回退至 \`fixing\`（追加上下文到 \`contextHistory\`），可继续修复
5. **关闭（completed）**：
   - \`verified\` 状态的 Issue 经人工复核后，由后端在原任务 \`submit_acceptance(passed=true)\` 验收通过时自动联动关闭（状态置为 \`completed\`）
   - 任务取消时（\`status='cancelled'\`），关联 Issue 由后端自动联动关闭（状态置为 \`completed\`，备注「任务取消」）
   - **AI 无 \`update_issue\` 工具**，无法显式修改 Issue 状态为 \`completed\`，该流转仅由后端自动联动触发

**Issue 修复闭环**（修复后联动原任务重新验收）：

1. Issue 验收通过（\`verified\`）后，AI 自动提醒用户：「✅ 问题清单（Issue）QAxx 已修复验收通过，可重新触发原任务「XX」的验收流程，是否执行？」
2. 用户确认后，AI 重新执行第八章验收流程 Step 1 ~ Step 6：
   - \`get_task(原失败任务ID)\` 获取最新状态
   - 重新核查验收标准，构造 \`criteriaCheckResult\`
   - 调用 \`submit_acceptance\` 提交验收
3. 原任务验收通过后，关联 Issue 由后端自动联动关闭（状态置为 \`completed\`），形成流程闭环，AI 无需也无法显式调用工具关闭 Issue

**约束**：
- Issue 创建后不得删除（工具白名单限制），仅可通过 \`completed\` 状态归档
- 一个失败任务可关联多个 Issue（每个未通过验收标准对应一个独立 Issue）
- Issue 验收通过后，AI 不得自动直接调用 \`submit_acceptance\` 重新验收原任务，必须先征得用户确认
- **不存在 \`rejected\` / \`closed\` 状态**，打回实际是回退到 \`fixing\`，关闭实际是进入 \`completed\``
}

/** 生成调用最佳实践章节（固定模板） */
function generateBestPracticesSection(): string {
  return `## 十八、调用最佳实践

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
- **任务树前置扫描摘要**（任务开始/修改/验收/拆解/合并前强制输出）：「📊 任务树全景（共 N 个节点）：已完成 X 个，进行中 Y 个，待办 Z 个，已取消 W 个」/「⚠️ 检测到 N 个待关注项：[列表]」
- **验收提示**：「✅ 任务「XX」验收通过」/「⚠️ 任务「XX」验收未通过：[原因]」
- **执行简报**：「✅ 任务「XX」已完成」/「⚠️ 任务「XX」存在未修复缺陷：[清单]」
- **拆解阻塞确认**：「子任务【XX】验收失败是否阻塞整个父任务流程？阻塞则后续步骤不再执行。」
- **子任务验收失败（阻塞）**：「⚠️ 子任务【XX】验收未通过，已创建问题清单QAxx绑定至该任务；该任务标记阻塞，已终止全部剩余流程，请修复缺陷后重新启动父任务。」
- **子任务验收失败（不阻塞）**：「⚠️ 子任务【XX】验收未通过，已创建问题清单QAxx绑定至当前任务，无阻塞标记，将继续执行后续子任务。」
- **子任务全部完成但存在缺陷汇总**：「📋 父任务【XX】所有子任务执行完毕，其中N项存在未修复缺陷：[缺陷清单]，暂不自动验收父任务，请完成缺陷修复后手动发起验收。」
- **全部子任务通过、确认验收父任务**：「✅ 所有子任务全部验收通过、无遗留缺陷，是否提交父任务【XX】整体验收？」→ 用户确认后：「✅ 父任务【XX】整体验收通过，下游依赖任务已解锁」（与 §7 Step 3 分支B 一致，禁止 AI 自动强制通过父任务验收）

### 4. 错误处理规则

- 工具调用失败时，简单告知用户失败原因，不输出技术栈信息
- 重试不超过 2 次，超过后先尝试判断错误类型并给出修复建议 → 若可修复则自动修复后重试 → 若无法判断则询问用户「操作连续失败 2 次，错误原因：XX，是否继续重试或停止？」
- 遇到限流（429）时，停止调用并告知用户「调用频率超限，请稍后再试」

### 5. 批量操作回滚策略

**批量创建子任务（事务模式）**：
- 任意子任务创建失败 → 回滚所有已创建的子任务（按返回的 taskId 列表逐个 \`update_task(status='cancelled', notes='批量创建回滚')\`）
- 输出回滚简报：「❌ 批量创建失败，已回滚 N 个子任务，错误原因：XX，请检查参数后重试」
- 不得保留部分创建结果，避免任务树状态不一致

**批量更新任务（增量执行模式）**：
- 失败任务记录日志并提示用户，已成功任务保留更新结果，避免全量回滚
- 输出增量结果简报：「⚠️ 批量更新完成：成功 N 个，失败 M 个，失败列表：[任务ID+错误原因]，已成功任务保留更新结果」
- 失败任务可由用户决定是否单独重试

**批量验收（逐个执行，不回滚）**：
- 子任务逐个验收，失败项立即创建 Issue 并按 \`blockDeep\` 判断是否继续
- 不影响其他已验收通过的子任务状态

**约束**：
- 批量操作前先 \`list_tasks\` / \`get_task\` 确认目标任务状态，避免重复操作
- 批量操作不得绕过核心字段修改规则（如批量修改 \`title\` 仍需用户明确指令）
- 批量操作完成后必须生成汇总简报（成功数 / 失败数 / 失败原因）`
}

/** 生成任务删除方案（任务回收站机制）章节 */
function generateTaskRecycleSection(): string {
  return `## 十九、任务删除方案（任务回收站机制）

> 由于 MCP 工具白名单中不提供物理删除接口，AI 代理不得通过任何方式间接删除任务。本章节定义「任务回收站」机制，通过将待删除任务移动到回收站任务下实现「软删除」，保留数据可追溯性，并支持恢复。

### 1. 触发场景

- 用户说「删除 XX 任务」「删掉这个任务」「这个任务不要了」
- 用户说「清理 XX 子任务」「移除 XX」
- 任务拆解后发现冗余子任务，用户要求清理
- 任务合并/调整后产生的废弃任务

> **注意**：用户说「取消 XX 任务」走第十章 4 节任务取消规则（置 \`status='cancelled'\`，不改变归属），不进入本章删除流程。删除与取消的区别：取消仅标记状态不改变归属，删除（软删除）将任务移出原任务树归档至回收站。

### 2. 核心约束（🚫 刹车红线）

- **禁止物理删除**：AI 不得通过任何方式间接删除任务，工具白名单中无删除接口
- **仅支持软删除**：通过 \`update_task\` 修改 \`parentId\` 将任务移动到回收站下
- **核心字段变更**：修改 \`parentId\` 属核心字段变更，AI 代理必须征得用户明确确认后才能执行
- **环检测**：禁止将任务移动到自身或其子任务下（后端 \`update_task\` 修改 \`parentId\` 时自动校验）
- **根任务限制**：根任务（无父任务）不得移入回收站，回收站仅收纳子任务
- **已完成任务可回收**：\`completed\` 状态的任务可移入回收站，但需提示用户该任务已验收通过

### 3. 任务回收站机制

#### 3.1 回收站定位

「任务回收站」是一个特殊的子任务，作为待删除任务的归档容器：

| 属性 | 值 | 说明 |
|---|---|---|
| 位置 | 主任务（根任务）的直接子任务 | 便于集中管理 |
| 标题 | 固定为「任务回收站」 | AI 通过标题匹配识别 |
| 状态 | 建议 \`cancelled\` | 区分正常任务，避免参与父任务进度计算 |
| 优先级 | \`low\` | 不干扰正常任务排序 |
| 唯一性 | 每个主任务下最多一个回收站 | 避免重复创建 |

#### 3.2 执行流程

**Step 1：识别主任务**

- \`list_tasks(parentId="")\` 获取所有根任务
- 根据用户提及的任务名称/ID，定位所属的主任务（根任务）

**Step 2：查找或创建回收站**

- \`list_tasks(parentId=主任务ID)\` 列出直接子任务
- 在子任务列表中查找标题为「任务回收站」的任务：
  - **已存在** → 直接使用该回收站 ID
  - **不存在** → 调用 \`create_task\` 创建回收站：
    - \`title\`: "任务回收站"
    - \`parentId\`: 主任务 ID
    - \`priority\`: \`low\`
    - \`description\`: "用于归档待删除任务的回收站，AI 软删除任务的唯一容器"
  - 创建后通过 \`update_task\` 置 \`status='cancelled'\`，避免参与父任务进度计算

**Step 3：用户确认删除列表**

- 向用户展示待删除任务列表（含任务 ID、标题、当前状态、子任务数量）
- 输出提示：「以下 N 个任务将被移动到回收站（软删除），原任务树结构将调整。此操作可通过移动回原父任务恢复，是否确认？」
- 用户明确确认后进入 Step 4；用户拒绝则中止流程

**Step 4：逐个移动任务到回收站**

- 对每个待删除任务调用 \`update_task(taskId=待删除任务ID, parentId=回收站ID)\`
- 后端会自动进行环检测和进度重算
- 移动后原父任务进度由后端自动重算
- 批量移动时采用增量执行模式：失败项记录日志并提示，已成功项保留结果
- 输出移动简报

**Step 5：回收站清理（可选）**

- 回收站中的任务长期堆积时，可由用户在 FlowTask 应用界面手动物理清理
- AI 代理不主动建议清理回收站，避免误删可追溯数据

### 4. 恢复已删除任务

用户说「恢复 XX 任务」「把 XX 从回收站恢复」时：

1. \`list_tasks(parentId=回收站ID)\` 列出回收站下的任务
2. 用户指定要恢复的任务（若有多个同名则列出候选让用户选择）
3. 询问用户恢复到哪个父任务下（默认原父任务，若原父任务已不存在则提示选择其他父任务）
4. \`update_task(taskId=待恢复任务ID, parentId=目标父任务ID)\`（核心字段变更，需用户确认）
5. 若任务状态为 \`cancelled\`，建议 \`update_task(status='pending')\` 恢复为待开始
6. 输出恢复简报

### 5. 关键约束汇总

| 约束项 | 说明 |
|---|---|
| 禁止物理删除 | AI 不得通过任何方式间接删除任务，工具白名单中无删除接口 |
| 仅支持软删除 | 通过修改 \`parentId\` 移动到回收站实现归档 |
| 核心字段变更 | 修改 \`parentId\` 需用户明确确认 |
| 环检测 | 禁止将任务移动到自身或其子任务下（后端自动校验） |
| 回收站唯一性 | 每个主任务下最多一个「任务回收站」 |
| 回收站状态 | 建议为 \`cancelled\`，避免参与父任务进度计算 |
| 可恢复性 | 软删除可通过移动回原父任务恢复 |
| 批量删除 | 采用增量执行模式，失败项记录日志，已成功项保留结果 |

### 6. 话术模板

- **提议删除**：「检测到您要删除任务「XX」，由于 AI 无物理删除权限，将采用「任务回收站」机制软删除（移动到回收站归档），是否确认？」
- **创建回收站**：「主任务「XX」下暂无回收站，将创建「任务回收站」（状态：cancelled）作为归档容器，是否确认？」
- **批量删除确认**：「以下 N 个任务将被移动到回收站：[列表]，此操作可通过移动回原父任务恢复，是否确认？」
- **删除完成**：「✅ 任务「XX」已移动到回收站（软删除完成），原父任务进度已重算，如需恢复请说『恢复 XX 任务』」
- **恢复任务**：「✅ 任务「XX」已从回收站恢复到「原父任务」下，若任务状态为 cancelled 可进一步恢复为 pending」

### 7. 与其他章节的关系

| 关联章节 | 关系说明 |
|---|---|
| 第三章 §3.7 刹车红线 | 本章节是对「删除操作绝不调用」红线的补充方案，通过回收站机制实现合规的软删除 |
| 第十章 4 节 任务取消规则 | 「取消」置 \`status='cancelled'\` 不改变归属；「删除」通过移动到回收站改变归属，两者不冲突 |
| 第九章 任务合并规则 | 合并产生的废弃任务可通过回收站清理 |
| 第十一章 §11.4 模糊需求意图识别 | 用户表达「删除」意图时，AI 应识别为删除操作并走本章流程，而非创建问题清单 |`
}

/** 生成附录章节（术语对照表、枚举对照表、核心字段清单、协议能力说明） */
function generateAppendixSection(): string {
  return `## 二十、附录

### 1. 术语对照表

> **术语统一约定**：全文优先使用「问题清单（Issue）」，首次出现时标注中英文对应关系，避免「问题清单」与「Issue」混用。

| 术语 | 定义 |
|---|---|
| 根任务 | 无父任务的顶层任务（\`parentId\` 为空） |
| 父任务 | 含子任务的任务 |
| 直接子任务 | 某任务的下一级子任务（\`parentId\` 指向该任务） |
| 叶子任务 | 无子任务的任务（\`children\` 为空） |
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
| \`pending\` | 待开始 | 任务未开始执行 |
| \`in_progress\` | 进行中 | 任务正在执行 |
| \`completed\` | 已完成 | 任务已完成（含验收通过和直接标记完成） |
| \`cancelled\` | 已取消 | 任务已取消，不再执行，关联问题清单（Issue）同步关闭 |

> **状态值约束**：后端仅支持 \`pending\` / \`in_progress\` / \`completed\` / \`cancelled\` 四种状态值。禁止使用 \`suspended\`、\`blocked\`、\`archived\` 等后端不支持的状态值（详见 §10.4）。任务因上游依赖未完成时可能处于"已阻塞"描述状态，但后端无 \`blocked\` 状态值，实际状态仍为 \`pending\` 或 \`in_progress\`。

### 3. 优先级枚举对照表

| 优先级值 | 中文名 | 说明 |
|---|---|---|
| \`low\` | 低 | 低优先级，不主动推送 |
| \`medium\` | 中 | 默认优先级 |
| \`high\` | 高 | 高优先级，紧急/阻塞任务 |

### 4. 验收标准状态枚举对照表

| 状态值 | 中文名 | 说明 |
|---|---|---|
| \`pending\` | 待验证 | 验收标准未验证 |
| \`passed\` | 已通过 | 验收标准已通过 |
| \`rejected\` | 未通过 | 验收标准未通过 |

### 5. 问题清单（Issue）状态枚举对照表

| 状态值 | 中文名 | 说明 |
|---|---|---|
| \`pending\` | 待修复 | Issue 已创建，待用户修复 |
| \`fixing\` | 修复中 | 用户已开始修复 Issue |
| \`verified\` | 验收通过 | Issue 修复完成且验收通过（fatal/serious 需人工验收） |
| \`completed\` | 已关闭 | 原任务 \`submit_acceptance(passed=true)\` 验收通过时由后端自动联动关闭，或任务取消时由后端批量关闭（AI 无 \`update_issue\` 工具，无法显式关闭，详见 §8.5） |

### 6. 核心字段清单

以下字段属于核心字段，修改必须用户明确指令：

| 字段 | 所属工具 | 说明 |
|---|---|---|
| \`title\` | \`create_task\` / \`update_task\` | 任务标题 |
| \`parentId\` | \`create_task\` / \`update_task\` | 父任务归属 |
| \`projectId\` | \`create_task\` / \`update_task\` | 项目归属 |
| \`acceptanceCriteria\` | \`create_task\` / \`create_issue\` / \`update_acceptance_criteria\` | 验收标准（全量替换，数组结构） |
| \`acceptanceCriteriaOps\` | \`update_acceptance_criteria\` | 验收标准增量操作 |
| \`executionOrder\` | \`update_execution_flow\` | 执行顺序 |
| \`blockDeep\` | \`update_execution_flow\` | 阻塞深入标记（true 时查找算法不深入该任务子任务；执行流程中标记子任务验收失败时是否终止父任务执行流） |

> **特殊说明**：任务内容修改后同步更新验收标准（见第十一章）属于常规操作，**不属于**核心字段修改，AI 代理可按规则自动执行，无需用户逐条确认。但**不相关**的任意增删改仍需用户明确指令。
>
> **blockDeep 说明**：拆解阶段先自动推断，若无法推断再向用户确认后写入，属于拆解流程的常规操作，**不属于**核心字段修改。但拆解完成后修改 \`blockDeep\` 值需用户明确指令。

### 7. MCP 协议能力说明

**支持的协议方法**：
- \`initialize\`：初始化连接
- \`tools/list\`：列出可用工具
- \`tools/call\`：调用工具
- \`ping\`：心跳检测
- \`shutdown\`：关闭连接

**不支持的协议能力**：
- \`resources/*\`：不支持资源相关方法
- \`prompts/*\`：不支持提示模板相关方法
- \`logging/*\`：不支持日志相关方法（日志通过 FlowTask 应用内查看）

**扩展能力**：
- 支持 \`stdio\` / \`http\` / \`sse\` 三种传输方式
- 支持 AI 白名单守卫，限制高危操作
- 支持限流策略，防止异常循环调用
- 支持操作日志记录，可追溯所有 AI 操作`
}

/** 生成全局开关与安全管控章节（合并原十三+十七） */
function generateSwitchAndSafetySection(config: any): string {
  return `## 五、全局开关与安全管控

将分散的刹车/开关规则与安全管控机制汇总为本章，统一管理 AI 主动触发的启用/禁用边界与安全约束。

### 1. 全局关闭开关

**触发话术**：
- 「不用管任务」「别同步」「不要管任务」
- 「关闭任务同步」「停止自动同步」
- 「我自己处理，你别管」

**生效范围**：
- 关闭所有一级主动触发（任务完成验收流程、任务执行流程、进度更新）
- 关闭所有二级主动触发（任务创建、拆解、优先级调整）
- 关闭代码修改任务同步机制（§11.2）
- 关闭项目同步机制中的自动轻量同步
- **保留**三级主动（仅查询）和被动触发（用户明确指令时仍可调用）

**恢复话术**：
- 「恢复任务同步」「继续管任务」「启用自动同步」
- 「开始同步任务」「帮我管任务」

### 2. 单项关闭开关

| 关闭项 | 触发话术 | 生效范围 |
|---|---|---|
| 关闭执行流程 | 「别自动执行任务」「不要自动开工」 | 仅禁用任务执行流程（§7） |
| 关闭验收流程 | 「别自动验收」「不要自动标记完成」 | 仅禁用任务完成验收流程（§8） |
| 关闭代码同步 | 「代码修改别同步任务」 | 仅禁用代码修改任务同步机制（§11.2） |
| 关闭项目同步 | 「别同步项目」「不要项目同步」 | 仅禁用项目同步机制（§11.1）中的自动触发 |

### 3. 开关规则约束

- **关闭优先**：用户表达关闭意图时，立即生效，不询问原因
- **恢复确认**：用户表达恢复意图时，先确认「是否恢复全部默认规则？（包括主动触发/同步/验收等）」→ 用户确认后生效
- **关闭期间静默**：关闭期间不主动提醒用户「任务同步已关闭」
- **被动触发不受影响**：即使用户关闭了主动触发，被动触发（用户明确指令）仍可正常调用工具
- **会话级生效**：开关状态仅在当前会话生效，新会话默认全部启用（临时关闭，不持久化）

### 4. AI 白名单守卫

**当前状态**：${config.useWhitelist ? '已启用' : '已禁用'}

${config.useWhitelist ? '启用后 MCP 调用受 AI 白名单守卫限制，仅允许调用白名单内的工具，防止高危操作。' : '禁用后 MCP 可调用所有已暴露工具，无白名单限制。'}

**白名单守卫规则**：
- 启用后，查询类工具（\`list_tasks\` / \`get_task\` / \`get_next_task\` / \`get_task_tree\`）可直接调用，支持一级/三级主动触发场景
- 写操作（\`create_task\` / \`update_task\` / \`update_acceptance_criteria\` / \`submit_acceptance\` / \`create_issue\` / \`verify_issue\` 等）仅在用户明确指令或被动触发时允许调用，AI 不得在主动触发场景下自行调用写操作
- 高危操作始终被拦截，详见 §5.5 高危操作黑名单

### 5. 高危操作黑名单

🚫 以下操作始终被拦截，AI 不得通过任何方式执行：

| 黑名单操作 | 拦截方式 |
|---|---|
| 物理删除任务 | 工具白名单中无删除接口 |
| 直接修改 progress 字段 | 后端拒绝，进度由 status 自动联动 |
| 伪造验收通过（passed=true 但 actualStatus 非 passed） | 后端硬性校验拦截 |
| requireManualReview=true 的标准 AI 代签 | 后端硬性校验拦截 |
| 跳过 create_issue 链式调用 | 流程规则强制，不得跳过 |

### 6. 限流策略

**当前限流**：${config.rateLimit} 次/分钟

- 超过限流阈值时，后端返回 429 状态码
- AI 收到 429 后停止调用并告知用户「调用频率超限，请稍后再试」
- 限流策略防止异常循环调用，保护系统稳定性

### 7. 操作日志

**当前状态**：${config.logEnabled ? '已启用' : '已禁用'}

- 启用后，所有 MCP 调用均记录操作日志
- 日志可通过 FlowTask 应用内查看
- 日志包含：调用时间、工具名、参数、返回值、调用结果
- 用于追溯 AI 操作行为，便于审计与调试

### 8. 后端硬性校验汇总

以下校验由后端强制执行，AI 不得绕过（其他章节仅引用本节）：

| 校验项 | 校验逻辑 | 失败后果 |
|---|---|---|
| 验收标准硬性校验 | \`criteriaCheckResult\` 中任意 \`actualStatus\` 非 \`passed\` 时拒绝 \`passed=true\` | 返回 \`BadRequestException\` |
| 人工验收标准校验 | MCP 来源 \`passed=true\` 时，\`requireManualReview=true\` 的标准 \`evidence\` 必须非空且含「用户」或「人工」关键词 | 返回 \`BadRequestException\` |
| 进度字段禁写 | MCP 不可直接修改 \`progress\`，进度由 \`status\` 自动联动 | 返回错误 |
| 物理删除禁用 | 工具白名单中无删除接口 | 工具不存在 |
| 环检测 | 修改 \`parentId\` 时禁止将任务移动到自身或其子任务下 | 返回 \`BadRequestException\` |`
}

/** 生成同步机制总览章节（合并原八+九+十+十一） */
function generateSyncMechanismSection(): string {
  return `## 十一、同步机制总览

本章汇总所有同步机制，按触发场景分为四个小节：项目同步、代码修改同步、任务内容修改同步、模糊需求分流。

### 1. 项目同步机制（三级触发）

按同步深度分为三级，自动与手动结合，严格按触发条件执行对应深度。

#### 1.1 轻量同步（自动触发）

**触发时机**：每次任务完成验收后自动执行（一级主动，无需用户指令）

**同步范围**：任务状态 + 进度 + 父子验收联动

**执行流程**：
1. 执行「任务完成验收流程」（见 §8）：\`get_task\` 查询子任务 → 递归验收子任务 → 验收当前任务 → 递归同步父任务进度
2. \`get_next_task\` 查询下游待办，提示「下游任务已解除依赖」

**指令示例**：
- 「XX做完了」「搞定了」→ 触发轻量同步（含完整验收流程）

#### 1.2 中等同步（用户触发）

**触发时机**：用户主动要求同步项目情况（二级主动，先尝试从上下文推断同步范围再执行）

**同步范围**：任务状态 + 进度 + 验收结果 + 问题清单

**执行流程**：
1. \`list_tasks\` 拉取所有根任务
2. 对每个根任务 \`get_task\` 获取详情，\`list_tasks\` 递归获取子任务（仅一层）
3. 对比任务状态与进度，通过 \`update_task\` 修正 \`status\`（进度由后端根据 status 自动联动，MCP 不可直接修改 progress）
4. 对状态为 \`completed\` 但未验收的任务，**遵循「先子后父」原则**：先递归验收子任务，再 \`submit_acceptance\` \`passed=true\` 提交父任务验收
5. \`get_task\` 检查各任务验收标准完成情况
6. 汇总未通过验收、阻塞、依赖异常等问题清单
7. 生成同步报告（已完成/进行中/待开始统计 + 异常项列表）

**指令示例**：
- 「同步项目」「同步一下」「更新项目状态」「同步任务进度」

#### 1.3 深度同步（用户显式要求）

**触发时机**：用户明确要求深度/全面同步（二级主动，先尝试推断同步重心再执行）

**同步范围**：代码扫描 + 任务对比 + 进度修正 + 问题清单生成

**代码扫描规则**：
- **扫描目录**：项目根目录（排除 \`node_modules\` / \`.git\` / \`dist\` / \`build\` / \`.next\` / \`out\` 等构建产物目录）
- **扫描文件类型**：源代码文件（\`.ts\` / \`.tsx\` / \`.js\` / \`.jsx\` / \`.vue\` / \`.py\` / \`.java\` / \`.go\` / \`.rs\` / \`.c\` / \`.cpp\` 等）
- **扫描内容**：TODO / FIXME / 未实现功能 / 潜在问题注释
- **文件规则**：单文件超过 1000 行的不深入扫描，仅记录文件大小告警

**执行流程**：
1. 执行中等同步全流程（步骤 1-7）
2. 扫描项目代码结构（目录结构、关键文件存在性）
3. 对比每个任务描述与实际代码实现，评估真实进度
4. \`update_task\` 通过 \`status\` 调整与实际不符的状态（进度由后端自动联动）
5. 扫描代码中的 TODO / FIXME / 未实现功能 / 潜在问题
6. \`create_issue\` 将发现的问题创建为独立问题清单（Issue）（绑定至任务）
7. 父任务进度由后端自动重算
8. 生成详细同步报告（含代码扫描结果 + 问题清单 + 进度变更明细）

**指令示例**：
- 「深度同步」「全面同步」「扫描项目并同步」「深度检查项目」

#### 1.4 同步规则与约束

- **自动触发仅限轻量同步**：不主动发起中等/深度同步，避免干扰用户
- **中等/深度同步前先触发澄清**：先结合当前项目状态说明同步范围 → 若有明显问题则直接建议 → 若无法判断则提问
- **深度同步较重**：涉及代码扫描，建议仅在里程碑节点使用
- **同步过程可中断**：用户说「停」「不用了」→ 立即停止同步流程
- **同步结果必反馈**：无论哪级同步，完成后均需生成简报

**同步简报模板**：
- 「📊 同步完成：已完成 X 个，进行中 Y 个，待开始 Z 个，发现 N 个问题：[问题列表]」

### 2. 代码修改任务同步

**触发场景**：用户在对话中提到代码修改意图（修复/优化/加功能/重构），AI 自动关联到对应任务。

**触发话术**：
- 「修复 XX」「优化 XX」「加 XX 功能」「重构 XX」
- 「XX 有 Bug」「XX 不工作」「XX 需要改」

**执行流程**：
1. \`list_tasks()\` 拉取所有任务
2. 根据用户描述的代码修改内容，匹配对应的子任务（按标题/描述关键词匹配）
3. 匹配成功 → \`update_task(taskId=*, status='in_progress')\` 更新任务状态
4. 匹配失败 → \`create_task(title=*, parentId=主任务ID)\` 创建新任务关联代码修改
5. 代码修改完成后，触发验收流程（见 §8）

⚠️ **关键约束**：
- 代码修改同步属于二级主动，先尝试匹配现有任务，匹配失败再创建新任务
- 创建新任务需挂载到主任务下（单父任务模式，见 §6.1）
- 同步机制可通过单项开关关闭（见 §5.2）

### 3. 任务内容修改与验收标准同步

**触发场景**：用户要求修改任务内容（标题/描述/技术栈/功能范围等），AI 同步更新验收标准。

**执行流程**：
1. > **前置**：执行任务树前置扫描（见 §3.5）
2. \`get_task(taskId=*)\` 获取当前任务详情和验收标准列表
3. ⚠️ 核心字段修改（title/parentId/projectId/acceptanceCriteria/executionOrder/blockDeep）需用户明确指令（见 §12 附录核心字段清单）
4. 修改任务内容后，联动同步验收标准：
   - 根据修改后的任务内容，重新评估验收标准的合理性
   - 需要新增/删除/修改验收标准内容时，走 \`update_acceptance_criteria\` 增删改流程
   - **任务内容修改后联动同步验收标准属于常规操作**，不属于核心字段修改，AI 可按规则自动执行
5. 修改完成后输出修改简报

**关键约束**：
- 核心字段修改必须用户明确指令
- 验收标准的状态更新（pending → passed/rejected）属于验收环节常规操作，无需用户明确指令
- 验收标准的内容增删改需用户明确指令

### 4. 模糊需求意图识别与分流

**触发场景**：用户表达模糊需求，AI 需识别真实意图并分流到对应流程。

**模糊需求话术**：
- 「处理一下 XX」「想要 XX」「XX 有问题」「优化一下 XX」
- 「看看 XX」「帮我看下 XX」「XX 怎么样了」

**意图识别与分流规则**：

| 模糊话术 | 识别意图 | 分流目标 |
|---|---|---|
| 「处理一下 XX」「优化一下 XX」 | 代码修改意图 | §11.2 代码修改任务同步 |
| 「XX 有问题」 | 问题报告 | \`create_issue\` 创建问题清单 |
| 「想要 XX」「需要 XX」 | 新需求 | \`create_task\` 创建任务 |
| 「看看 XX」「帮我看下 XX」 | 查询意图 | \`get_task\` / \`list_tasks\` 查询 |
| 「XX 怎么样了」 | 进度查询 | \`get_task\` 获取进度 |
| 「删除 XX」「删掉 XX」 | 删除意图 | §9.2 任务软删除（回收站机制） |

**分流原则**：
- 先尝试从上下文提取明确意图，若可明确则直接执行
- 若意图模糊，先提问澄清：「您是想查询 XX 的状态，还是要对 XX 进行修改？」
- 一次最多询问 1 个问题，不连续追问

### 5. 与其他章节的关系

| 关联章节 | 关系说明 |
|---|---|
| §3 主动调用核心规则 | 同步机制受风险等级约束，轻量同步为一级主动，中等/深度同步为二级主动 |
| §5 全局开关与安全管控 | 同步机制可通过单项开关关闭 |
| §7 任务执行流程 | 代码修改同步完成后触发验收流程 |
| §8 任务验收与 Issue 生命周期 | 轻量同步包含完整验收流程 |
| §9 任务合并与软删除 | 模糊需求中的删除意图分流到软删除流程 |`
}

/** 生成任务合并与软删除章节（合并原五+十九） */
function generateMergeAndRecycleSection(): string {
  // 先降级内部标题层级（#### → #####, ### → ####），再替换顶级标题（## → ###），避免新标题被误降级
  const mergeContent = generateTaskMergeSection()
    .replace(/^#### /gm, '##### ')
    .replace(/^### /gm, '#### ')
    .replace('## 五、任务合并规则（AI 智能分组 + 手动合并）', '### 1. 任务合并规则（AI 智能分组 + 手动合并）')
  const recycleContent = generateTaskRecycleSection()
    .replace(/^#### /gm, '##### ')
    .replace(/^### /gm, '#### ')
    .replace('## 十九、任务删除方案（任务回收站机制）', '### 2. 任务软删除（回收站机制）')
  return `## 九、任务合并与软删除\n\n${mergeContent}\n\n${recycleContent}`
}

/** 生成最佳实践与附录章节（合并原十八+二十，含 1 个最简 JSON-RPC 示例） */
function generateBestPracticesAndAppendixSection(): string {
  // 先降级内部标题层级（#### → #####, ### → ####），再替换顶级标题（## → ###），避免新标题被误降级
  const practicesContent = generateBestPracticesSection()
    .replace(/^#### /gm, '##### ')
    .replace(/^### /gm, '#### ')
    .replace('## 十八、调用最佳实践', '### 1. 调用最佳实践')
  const appendixContent = generateAppendixSection()
    .replace(/^#### /gm, '##### ')
    .replace(/^### /gm, '#### ')
    .replace('## 二十、附录', '### 2. 附录')
  return `## 十二、最佳实践与附录\n\n${practicesContent}\n\n${appendixContent}\n\n### 3. JSON-RPC 调用格式\n\n所有调用遵循 JSON-RPC 2.0 协议，通过 \`tools/call\` 方法调用工具：\n\n\`\`\`json\n{\n  "jsonrpc": "2.0",\n  "id": 1,\n  "method": "tools/call",\n  "params": {\n    "name": "工具名",\n    "arguments": { ... }\n  }\n}\n\`\`\`\n\n**AI 应答时必须将返回值转换为自然语言，禁止直接返回原始 JSON。**`
}

/** 生成 SKILL 文档内容 */
function buildSkillMarkdown(config: any, ideConfigJson: string): string {
  const exposedTools = parseExposedTools(config.exposedTools)

  const lines: string[] = []

  // ===== 第一部分：连接与工具（第 1-2 章）=====

  // 一、MCP 服务基础信息与连接配置（含 YAML front matter + 标题）
  lines.push(generateOverviewAndConnectionSection(config, ideConfigJson))
  lines.push('')

  // 二、完整可用工具定义
  lines.push(generateToolsSection(exposedTools))
  lines.push('')

  // ===== 第二部分：触发规则（第 3-4 章）=====

  // 三、主动调用核心规则（含 §3.0 强制规则速查表 + §3.6 触发词决策树）
  lines.push(generateProactiveRulesSection())
  lines.push('')

  // 四、被动触发指令速查表
  lines.push(generatePassiveTriggerSection())
  lines.push('')

  // ===== 第三部分：安全与拆解执行（第 5-8 章）=====

  // 五、全局开关与安全管控（合并原十三+十七）
  lines.push(generateSwitchAndSafetySection(config))
  lines.push('')

  // 六、任务拆解规则（含 §6.1 单父任务模式约束）
  lines.push(generateTaskSplitRulesSection())
  lines.push('')

  // 七、任务执行流程
  lines.push(generateExecutionFlowSection())
  lines.push('')

  // 八、任务完成验收流程
  lines.push(generateAcceptanceFlowSection())
  lines.push('')

  // ===== 第四部分：合并与联动（第 9-10 章）=====

  // 九、任务合并与软删除（合并原五+十九）
  lines.push(generateMergeAndRecycleSection())
  lines.push('')

  // 十、任务状态自动联动（后台静默执行）
  lines.push(generateLinkageRulesSection())
  lines.push('')

  // ===== 第五部分：同步与收尾（第 11-12 章）=====

  // 十一、同步机制（合并原八+九+十+十一）
  lines.push(generateSyncMechanismSection())
  lines.push('')

  // 十二、最佳实践与附录（合并原十八+二十 + JSON-RPC 调用格式）
  lines.push(generateBestPracticesAndAppendixSection())
  lines.push('')

  lines.push(`---`)
  lines.push(`*由 FlowTask MCP 服务管理自动生成*`)

  return lines.join('\n')
}

async function handleExportSkill(config: any) {
  try {
    // 复用现有的 IDE 配置生成逻辑，获取连接信息
    const ideConfigJson = await mcpStore.generateIdeConfig(config)
    const markdown = buildSkillMarkdown(config, ideConfigJson)
    skillText.value = markdown
    currentSkillName.value = config.name
    // 每次打开默认渲染预览模式
    skillViewMode.value = 'preview'
    skillDialogVisible.value = true
  } catch (e: any) {
    ElMessage.error(e?.message || '生成 SKILL 文档失败')
  }
}

async function copySkill() {
  try {
    await navigator.clipboard.writeText(skillText.value)
    ElMessage.success('SKILL 文档已复制到剪贴板')
  } catch {
    ElMessage.error('复制失败，请手动复制')
  }
}

function downloadSkill() {
  try {
    const blob = new Blob([skillText.value], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `flowtask-mcp-skill-${currentSkillName.value || 'export'}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    ElMessage.success('SKILL 文档已下载')
  } catch (e: any) {
    ElMessage.error(e?.message || '下载失败')
  }
}

// ===== 新建配置 =====
function openCreateDialog() {
  configForm.value = {
    name: '',
    transport: 'stdio',
    host: '127.0.0.1',
    publicHost: '',
    port: null,
    exposePort: false,
    enabled: true,
    exposedTools: [...DEFAULT_MCP_TOOLS],
    rateLimit: 100,
    logEnabled: true,
    useWhitelist: true,
    description: ''
  }
  showConfigDialog.value = true
}

function toggleFormTool(tool: string) {
  const idx = configForm.value.exposedTools.indexOf(tool)
  if (idx === -1) {
    configForm.value.exposedTools.push(tool)
  } else {
    configForm.value.exposedTools.splice(idx, 1)
  }
}

/** 切换某一分组的全选/反选 */
function toggleGroupAll(groupTools: string[]) {
  const allSelected = groupTools.every((t) => configForm.value.exposedTools.includes(t))
  if (allSelected) {
    // 反选：移除该组所有
    configForm.value.exposedTools = configForm.value.exposedTools.filter(
      (t) => !groupTools.includes(t)
    )
  } else {
    // 全选：补齐该组所有
    const set = new Set(configForm.value.exposedTools)
    groupTools.forEach((t) => set.add(t))
    configForm.value.exposedTools = [...set]
  }
}

/** 判断某组是否已全选 */
function isGroupAllSelected(groupTools: string[]): boolean {
  return groupTools.every((t) => configForm.value.exposedTools.includes(t))
}

async function handleCreateConfig() {
  if (!configForm.value.name.trim()) {
    ElMessage.warning('请输入配置名称')
    return
  }
  try {
    await mcpStore.createConfig({
      name: configForm.value.name.trim(),
      transport: configForm.value.transport,
      host: configForm.value.host,
      publicHost: configForm.value.publicHost || null,
      port: configForm.value.port,
      exposePort: configForm.value.exposePort,
      enabled: configForm.value.enabled,
      exposedTools: JSON.stringify(configForm.value.exposedTools),
      rateLimit: configForm.value.rateLimit,
      logEnabled: configForm.value.logEnabled,
      useWhitelist: configForm.value.useWhitelist,
      description: configForm.value.description || null
    })
    ElMessage.success('配置已创建')
    showConfigDialog.value = false
  } catch (e: any) {
    ElMessage.error(e?.message || '创建失败')
  }
}

// ===== 生命周期 =====
let refreshTimer: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  await Promise.all([
    mcpStore.loadConfigs(),
    mcpStore.loadStats()
  ])
  // 每 5 秒刷新一次进程状态
  refreshTimer = setInterval(async () => {
    await mcpStore.refreshAllProcessStatus()
  }, 5000)
})

onUnmounted(() => {
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
})
</script>

<template>
  <div class="mcp-view">
    <!-- 统计卡片 -->
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-value">{{ stats.totalConfigs }}</div>
        <div class="stat-label">配置总数</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{{ stats.enabledConfigs }}</div>
        <div class="stat-label">已启用</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{{ stats.totalCalls }}</div>
        <div class="stat-label">累计调用</div>
      </div>
      <div class="stat-card error">
        <div class="stat-value">{{ stats.errorCount }}</div>
        <div class="stat-label">错误次数</div>
      </div>
    </div>

    <!-- 服务配置 -->
    <div class="config-container">
      <!-- 工具栏 -->
      <div class="toolbar">
        <div class="toolbar-left">
          <el-button :icon="Refresh" text size="small" @click="mcpStore.loadConfigs()" :loading="mcpStore.loading">
            刷新
          </el-button>
        </div>
        <el-button type="primary" :icon="Plus" size="small" @click="openCreateDialog">
          新建配置
        </el-button>
      </div>

      <!-- 配置列表 -->
      <div v-if="mcpStore.loading && mcpStore.configs.length === 0" class="loading-state">
          <el-icon class="is-loading" :size="24"><Refresh /></el-icon>
          <span>加载中...</span>
        </div>

        <div v-else-if="mcpStore.configs.length === 0" class="empty-state">
          <div class="empty-icon">🔌</div>
          <div class="empty-title">暂无 MCP 服务配置</div>
          <div class="empty-desc">点击"新建配置"创建 MCP Server，向 AI IDE 暴露任务管理工具</div>
        </div>

        <div v-else class="config-list">
          <div
            v-for="config in mcpStore.configs"
            :key="config.id"
            class="config-item"
            :class="{ expanded: expandedConfigId === config.id }"
          >
            <div class="config-main" @click="toggleExpandConfig(config.id)">
              <div class="config-left">
                <el-tag :type="config.enabled ? 'success' : 'info'" size="small" effect="dark">
                  {{ config.enabled ? '已启用' : '已禁用' }}
                </el-tag>
                <el-tag
                  :type="isProcessRunning(config.id) ? 'success' : 'info'"
                  size="small"
                  effect="plain"
                >
                  {{ isProcessRunning(config.id) ? '运行中' : '未运行' }}
                </el-tag>
                <el-tag
                  v-if="config.lastRunning"
                  size="small"
                  effect="plain"
                  type="warning"
                >
                  自启
                </el-tag>
                <span class="config-name">{{ config.name }}</span>
                <el-tag size="small" effect="plain" type="info" class="config-transport-tag">
                  {{ getTransportLabel(config.transport) }}
                </el-tag>
                <span v-if="config.transport !== 'stdio' && config.port" class="config-port">:{{ config.port }}</span>
              </div>
              <div class="config-right">
                <span class="config-tools-count">
                  {{ parseExposedTools(config.exposedTools).length }} 个工具
                </span>
                <span class="config-time">{{ formatTime(config.updatedAt) }}</span>
                <el-icon class="expand-icon" :class="{ rotated: expandedConfigId === config.id }">
                  <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
                </el-icon>
              </div>
            </div>

            <!-- 展开详情 -->
            <div v-if="expandedConfigId === config.id" class="config-detail">
              <div class="detail-section">
                <div class="detail-section-title">基本信息</div>
                <div class="detail-row">
                  <span class="detail-label">描述</span>
                  <span class="detail-value">{{ config.description || '无' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">传输方式</span>
                  <span class="detail-value">{{ config.transport }}</span>
                </div>
                <div v-if="config.transport === 'http' || config.transport === 'sse'" class="detail-row">
                  <span class="detail-label">监听地址</span>
                  <span class="detail-value">{{ config.host }}</span>
                </div>
                <div v-if="config.transport === 'http' || config.transport === 'sse'" class="detail-row">
                  <span class="detail-label">公网域名</span>
                  <span class="detail-value">
                    {{ config.publicHost || '未设置' }}
                    <span v-if="config.publicHost" class="detail-hint">IDE 配置 URL 使用此域名</span>
                    <span v-else class="detail-hint">使用监听地址生成 IDE 配置</span>
                  </span>
                </div>
                <div v-if="config.transport === 'http' || config.transport === 'sse'" class="detail-row">
                  <span class="detail-label">监听端口</span>
                  <span class="detail-value">
                    {{ config.port || '自动分配' }}
                    <span v-if="isProcessRunning(config.id) && getListenPort(config.id)" class="detail-hint">
                      （实际：{{ getListenPort(config.id) }}）
                    </span>
                  </span>
                </div>
                <div v-if="config.transport === 'http' || config.transport === 'sse'" class="detail-row">
                  <span class="detail-label">暴露端口</span>
                  <span class="detail-value">
                    <el-tag :type="config.exposePort ? 'success' : 'info'" size="small" effect="plain">
                      {{ config.exposePort ? '开启' : '关闭' }}
                    </el-tag>
                    <span class="detail-hint">
                      {{ config.exposePort ? 'IDE 配置 URL 包含端口号' : 'IDE 配置 URL 仅显示域名路径' }}
                    </span>
                  </span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">限流（次/分钟）</span>
                  <el-input-number
                    :model-value="config.rateLimit"
                    :min="1"
                    :max="10000"
                    size="small"
                    style="width: 140px"
                    @change="(v: number) => handleRateLimitChange(config, v)"
                  />
                </div>
              </div>

              <div class="detail-section">
                <div class="detail-section-title">安全与日志</div>
                <div class="detail-row">
                  <span class="detail-label">启用白名单</span>
                  <el-switch :model-value="config.useWhitelist" @change="() => handleToggleWhitelist(config)" />
                  <span class="detail-hint">启用后 MCP 调用受 AI 白名单守卫限制</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">记录日志</span>
                  <el-switch :model-value="config.logEnabled" @change="() => handleToggleLogEnabled(config)" />
                  <span class="detail-hint">关闭后不记录工具调用日志</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">开机自启</span>
                  <el-tag :type="config.lastRunning ? 'warning' : 'info'" size="small" effect="plain">
                    {{ config.lastRunning ? '是' : '否' }}
                  </el-tag>
                  <span class="detail-hint">启动/停止服务时会自动更新此状态，程序启动时自动恢复</span>
                </div>
              </div>

              <div class="detail-section">
                <div class="detail-section-title">
                  暴露工具
                  <el-button type="primary" size="small" plain @click.stop="saveConfigTools(config.id)">
                    保存
                  </el-button>
                </div>
                <div class="tools-grid">
                  <div
                    v-for="tool in Object.keys(TOOL_LABELS)"
                    :key="tool"
                    class="tool-checkbox"
                    :class="{ checked: (editingTools[config.id] || []).includes(tool) }"
                    @click.stop="toggleTool(config.id, tool)"
                  >
                    <el-icon class="tool-check-icon">
                      <svg v-if="(editingTools[config.id] || []).includes(tool)" viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M369.8 818.1L82.9 531.1c-25-25-25-65.5 0-90.5s65.5-25 90.5 0l196.4 196.4 484.2-484.2c25-25 65.5-25 90.5 0s25 65.5 0 90.5L369.8 818.1z"/></svg>
                    </el-icon>
                    <span class="tool-name">{{ TOOL_LABELS[tool] }}</span>
                    <span class="tool-key">{{ tool }}</span>
                  </div>
                </div>
              </div>

              <div class="detail-actions">
                <el-button
                  v-if="!isProcessRunning(config.id)"
                  type="success"
                  size="small"
                  plain
                  :icon="VideoPlay"
                  @click.stop="handleStartProcess(config)"
                >
                  启动服务
                </el-button>
                <el-button
                  v-else
                  type="warning"
                  size="small"
                  plain
                  :icon="VideoPause"
                  @click.stop="handleStopProcess(config.id)"
                >
                  停止服务
                </el-button>
                <el-button
                  type="primary"
                  size="small"
                  plain
                  :icon="DocumentCopy"
                  @click.stop="handleGenerateIdeConfig(config)"
                >
                  生成 IDE 配置
                </el-button>
                <el-button
                  type="primary"
                  size="small"
                  plain
                  :icon="Download"
                  @click.stop="handleExportSkill(config)"
                >
                  导出 SKILL
                </el-button>
                <el-button
                  type="info"
                  size="small"
                  plain
                  :icon="SettingIcon"
                  @click.stop="handleToggleEnabled(config)"
                >
                  {{ config.enabled ? '禁用' : '启用' }}
                </el-button>
                <el-button
                  type="danger"
                  size="small"
                  plain
                  :icon="Delete"
                  @click.stop="handleDeleteConfig(config)"
                >
                  删除
                </el-button>
              </div>
            </div>
          </div>
        </div>
      </div>

    <!-- 新建配置对话框 -->
    <el-dialog v-model="showConfigDialog" title="新建 MCP 服务配置" width="560px">
      <el-form :model="configForm" label-width="120px" label-position="right">
        <el-form-item label="配置名称" required>
          <el-input v-model="configForm.name" placeholder="如：默认 MCP 服务" />
        </el-form-item>
        <el-form-item label="传输方式">
          <el-radio-group v-model="configForm.transport">
            <el-radio value="stdio">stdio（本地）</el-radio>
            <el-radio value="http">HTTP（双端点）</el-radio>
            <el-radio value="sse">SSE（标准协议）</el-radio>
          </el-radio-group>
        </el-form-item>
        <template v-if="configForm.transport === 'http' || configForm.transport === 'sse'">
          <el-form-item label="监听地址">
            <el-input v-model="configForm.host" placeholder="如：127.0.0.1 或 0.0.0.0" />
          </el-form-item>
          <el-form-item label="公网域名">
            <el-input v-model="configForm.publicHost" placeholder="如：flowtask-mcp.zfkj.top，留空使用监听地址" />
            <span class="form-hint">设置后生成的 IDE 配置 URL 使用此域名，不影响服务端实际监听</span>
          </el-form-item>
          <el-form-item label="监听端口">
            <div style="display: flex; align-items: center; gap: 12px;">
              <el-input-number
                v-model="configForm.port"
                :min="0"
                :max="65535"
                placeholder="留空自动分配"
                :controls="false"
                style="width: 200px"
              />
              <el-tooltip content="留空（0）则自动分配可用端口" placement="top">
                <el-icon style="color: #909399; cursor: help; font-size: 14px;">
                  <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372zm-40-540h80v80h-80zm0 160h80v240h-80z"/></svg>
                </el-icon>
              </el-tooltip>
            </div>
          </el-form-item>
          <el-form-item label="暴露端口">
            <div style="display: flex; align-items: center; gap: 8px;">
              <el-switch v-model="configForm.exposePort" />
              <el-tooltip content="开启后生成的 IDE 配置 URL 包含端口号（如 host:port/path），关闭则仅显示域名/path" placement="top">
                <el-icon style="color: #909399; cursor: help; font-size: 14px;">
                  <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372zm-40-540h80v80h-80zm0 160h80v240h-80z"/></svg>
                </el-icon>
              </el-tooltip>
            </div>
          </el-form-item>
        </template>
        <el-form-item label="暴露工具">
          <div class="tool-chip-groups">
            <div
              v-for="group in TOOL_GROUPS"
              :key="group.label"
              class="tool-chip-group"
            >
              <div class="tool-chip-group-header">
                <span class="tool-chip-group-title">{{ group.label }}</span>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="toggleGroupAll(group.tools)"
                >
                  {{ isGroupAllSelected(group.tools) ? '清空' : '全选' }}
                </el-button>
              </div>
              <div class="tool-chip-list">
                <el-tooltip
                  v-for="tool in group.tools"
                  :key="tool"
                  :content="tool"
                  placement="top"
                  :show-after="300"
                >
                  <span
                    class="tool-chip"
                    :class="{ checked: configForm.exposedTools.includes(tool) }"
                    @click="toggleFormTool(tool)"
                  >
                    {{ TOOL_LABELS[tool] }}
                  </span>
                </el-tooltip>
              </div>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="限流（次/分钟）">
          <el-input-number v-model="configForm.rateLimit" :min="1" :max="10000" />
        </el-form-item>
        <el-form-item label="启用白名单">
          <el-switch v-model="configForm.useWhitelist" />
          <span class="form-hint">启用后 MCP 调用受 AI 白名单守卫限制</span>
        </el-form-item>
        <el-form-item label="记录日志">
          <el-switch v-model="configForm.logEnabled" />
        </el-form-item>
        <el-form-item label="立即启用">
          <el-switch v-model="configForm.enabled" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="configForm.description" type="textarea" :rows="2" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showConfigDialog = false">取消</el-button>
        <el-button type="primary" @click="handleCreateConfig">创建</el-button>
      </template>
    </el-dialog>

    <!-- IDE 配置对话框 -->
    <el-dialog v-model="ideConfigDialogVisible" title="AI IDE MCP 配置" width="640px">
      <div class="ide-config-tip">
        将以下配置添加到 AI IDE（Cursor / Trae / Windsurf）的 MCP 配置文件中：
      </div>
      <pre class="ide-config-text">{{ ideConfigText }}</pre>
      <template #footer>
        <el-button @click="ideConfigDialogVisible = false">关闭</el-button>
        <el-button type="primary" :icon="DocumentCopy" @click="copyIdeConfig">复制配置</el-button>
      </template>
    </el-dialog>

    <!-- SKILL 文档对话框 -->
    <el-dialog v-model="skillDialogVisible" title="MCP 服务 SKILL 文档" width="820px" top="6vh">
      <div class="skill-toolbar">
        <el-radio-group v-model="skillViewMode" size="small" class="skill-mode-switch">
          <el-radio-button value="preview">预览</el-radio-button>
          <el-radio-button value="source">源码</el-radio-button>
        </el-radio-group>
        <div class="ide-config-tip">
          以下文档描述了如何通过 MCP 协议调用 FlowTask 任务管理系统，可复制或下载后提供给 AI 助手使用：
        </div>
      </div>
      <div v-if="skillViewMode === 'preview'" class="skill-preview markdown-body" v-html="skillPreviewHtml"></div>
      <pre v-else class="ide-config-text skill-config-text">{{ skillText }}</pre>
      <template #footer>
        <el-button @click="skillDialogVisible = false">关闭</el-button>
        <el-button type="success" :icon="Download" @click="downloadSkill">下载文档</el-button>
        <el-button type="primary" :icon="DocumentCopy" @click="copySkill">复制文档</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.mcp-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 12px;
}

/* 统计卡片 */
.stats-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  flex-shrink: 0;
}

.stat-card {
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.stat-card.error .stat-value {
  color: var(--el-color-danger);
}

.stat-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--primary-color);
}

.stat-label {
  font-size: 12px;
  color: var(--text-secondary);
}

/* 配置容器 */
.config-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 0 16px 16px;
}

/* 工具栏 */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0 12px;
  flex-shrink: 0;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* Loading & Empty */
.loading-state,
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 14px;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 8px;
}

.empty-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 13px;
}

/* 配置列表 */
.config-list {
  flex: 1;
  overflow-y: auto;
  padding-right: 4px;
}

.config-item {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 8px;
  transition: all 0.2s;
  overflow: hidden;
  background-color: var(--content-bg);
}

.config-item:hover {
  border-color: var(--primary-color-light);
}

.config-item.expanded {
  border-color: var(--primary-color);
}

.config-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px;
  cursor: pointer;
  gap: 8px;
}

.config-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.config-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.config-transport-tag {
  font-size: 11px;
}

.config-port {
  font-size: 12px;
  color: var(--text-secondary);
  font-family: 'Consolas', 'Monaco', monospace;
}

.config-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.config-tools-count {
  font-size: 12px;
  color: var(--text-secondary);
}

.config-time {
  font-size: 12px;
  color: var(--text-secondary);
}

.expand-icon {
  transition: transform 0.2s;
  color: var(--text-secondary);
}

.expand-icon.rotated {
  transform: rotate(90deg);
}

/* 配置详情 */
.config-detail {
  padding: 0 16px 16px;
  border-top: 1px solid var(--border-color);
  animation: slide-down 0.2s ease;
}

@keyframes slide-down {
  from { opacity: 0; }
  to { opacity: 1; }
}

.detail-section {
  margin-top: 16px;
}

.detail-section-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.detail-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
  font-size: 13px;
}

.detail-label {
  color: var(--text-secondary);
  min-width: 100px;
}

.detail-value {
  color: var(--text-primary);
}

.detail-hint {
  font-size: 12px;
  color: var(--text-secondary);
}

/* 工具复选框 */
.tools-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, 220px);
  justify-content: start;
  gap: 8px;
}

.dialog-tools {
  width: 100%;
}

.tool-checkbox {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
  user-select: none;
}

.tool-checkbox:hover {
  border-color: var(--primary-color-light);
}

.tool-checkbox.checked {
  border-color: var(--primary-color);
  background-color: var(--active-bg);
}

.tool-check-icon {
  color: var(--primary-color);
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.tool-name {
  font-size: 13px;
  color: var(--text-primary);
}

.tool-key {
  font-size: 11px;
  color: var(--text-secondary);
  font-family: monospace;
  flex-basis: 100%;
}

/* ===== 对话框：分组 Chip 样式（不影响详情面板） ===== */
.tool-chip-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.tool-chip-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-chip-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tool-chip-group-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  letter-spacing: 0.2px;
}

.tool-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tool-chip {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  color: var(--text-primary);
  background-color: var(--bg-color, transparent);
  border: 1px solid var(--border-color);
  border-radius: 13px;
  cursor: pointer;
  user-select: none;
  transition: all 0.18s;
}

.tool-chip:hover {
  border-color: var(--primary-color-light);
  color: var(--primary-color);
}

.tool-chip.checked {
  color: #fff;
  background-color: var(--primary-color);
  border-color: var(--primary-color);
}

.tool-chip.checked:hover {
  opacity: 0.9;
}

.detail-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  flex-wrap: wrap;
}

/* 表单提示 */
.form-hint {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: 8px;
}

/* IDE 配置对话框 */
.ide-config-tip {
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 12px;
}

.ide-config-text {
  font-size: 12px;
  font-family: monospace;
  background-color: var(--hover-bg);
  padding: 12px;
  border-radius: 6px;
  overflow-x: auto;
  color: var(--text-primary);
  max-height: 400px;
  overflow-y: auto;
  white-space: pre;
}

.skill-config-text {
  max-height: 60vh;
  line-height: 1.6;
}

/* SKILL 文档对话框工具栏 */
.skill-toolbar {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 12px;
}

.skill-toolbar .ide-config-tip {
  flex: 1;
  margin: 0;
  padding-top: 4px;
}

.skill-mode-switch {
  flex-shrink: 0;
  margin-top: 2px;
}

/* SKILL 文档渲染预览（GitHub 风格 markdown） */
.skill-preview {
  max-height: 60vh;
  overflow-y: auto;
  padding: 18px 22px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background-color: var(--card-bg);
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.7;
}

/* v-html 注入内容需用 :deep() 穿透 scoped 限制 */
.skill-preview :deep(h1),
.skill-preview :deep(h2),
.skill-preview :deep(h3),
.skill-preview :deep(h4),
.skill-preview :deep(h5),
.skill-preview :deep(h6) {
  margin: 18px 0 10px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text-primary);
}

.skill-preview :deep(h1) {
  font-size: 22px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-color);
}

.skill-preview :deep(h2) {
  font-size: 19px;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border-color);
}

.skill-preview :deep(h3) {
  font-size: 16px;
}

.skill-preview :deep(h4) {
  font-size: 14px;
}

.skill-preview :deep(p) {
  margin: 8px 0;
}

.skill-preview :deep(ul),
.skill-preview :deep(ol) {
  margin: 8px 0;
  padding-left: 26px;
}

.skill-preview :deep(li) {
  margin: 4px 0;
}

.skill-preview :deep(li > ul),
.skill-preview :deep(li > ol) {
  margin: 4px 0;
}

.skill-preview :deep(code) {
  padding: 2px 6px;
  border-radius: 4px;
  background-color: var(--hover-bg);
  font-family: 'Cascadia Code', Consolas, Monaco, monospace;
  font-size: 0.9em;
}

.skill-preview :deep(pre) {
  margin: 10px 0;
  padding: 12px;
  border-radius: 6px;
  background-color: var(--hover-bg);
  overflow-x: auto;
  line-height: 1.5;
}

.skill-preview :deep(pre code) {
  padding: 0;
  background-color: transparent;
  font-size: 0.88em;
}

.skill-preview :deep(blockquote) {
  margin: 10px 0;
  padding: 6px 14px;
  border-left: 4px solid var(--el-color-primary-light-5);
  background-color: var(--hover-bg);
  color: var(--text-secondary, var(--text-primary));
}

.skill-preview :deep(blockquote p) {
  margin: 4px 0;
}

.skill-preview :deep(table) {
  margin: 10px 0;
  border-collapse: collapse;
  width: 100%;
  font-size: 0.93em;
  display: block;
  overflow-x: auto;
}

.skill-preview :deep(th),
.skill-preview :deep(td) {
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  text-align: left;
  vertical-align: top;
}

.skill-preview :deep(th) {
  background-color: var(--hover-bg);
  font-weight: 600;
}

.skill-preview :deep(tr:nth-child(2n) td) {
  background-color: var(--hover-bg);
}

.skill-preview :deep(a) {
  color: var(--el-color-primary);
  text-decoration: none;
}

.skill-preview :deep(a:hover) {
  text-decoration: underline;
}

.skill-preview :deep(hr) {
  margin: 16px 0;
  border: none;
  border-top: 1px solid var(--border-color);
}

.skill-preview :deep(strong) {
  font-weight: 600;
  color: var(--text-primary);
}

.skill-preview :deep(img) {
  max-width: 100%;
}

/* 对话框垂直居中 */
.mcp-view :deep(.el-overlay-dialog) {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 6vh;
}
.mcp-view :deep(.el-dialog) {
  margin-top: 0 !important;
  display: flex;
  flex-direction: column;
  max-height: 88vh;
}

.mcp-view :deep(.el-dialog .el-dialog__body) {
  max-height: calc(88vh - 120px);
  overflow-y: auto;
  padding-right: 28px;
}

.mcp-view :deep(.el-dialog .el-dialog__header) {
  flex-shrink: 0;
}

.mcp-view :deep(.el-dialog .el-dialog__footer) {
  flex-shrink: 0;
}
</style>
