import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  CheckCircle2,
  CircleAlert,
  Code2,
  Info,
  Loader2,
  Terminal,
  TriangleAlert,
  type LucideIcon
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  AgentSkillStatus,
  McpAgentId,
  McpAgentStatus,
  McpTransport
} from '@flowtask/contracts'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { errorMessage } from '@/lib/format'

type AgentSetupMode = 'mcp' | 'skill'

const AGENT_ICONS: Record<McpAgentId, LucideIcon> = {
  'trae-cn': Code2,
  dsh: Terminal,
  codex: Bot
}

const MCP_STATUS_META: Record<
  McpAgentStatus,
  { label: string; variant: NonNullable<BadgeProps['variant']> }
> = {
  unavailable: { label: '未检测到', variant: 'muted' },
  not_configured: { label: '未配置', variant: 'outline' },
  configured: { label: '已写入', variant: 'success' },
  outdated: { label: '需要更新', variant: 'warning' },
  disabled: { label: '已停用', variant: 'warning' },
  conflict: { label: '存在冲突', variant: 'danger' },
  invalid: { label: '配置无效', variant: 'danger' }
}

const SKILL_STATUS_META: Record<
  AgentSkillStatus,
  { label: string; variant: NonNullable<BadgeProps['variant']> }
> = {
  unavailable: { label: '未检测到', variant: 'muted' },
  not_installed: { label: '未安装', variant: 'outline' },
  installed: { label: '已安装', variant: 'success' },
  outdated: { label: '需要更新', variant: 'warning' },
  conflict: { label: '存在冲突', variant: 'danger' },
  invalid: { label: '配置无效', variant: 'danger' }
}

const TRANSPORT_LABEL: Record<McpTransport, string> = {
  stdio: 'stdio',
  http: 'Streamable HTTP'
}

interface PickerAgent {
  id: McpAgentId
  name: string
  description: string
  path: string
  available: boolean
  status: McpAgentStatus | AgentSkillStatus
  message?: string
}

type ConfigureOutcome =
  | { ok: true; notice: string; path: string }
  | { ok: false; message: string }

function isBlocked(agent: PickerAgent): boolean {
  return (
    !agent.available ||
    agent.status === 'unavailable' ||
    agent.status === 'invalid' ||
    agent.status === 'conflict'
  )
}

function actionLabel(mode: AgentSetupMode, agent: PickerAgent): string {
  if (!agent.available || agent.status === 'unavailable') return '不可用'
  if (agent.status === 'invalid') return '请先修复配置'
  if (agent.status === 'conflict') return '请先处理冲突'
  if (mode === 'mcp') {
    if (agent.status === 'disabled') return '点击启用'
    if (agent.status === 'outdated') return '点击更新'
    if (agent.status === 'configured') return '点击刷新'
    return '点击配置'
  }
  if (agent.status === 'outdated') return '点击更新'
  if (agent.status === 'installed') return '点击刷新'
  return '点击安装'
}

