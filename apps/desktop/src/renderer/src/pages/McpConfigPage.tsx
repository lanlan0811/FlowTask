import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  Info,
  Loader2,
  Lock,
  Plus,
  Settings2,
  ShieldCheck,
  SquareTerminal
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
import { buildExternalAiConfigPrompt } from '@/lib/mcp-prompt'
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
  const transportLabel = mcpTransport === 'stdio' ? 'stdio' : 'Streamable HTTP'
  const externalPrompt = buildExternalAiConfigPrompt(mcpTransport)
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
    else toast.error('复制失败，请重试')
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
    <div className="ft-content h-full ft-mcp-page">
      <div className="ft-page-head ft-mcp-head">
        <div className="ft-mcp-heading">
          <span className="ft-mcp-eyebrow">
            <SquareTerminal aria-hidden="true" />
            接入与配置
          </span>
          <h2>MCP 配置</h2>
          <p>
            让其他 IDE 与 AI 客户端接入只监听本机的 FlowTask MCP 服务。复制配置不会写入文件；一键配置只更新所选
            Agent 的全局配置，不覆盖其他 MCP 条目，也不改动工作区文件。
          </p>
        </div>
        <div className="ft-btnrow">
          <Link to="/skills" className="ts-btn ts-btn--secondary ts-btn--sm">
            <BookOpen className="ts-icon" aria-hidden="true" />
            查看 Skill 文档
            <ArrowUpRight className="ts-icon" aria-hidden="true" />
          </Link>
          <button
            type="button"
            className="ts-btn ts-btn--primary ts-btn--sm"
            data-testid="mcp-one-click"
            onClick={() => setAgentPickerOpen(true)}
          >
            <Plus className="ts-icon" aria-hidden="true" />
            一键配置
          </button>
        </div>
      </div>

      <section className="ft-card ft-mcp-overview" aria-label="MCP 接入概览">
        <div className={cn('ft-mcp-signal', running && 'ft-mcp-signal--running')}>
          <span className="ft-mcp-signalicon" aria-hidden="true">
            <SquareTerminal />
          </span>
          <div className="ft-mcp-signalcopy">
            <span className="ft-mcp-kicker">本地 MCP 服务</span>
            <strong>
              <span className={cn('ft-dot', running ? 'ft-dot--green' : 'ft-dot--red')} />
              {running ? '运行中' : '未运行'}
            </strong>
            <code>{running ? endpoint : `已停止 · 配置端口 ${data.configuredPort}`}</code>
          </div>
        </div>
        <div className="ft-mcp-metric">
          <span className="ft-mcp-kicker">可用传输方式</span>
          <strong>stdio · Streamable HTTP</strong>
          <span>stdio 不携带令牌；HTTP 请求头携带当前本地令牌。</span>
        </div>
        <div className="ft-mcp-metric">
          <span className="ft-mcp-kicker">已接入 AI 的 Skill</span>
          <strong>
            <span className={badgeClassName(skillState.tone)}>{skillState.label}</span>
          </strong>
          <span>工具接入与调用规范相互独立，可在技能页查看详情与归档。</span>
        </div>
      </section>

      <div className="ft-mcp-grid">
        <div className="ft-stack">
          <section
            className="ft-card ft-mcp-promptcard"
            aria-labelledby="mcp-prompt-title"
          >
            <div className="ft-card-head">
              <div className="ft-mcp-cardtitle">
                <span className="ft-mcp-step" aria-hidden="true">
                  01
                </span>
                <div>
                  <h3 id="mcp-prompt-title">给其他外部 AI 的配置提示词</h3>
                  <p>
                    把这段提示词和当前 MCP 配置一起发给其他 AI。提示词不读取也不包含配置内容、令牌或本机路径。
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                data-testid="mcp-prompt-copy"
                onClick={() => void copy(externalPrompt, '配置提示词')}
              >
                <Copy className="ts-icon" aria-hidden="true" />
                复制提示词
              </button>
            </div>
            <div className="ft-cardbody">
              <div className="ft-mcp-promptwrap">
                <pre className="ft-mcp-prompt" aria-label="外部 AI 配置提示词">
                  {externalPrompt}
                </pre>
              </div>
              <div className="ft-mcp-promptnotes">
                <span>
                  <ShieldCheck aria-hidden="true" />
                  提示词不含令牌、配置路径或可执行文件路径
                </span>
                <span>
                  <Lock aria-hidden="true" />
                  涉及 HTTP 令牌的配置由用户单独粘贴，不进入提示词
                </span>
              </div>
            </div>
          </section>

          <section
            className="ft-card ft-mcp-configcard"
            aria-labelledby="mcp-config-title"
          >
            <div className="ft-card-head">
              <div className="ft-mcp-cardtitle">
                <span className="ft-mcp-step" aria-hidden="true">
                  02
                </span>
                <div>
                  <h3 id="mcp-config-title">MCP 接入配置</h3>
                  <p>选择传输方式，复制完整配置，或直接写入受支持的 Agent 用户级配置。</p>
                </div>
              </div>
              <span className="ts-badge">当前 · {transportLabel}</span>
            </div>
            <div className="ft-cardbody">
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
                    无需填写令牌，适合支持 command / args / env 的 MCP 客户端。配置内容由用户复制，一键配置只写所选
                    Agent 的用户级配置。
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
                      stdio 配置以 Electron 可执行文件启动单文件桥接脚本，桥进程通过
                      FLOWTASK_DATA_DIR 读取本机配置，不在配置中携带令牌。复制不会写入任何文件。
                    </span>
                  </div>
                </TabsContent>
                <TabsContent value="http" className="ft-codepanel">
                  <p className="ft-codehint">
                    使用 Streamable HTTP 传输，请求头携带当前令牌。令牌轮换或端口变更后需要重新复制配置。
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
                      令牌保存在本机 config.json，不写入数据库或日志。此配置包含当前 API
                      令牌；复制前请确认接收方可信，令牌轮换或端口变更后请重新复制或一键更新。
                    </span>
                  </div>
                </TabsContent>
              </Tabs>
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
                MCP 提供工具，Skill 让 AI 知道何时领取任务、持续上报、提交验收与遵守调用节奏。两个步骤相互独立；已配置
                MCP 的 Agent 直接安装 Skill 即可。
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
                  <Download className="ts-icon" aria-hidden="true" />
                  一键安装 Skill
                </button>
              </div>
              <div className="ft-mcp-skilllinks">
                <Link to="/skills" className="ft-mcp-inline-link">
                  打开技能页
                  <ArrowUpRight className="ts-icon" aria-hidden="true" />
                </Link>
                <span>可复制 Markdown 原文或保存 flowtask-skill.zip</span>
              </div>
              <p className="ft-tiny ft-muted">
                一键安装会写入所选 Agent 的全局 skills 目录。安装后请新开对话；如果 Agent
                没有显示 Skill，请完全退出并重启该 Agent。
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
              API 令牌与本地服务端口在设置中管理；旋转令牌或修改端口后，请回到这里重新复制或一键更新对应配置。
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
