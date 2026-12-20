import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  Info,
  Loader2,
  Lock,
  Plus,
  Settings2
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  AgentSkillStatus,
  AgentSkillView,
  McpAgentId,
  McpAgentStatus,
  McpAgentView,
  McpTransport
} from '@flowtask/contracts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { AgentPickerDialog } from '@/components/mcp/AgentPickerDialog'
import { useSettings } from '@/hooks/useSettings'
import { copyText, errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

interface StatusMeta {
  label: string
  tone: BadgeTone
}

const MCP_STATUS_META: Record<McpAgentStatus, StatusMeta> = {
  unavailable: { label: '未检测到', tone: 'neutral' },
  not_configured: { label: '未配置', tone: 'warning' },
  configured: { label: '已写入', tone: 'success' },
  outdated: { label: '需要更新', tone: 'warning' },
  disabled: { label: '已停用', tone: 'warning' },
  conflict: { label: '存在冲突', tone: 'danger' },
  invalid: { label: '配置无效', tone: 'danger' }
}

const SKILL_STATUS_META: Record<AgentSkillStatus, StatusMeta> = {
  unavailable: { label: '未检测到', tone: 'neutral' },
  not_installed: { label: '未安装', tone: 'warning' },
  installed: { label: '已安装', tone: 'success' },
  outdated: { label: '需要更新', tone: 'warning' },
  conflict: { label: '存在冲突', tone: 'danger' },
  invalid: { label: '配置无效', tone: 'danger' }
}

interface McpToolInfo {
  name: string
  summary: string
  wide?: boolean
}

// 与 packages/api/src/tool-registry.ts 的固定工具清单保持一致，只读展示。
const MCP_TOOLS: readonly McpToolInfo[] = [
  {
    name: 'get_next_task',
    summary: '按 position、依赖、blockDeep 与子树回溯规则返回下一个可执行任务及路径；不修改任务状态。'
  },
  {
    name: 'query_tasks',
    summary: '按 detail / tree / list 查询任务详情、任务树或筛选列表。'
  },
  {
    name: 'manage_tasks',
    summary: '创建、更新、移动任务，设置依赖、维护验收标准并上报进度。'
  },
  {
    name: 'submit_acceptance',
    summary: '提交任务级验收；失败标准会自动生成问题。'
  },
  {
    name: 'manage_issues',
    summary: '查询、获取、创建与验证问题。'
  },
  {
    name: 'record_evidence',
    summary: '记录笔记、链接与 Git 提交证据。'
  },
  {
    name: 'manage_brainstorms',
    summary: '查看头脑风暴与节点；外部 AI 只能提议，采纳后才进入正式内容。',
    wide: true
  }
]

const WRITE_SCOPE = [
  '只更新 FlowTask 自己的 MCP 条目，不覆盖其他 MCP 配置。',
  '不写入工作区文件，不改动用户自建 Skill 或关联文件。',
  '所有连接只使用 127.0.0.1 本地回环地址。'
] as const

function badgeClassName(tone: BadgeTone): string {
  return cn('ts-badge', tone !== 'neutral' && `ts-badge--${tone}`)
}

function isAgentBlocked(agent: McpAgentView): boolean {
  return (
    !agent.available ||
    agent.status === 'unavailable' ||
    agent.status === 'invalid' ||
    agent.status === 'conflict'
  )
}

function agentActionLabel(agent: McpAgentView): string {
  if (!agent.available || agent.status === 'unavailable') return '不可用'
  if (agent.status === 'invalid') return '请先修复配置'
  if (agent.status === 'conflict') return '请先处理冲突'
  if (agent.status === 'disabled') return '启用'
  if (agent.status === 'outdated') return '更新'
  if (agent.status === 'configured') return '刷新'
  return '配置'
}

function summarizeSkillStatus(
  agents: AgentSkillView[] | undefined,
  pending: boolean,
  failed: boolean
): StatusMeta {
  if (pending) return { label: '检测中', tone: 'neutral' }
  if (failed || !agents) return { label: '未知', tone: 'neutral' }
  if (agents.length === 0) return { label: '未检测到', tone: 'neutral' }
  const available = agents.filter(
    (agent) => agent.available && agent.status !== 'unavailable'
  )
  if (available.length === 0) return { label: '未检测到', tone: 'neutral' }
  if (available.some((agent) => agent.status === 'invalid')) {
    return { label: '配置无效', tone: 'danger' }
  }
  if (available.some((agent) => agent.status === 'conflict')) {
    return { label: '存在冲突', tone: 'danger' }
  }
  const installed = available.filter((agent) => agent.status === 'installed').length
  if (installed === available.length) return { label: '已安装', tone: 'success' }
  if (available.some((agent) => agent.status === 'outdated')) {
    return { label: '需要更新', tone: 'warning' }
  }
  if (installed > 0) return { label: '部分已安装', tone: 'warning' }
  return { label: '未安装', tone: 'warning' }
}

export function McpConfigPage() {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const [mcpTransport, setMcpTransport] = useState<McpTransport>('stdio')
  const [agentPickerOpen, setAgentPickerOpen] = useState(false)
  const [skillPickerOpen, setSkillPickerOpen] = useState(false)
  const [pendingAgent, setPendingAgent] = useState<McpAgentId | null>(null)
  const busyAgentRef = useRef(false)

  const mcpConfig = useQuery({
    queryKey: ['settings', 'mcpConfig', mcpTransport],
    queryFn: () => window.flowtask.settings.mcpConfig({ transport: mcpTransport }),
    enabled: Boolean(settings.data)
  })

  // 页面返回完整 Agent 视图，与 AgentPickerDialog 的 PickerAgent 数组形态不同，
  // 因此使用独立查询键；弹窗按前缀失效查询时仍会刷新这里的概览数据。
  const mcpAgents = useQuery({
    queryKey: ['settings', 'mcpAgents', mcpTransport, 'overview'],
    queryFn: () => window.flowtask.settings.mcpAgents({ transport: mcpTransport }),
    enabled: Boolean(settings.data),
    staleTime: 0,
    refetchOnMount: 'always'
  })

  const agentSkills = useQuery({
    queryKey: ['settings', 'agentSkills', 'overview'],
    queryFn: () => window.flowtask.settings.agentSkills(),
    enabled: Boolean(settings.data),
    staleTime: 0,
    refetchOnMount: 'always'
  })

  if (settings.isLoading) {
    return (
      <div className="ft-content h-full">
        <LoadingState label="加载 MCP 配置…" />
      </div>
    )
  }
  if (settings.isError || !settings.data) {
    return (
      <div className="ft-content h-full">
        <ErrorState
          message={settings.error ? errorMessage(settings.error) : 'MCP 配置加载失败'}
          onRetry={() => void settings.refetch()}
        />
      </div>
    )
  }

  const data = settings.data
  const port = data.actualPort ?? data.configuredPort
  const endpoint = `http://127.0.0.1:${port}/mcp`
  const running = data.serverRunning
  const skillState = summarizeSkillStatus(
    agentSkills.data?.agents,
    agentSkills.isPending,
    agentSkills.isError
  )
  const agentCountLabel = mcpAgents.isPending
    ? '检测中'
    : mcpAgents.isError || !mcpAgents.data
      ? '未知'
      : `${mcpAgents.data.agents.length} 个`
  const mcpJson = mcpConfig.data?.json ?? ''
  const mcpConfigError = mcpConfig.isError ? errorMessage(mcpConfig.error) : null
  const configLoading = mcpConfig.isPending

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text)
    if (ok) toast.success(`${label}已复制`)
    else toast.error('复制失败，请手动选择文本复制')
  }

  const configureAgent = async (agent: McpAgentView) => {
    if (busyAgentRef.current || isAgentBlocked(agent)) return
    busyAgentRef.current = true
    setPendingAgent(agent.id)
    try {
      const result = await window.flowtask.settings.configureMcpAgent({
        agent: agent.id,
        transport: mcpTransport
      })
      toast.success(result.notice)
      await queryClient.invalidateQueries({
        queryKey: ['settings', 'mcpAgents', mcpTransport]
      })
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      busyAgentRef.current = false
      setPendingAgent(null)
    }
  }

  const skillLabelFor = (agentId: McpAgentId): string => {
    if (agentSkills.isPending) return '检测中'
    if (agentSkills.isError || !agentSkills.data) return '未知'
    const agent = agentSkills.data.agents.find((item) => item.id === agentId)
    return agent ? SKILL_STATUS_META[agent.status].label : '未知'
  }

  return (
    <div className="ft-content h-full">
      <div className="ft-page-head">
        <div>
          <h2>MCP 配置</h2>
          <p>
            将外部 IDE 与 AI 客户端接入本地 FlowTask MCP 服务，并安装 Skill 让 AI
            知道如何调用。复制配置不会写入文件；一键配置会写入所选 Agent
            的全局配置，不会写入工作区文件。
          </p>
        </div>
      </div>

      <div className="ft-card ft-statusbar">
        <div className="ft-statuscell">
          <span className="ft-statuslabel">本地 MCP 服务</span>
          <span className="ft-statusvalue">
            <span
              className={cn(
                'ft-dot',
                running ? 'ft-dot--green' : 'ft-dot--red'
              )}
            />
            {running ? '运行中' : '未运行'}
          </span>
          <span className="ft-statusnote ft-mono">
            {running ? endpoint : `服务未运行 · 配置端口 ${data.configuredPort}`}
          </span>
        </div>
        <div className="ft-statuscell">
          <span className="ft-statuslabel">接入方式</span>
          <span className="ft-statusvalue">stdio · Streamable HTTP</span>
          <span className="ft-statusnote">
            stdio 不写令牌；HTTP 请求头携带当前令牌
          </span>
        </div>
        <div className="ft-statuscell">
          <span className="ft-statuslabel">工具边界</span>
          <span className="ft-statusvalue">
            固定 {MCP_TOOLS.length} 个粗粒度工具
          </span>
          <span className="ft-statusnote">
            外部 AI 只能提议，不能越过人工验收边界
          </span>
        </div>
      </div>

      <div className="ft-mcp-grid">
        <div className="ft-stack">
          <section className="ft-card" aria-labelledby="mcp-config-title">
            <div className="ft-card-head">
              <h3 id="mcp-config-title">MCP 接入配置</h3>
              <button
                type="button"
                className="ts-btn ts-btn--primary ts-btn--sm"
                data-testid="mcp-one-click"
                onClick={() => setAgentPickerOpen(true)}
              >
                <Plus className="ts-icon" />
                一键配置
              </button>
            </div>
            <div className="ft-cardbody">
              <p className="ft-configdesc">
                按当前选中的传输方式生成配置。一键配置会按 Agent
                写入全局配置并保留已有条目；复制配置不会修改任何本地文件。
              </p>
              <Tabs
                value={mcpTransport}
                onValueChange={(value) => setMcpTransport(value as McpTransport)}
              >
                <TabsList className="ts-tabs ft-tabbar" aria-label="传输方式">
                  <TabsTrigger
                    value="stdio"
                    className={cn(
                      'ts-tab',
                      mcpTransport === 'stdio' && 'ts-tab--active'
                    )}
                  >
                    stdio 配置
                  </TabsTrigger>
                  <TabsTrigger
                    value="http"
                    className={cn(
                      'ts-tab',
                      mcpTransport === 'http' && 'ts-tab--active'
                    )}
                  >
                    Streamable HTTP 配置
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="stdio" className="ft-codepanel">
                  <p className="ft-codehint">
                    无需填写令牌。适合 Trae CN、Cursor 等支持 command / args / env
                    的 MCP 客户端。
                  </p>
                  <ConfigBlock
                    label="mcp.json · stdio"
                    json={mcpJson}
                    loading={configLoading}
                    error={mcpConfigError}
                    onCopy={() => void copy(mcpJson, 'stdio 配置')}
                  />
                  <div className="ft-codenote">
                    <Info className="ts-icon" aria-hidden="true" />
                    <span>
                      stdio
                      配置以 Electron
                      可执行文件启动单文件桥接脚本；桥进程通过 FLOWTASK_DATA_DIR
                      读取本机配置，不在配置中携带令牌。复制不会写入任何文件，一键配置写入所选
                      Agent 的全局配置。
                    </span>
                  </div>
                </TabsContent>
                <TabsContent value="http" className="ft-codepanel">
                  <p className="ft-codehint">
                    使用 Streamable HTTP
                    传输，请求头携带当前令牌。令牌轮换或端口变更后需要重新复制。
                  </p>
                  <ConfigBlock
                    label="mcp.json · Streamable HTTP"
                    json={mcpJson}
                    loading={configLoading}
                    error={mcpConfigError}
                    onCopy={() => void copy(mcpJson, 'HTTP 配置')}
                  />
                  <div className="ft-codenote">
                    <Lock className="ts-icon" aria-hidden="true" />
                    <span>
                      令牌保存在本机 config.json，不会写入数据库或日志。此配置包含当前
                      API 令牌，令牌轮换或端口变更后请重新复制或一键更新对应配置。
                    </span>
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          </section>

          <section className="ft-card" aria-labelledby="mcp-tools-title">
            <div className="ft-card-head">
              <h3 id="mcp-tools-title">{MCP_TOOLS.length} 个固定工具</h3>
              <span className="ts-badge">只读目录</span>
            </div>
            <div className="ft-toolgrid">
              {MCP_TOOLS.map((tool) => (
                <div
                  key={tool.name}
                  className={cn('ft-tool', tool.wide && 'ft-tool--wide')}
                >
                  <strong>{tool.name}</strong>
                  <span>{tool.summary}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <aside className="ft-stack">
          <section className="ft-card" aria-labelledby="mcp-skill-title">
            <div className="ft-card-head">
              <h3 id="mcp-skill-title">AI 使用 Skill</h3>
              <span className={badgeClassName(skillState.tone)}>
                {skillState.label}
              </span>
            </div>
            <div className="ft-cardbody">
              <p className="ft-configdesc">
                MCP 提供工具，但 AI 还需要 Skill
                才知道何时领取任务、更新状态、记录证据、提交验收和处理问题。两个步骤相互独立；已完成
                MCP 一键配置的 Agent，直接安装 Skill 即可。
              </p>
              <div className="ft-skill-state">
                <strong>
                  <code>flowtask</code> Skill
                </strong>
                <button
                  type="button"
                  className="ts-btn ts-btn--secondary ts-btn--sm"
                  data-testid="agent-skill-install"
                  onClick={() => setSkillPickerOpen(true)}
                >
                  <Download className="ts-icon" />
                  一键安装 Skill
                </button>
              </div>
              <p className="ft-tiny ft-muted">
                FlowTask 的{' '}
                <code className="rounded bg-muted px-1">flowtask</code> Skill
                会写入所选 Agent 的全局 skills
                目录。安装后请新开对话；如果 Agent 没有显示 Skill，请完全退出并重启该
                Agent。
              </p>
            </div>
          </section>

          <section className="ft-card" aria-labelledby="mcp-agents-title">
            <div className="ft-card-head">
              <h3 id="mcp-agents-title">Agent 接入</h3>
              <span className="ts-badge">{agentCountLabel}</span>
            </div>
            {mcpAgents.isPending ? (
              <div className="ft-agentlist">
                <div className="ft-agentrow">
                  <span className="ft-agentmeta">正在检测 Agent…</span>
                </div>
              </div>
            ) : mcpAgents.isError ? (
              <div className="ft-agentlist">
                <div className="ft-agentrow">
                  <div className="ft-agentname">
                    <CircleAlert className="ts-icon" />
                    <span className="ft-agentmeta">
                      Agent 状态未知：{errorMessage(mcpAgents.error)}
                    </span>
                  </div>
                  <div className="ft-btnrow">
                    <button
                      type="button"
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      onClick={() => void mcpAgents.refetch()}
                    >
                      重试
                    </button>
                  </div>
                </div>
              </div>
            ) : mcpAgents.data.agents.length === 0 ? (
              <div className="ft-agentlist">
                <div className="ft-agentrow">
                  <span className="ft-agentmeta">未检测到支持的 Agent。</span>
                </div>
              </div>
            ) : (
              <div className="ft-agentlist">
                {mcpAgents.data.agents.map((agent) => {
                  const status = MCP_STATUS_META[agent.status]
                  const blocked = isAgentBlocked(agent)
                  const pending = pendingAgent === agent.id
                  const busy = pendingAgent !== null
                  return (
                    <div
                      key={agent.id}
                      className="ft-agentrow"
                      title={[agent.description, agent.message, agent.configPath]
                        .filter(Boolean)
                        .join('\n')}
                    >
                      <div>
                        <div className="ft-agentname">{agent.name}</div>
                        <div className="ft-agentmeta">
                          全局 MCP 配置 · Skill {skillLabelFor(agent.id)}
                        </div>
                      </div>
                      <div className="ft-btnrow">
                        <span
                          className={badgeClassName(status.tone)}
                          aria-label={`${agent.name} MCP 状态`}
                        >
                          {status.label}
                        </span>
                        <button
                          type="button"
                          className={cn(
                            'ts-btn ts-btn--sm',
                            agent.status === 'configured'
                              ? 'ts-btn--ghost'
                              : 'ts-btn--secondary'
                          )}
                          aria-label={`${agentActionLabel(agent)} ${agent.name} MCP 配置`}
                          disabled={blocked || busy}
                          onClick={() => void configureAgent(agent)}
                        >
                          {pending ? (
                            <Loader2 className="ts-icon animate-spin" />
                          ) : null}
                          {pending ? '写入中…' : agentActionLabel(agent)}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="ft-card" aria-labelledby="mcp-scope-title">
            <div className="ft-card-head">
              <h3 id="mcp-scope-title">写入范围</h3>
              <span className="ts-badge">安全边界</span>
            </div>
            <div className="ft-scope">
              {WRITE_SCOPE.map((item) => (
                <div key={item} className="ft-scope-row">
                  <CheckCircle2 className="ts-icon" aria-hidden="true" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </section>

          <div className="ft-endnote">
            <span>
              API
              令牌与本地服务端口在设置中管理；旋转令牌或修改端口后，请回到这里重新复制或一键更新对应配置。
            </span>
            <Link
              to="/settings"
              className="ts-btn ts-btn--secondary ts-btn--sm"
            >
              <Settings2 className="ts-icon" />
              前往设置
            </Link>
          </div>
        </aside>
      </div>

      <AgentPickerDialog
        open={agentPickerOpen}
        onOpenChange={setAgentPickerOpen}
        transport={mcpTransport}
      />
      <AgentPickerDialog
        open={skillPickerOpen}
        onOpenChange={setSkillPickerOpen}
        mode="skill"
      />
    </div>
  )
}

function ConfigBlock({
  label,
  json,
  loading,
  error,
  onCopy
}: {
  label: string
  json: string
  loading: boolean
  error: string | null
  onCopy: () => void
}) {
  return (
    <div className="ft-codeblock">
      <div className="ft-codehead">
        <span>{label}</span>
        <button
          type="button"
          className="ts-btn ts-btn--ghost ts-btn--sm"
          onClick={onCopy}
          disabled={loading || Boolean(error) || !json}
        >
          <Copy className="ts-icon" aria-hidden="true" />
          复制配置
        </button>
      </div>
      {error ? (
        <div className="ft-code">配置生成失败：{error}</div>
      ) : loading ? (
        <div className="ft-code">生成配置…</div>
      ) : (
        <pre className="ft-code">{json}</pre>
      )}
    </div>
  )
}