export function AgentPickerDialog({
  open,
  onOpenChange,
  mode = 'mcp',
  transport
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode?: AgentSetupMode
  transport?: McpTransport
}) {
  const queryClient = useQueryClient()
  const [pendingAgent, setPendingAgent] = useState<McpAgentId | null>(null)
  const [outcomes, setOutcomes] = useState<Partial<Record<McpAgentId, ConfigureOutcome>>>({})
  const busyRef = useRef(false)
  const effectiveTransport = transport ?? 'stdio'
  const queryKey =
    mode === 'mcp'
      ? (['settings', 'mcpAgents', effectiveTransport] as const)
      : (['settings', 'agentSkills'] as const)

  useEffect(() => {
    if (!open) return
    setOutcomes({})
    setPendingAgent(null)
    busyRef.current = false
  }, [open, mode, effectiveTransport])

  const agents = useQuery({
    queryKey,
    queryFn: async (): Promise<PickerAgent[]> => {
      if (mode === 'mcp') {
        const result = await window.flowtask.settings.mcpAgents({
          transport: effectiveTransport
        })
        return result.agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          description: agent.description,
          path: agent.configPath,
          available: agent.available,
          status: agent.status,
          ...(agent.message ? { message: agent.message } : {})
        }))
      }
      const result = await window.flowtask.settings.agentSkills()
      return result.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        path: agent.skillPath,
        available: agent.available,
        status: agent.status,
        ...(agent.message ? { message: agent.message } : {})
      }))
    },
    enabled: open,
    staleTime: 0,
    refetchOnMount: 'always'
  })

  const configure = async (agent: PickerAgent) => {
    if (busyRef.current || isBlocked(agent)) return
    busyRef.current = true
    setPendingAgent(agent.id)
    setOutcomes((current) => {
      const next = { ...current }
      delete next[agent.id]
      return next
    })
    try {
      let outcome: ConfigureOutcome
      if (mode === 'mcp') {
        const result = await window.flowtask.settings.configureMcpAgent({
          agent: agent.id,
          transport: effectiveTransport
        })
        outcome = { ok: true, notice: result.notice, path: result.configPath }
      } else {
        const result = await window.flowtask.settings.installAgentSkill({ agent: agent.id })
        outcome = { ok: true, notice: result.notice, path: result.skillPath }
      }
      setOutcomes((current) => ({ ...current, [agent.id]: outcome }))
      toast.success(outcome.notice)
      await queryClient.invalidateQueries({ queryKey })
    } catch (error) {
      const message = errorMessage(error)
      setOutcomes((current) => ({ ...current, [agent.id]: { ok: false, message } }))
      toast.error(message)
    } finally {
      busyRef.current = false
      setPendingAgent(null)
    }
  }

  const pickerTestId = mode === 'mcp' ? 'mcp-agent-picker' : 'agent-skill-picker'
  const cardPrefix = mode === 'mcp' ? 'mcp-agent' : 'agent-skill'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={pickerTestId}>
        <DialogHeader>
          <DialogTitle>
            {mode === 'mcp' ? '选择 Agent' : '选择 Agent 安装 Skill'}
          </DialogTitle>
          <DialogDescription>
            {mode === 'mcp'
              ? `将当前 MCP 配置（${TRANSPORT_LABEL[effectiveTransport]}）写入所选 Agent 的全局配置。点击 Agent 后立即写入，不需要先复制配置。`
              : '将 FlowTask 的 flowtask Skill 安装到所选 Agent 的全局 skills 目录，AI 会据此使用 FlowTask MCP。点击 Agent 后立即安装。'}
          </DialogDescription>
        </DialogHeader>

        {mode === 'mcp' ? (
          effectiveTransport === 'http' ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>HTTP 配置包含当前 API 令牌，会写入所选 Agent 的全局配置文件。不需要令牌时推荐使用 stdio。</p>
            </div>
          ) : null
        ) : (
          <div className="flex gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              只写入所选 Agent 的 skills 目录，其他 Skill 不受影响。由 FlowTask 管理的
              flowtask Skill 在更新时会被替换。
            </p>
          </div>
        )}

        {agents.isPending ? (
          <LoadingState label={mode === 'mcp' ? '正在检测 Agent…' : '正在检测 Skill…'} />
        ) : agents.isError ? (
          <ErrorState
            message={errorMessage(agents.error)}
            onRetry={() => void agents.refetch()}
          />
        ) : (
          <div className="grid gap-3">
            {agents.data.map((agent) => {
              const Icon = AGENT_ICONS[agent.id]
              const status =
                mode === 'mcp'
                  ? MCP_STATUS_META[agent.status as McpAgentStatus]
                  : SKILL_STATUS_META[agent.status as AgentSkillStatus]
              const outcome = outcomes[agent.id]
              const pending = pendingAgent === agent.id
              const blocked = isBlocked(agent) || pendingAgent !== null
              return (
                <div key={agent.id} className="grid gap-2">
                  <button
                    type="button"
                    data-testid={`${cardPrefix}-${agent.id}`}
                    aria-label={
                      mode === 'mcp'
                        ? `将当前 MCP 配置写入 ${agent.name}`
                        : `安装 FlowTask Skill 到 ${agent.name}`
                    }
                    disabled={blocked}
                    onClick={() => void configure(agent)}
                    className="group flex w-full items-start gap-3 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border disabled:hover:bg-card"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-primary">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{agent.name}</span>
                        <Badge
                          variant={status.variant}
                          data-testid={`${cardPrefix}-status-${agent.id}`}
                        >
                          {status.label}
                        </Badge>
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                        {agent.description}
                      </span>
                      <span className="mt-1 block break-all font-mono text-[11px] leading-relaxed text-muted-foreground/80">
                        {agent.path || '尚未解析到 Agent 用户目录'}
                      </span>
                      {agent.message ? (
                        <span className="mt-1 block text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                          {agent.message}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 self-center text-[11px] font-medium text-primary">
                      {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                      {pending
                        ? mode === 'mcp'
                          ? '写入中…'
                          : '安装中…'
                        : actionLabel(mode, agent)}
                    </span>
                  </button>
                  {outcome ? (
                    <div
                      data-testid={`${cardPrefix}-result-${agent.id}`}
                      role={outcome.ok ? 'status' : 'alert'}
                      className={
                        outcome.ok
                          ? 'flex gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs leading-relaxed text-emerald-800 dark:text-emerald-200'
                          : 'flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs leading-relaxed text-destructive'
                      }
                    >
                      {outcome.ok ? (
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                      ) : (
                        <CircleAlert className="mt-0.5 size-4 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p>{outcome.ok ? outcome.notice : outcome.message}</p>
                        {outcome.ok ? (
                          <>
                            <p className="mt-1 break-all font-mono text-[11px] opacity-80">
                              {outcome.path}
                            </p>
                            <p className="mt-1 text-[11px] opacity-80">
                              {mode === 'mcp'
                                ? 'AI 还需要安装 Skill 才会主动使用此 MCP。'
                                : '若尚未配置 FlowTask MCP，请先完成 MCP 一键配置。'}
                            </p>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" size="sm">
              完成
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
