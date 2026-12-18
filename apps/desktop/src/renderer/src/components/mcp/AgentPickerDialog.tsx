import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  CircleAlert,
  Code2,
  Loader2,
  Terminal,
  TriangleAlert,
  type LucideIcon
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  McpAgentConfigureResult,
  McpAgentId,
  McpAgentStatus,
  McpAgentView,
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

const AGENT_ICONS: Record<McpAgentId, LucideIcon> = {
  'trae-cn': Code2,
  dsh: Terminal
}

const STATUS_META: Record<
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

const TRANSPORT_LABEL: Record<McpTransport, string> = {
  stdio: 'stdio',
  http: 'Streamable HTTP'
}

type ConfigureOutcome =
  | { ok: true; result: McpAgentConfigureResult }
  | { ok: false; message: string }

function isBlocked(agent: McpAgentView): boolean {
  return (
    !agent.available ||
    agent.status === 'unavailable' ||
    agent.status === 'invalid' ||
    agent.status === 'conflict'
  )
}

function actionLabel(agent: McpAgentView): string {
  if (!agent.available || agent.status === 'unavailable') return '不可用'
  if (agent.status === 'invalid') return '请先修复配置'
  if (agent.status === 'conflict') return '请先处理冲突'
  if (agent.status === 'disabled') return '点击启用'
  if (agent.status === 'outdated') return '点击更新'
  if (agent.status === 'configured') return '点击刷新'
  return '点击配置'
}

export function AgentPickerDialog({
  open,
  onOpenChange,
  transport
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  transport: McpTransport
}) {
  const queryClient = useQueryClient()
  const [pendingAgent, setPendingAgent] = useState<McpAgentId | null>(null)
  const [outcomes, setOutcomes] = useState<Partial<Record<McpAgentId, ConfigureOutcome>>>({})
  const busyRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setOutcomes({})
    setPendingAgent(null)
    busyRef.current = false
  }, [open, transport])

  const agents = useQuery({
    queryKey: ['settings', 'mcpAgents', transport],
    queryFn: () => window.flowtask.settings.mcpAgents({ transport }),
    enabled: open,
    staleTime: 0,
    refetchOnMount: 'always'
  })

  const configure = async (agent: McpAgentView) => {
    if (busyRef.current || isBlocked(agent)) return
    busyRef.current = true
    setPendingAgent(agent.id)
    setOutcomes((current) => {
      const next = { ...current }
      delete next[agent.id]
      return next
    })
    try {
      const result = await window.flowtask.settings.configureMcpAgent({
        agent: agent.id,
        transport
      })
      setOutcomes((current) => ({ ...current, [agent.id]: { ok: true, result } }))
      toast.success(result.notice)
      await queryClient.invalidateQueries({ queryKey: ['settings', 'mcpAgents', transport] })
    } catch (error) {
      const message = errorMessage(error)
      setOutcomes((current) => ({ ...current, [agent.id]: { ok: false, message } }))
      toast.error(message)
    } finally {
      busyRef.current = false
      setPendingAgent(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="mcp-agent-picker">
        <DialogHeader>
          <DialogTitle>选择 Agent</DialogTitle>
          <DialogDescription>
            将当前 MCP 配置（{TRANSPORT_LABEL[transport]}）写入所选 Agent 的全局配置。点击 Agent
            后立即写入，不需要先复制配置。
          </DialogDescription>
        </DialogHeader>

        {transport === 'http' ? (
          <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <p>HTTP 配置包含当前 API 令牌，会写入所选 Agent 的全局配置文件。不需要令牌时推荐使用 stdio。</p>
          </div>
        ) : null}

        {agents.isPending ? (
          <LoadingState label="正在检测 Agent…" />
        ) : agents.isError ? (
          <ErrorState
            message={errorMessage(agents.error)}
            onRetry={() => void agents.refetch()}
          />
        ) : (
          <div className="grid gap-3">
            {agents.data.agents.map((agent) => {
              const Icon = AGENT_ICONS[agent.id]
              const status = STATUS_META[agent.status]
              const outcome = outcomes[agent.id]
              const pending = pendingAgent === agent.id
              const blocked = isBlocked(agent) || pendingAgent !== null
              return (
                <div key={agent.id} className="grid gap-2">
                  <button
                    type="button"
                    data-testid={`mcp-agent-${agent.id}`}
                    aria-label={`立即配置 ${agent.name}`}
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
                        <Badge variant={status.variant} data-testid={`mcp-agent-status-${agent.id}`}>
                          {status.label}
                        </Badge>
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                        {agent.description}
                      </span>
                      <span className="mt-1 block break-all font-mono text-[11px] leading-relaxed text-muted-foreground/80">
                        {agent.configPath || '尚未解析到 Agent 用户目录'}
                      </span>
                      {agent.message ? (
                        <span className="mt-1 block text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                          {agent.message}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 self-center text-[11px] font-medium text-primary">
                      {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                      {pending ? '写入中…' : actionLabel(agent)}
                    </span>
                  </button>
                  {outcome ? (
                    <div
                      data-testid={`mcp-agent-result-${agent.id}`}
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
                        <p>{outcome.ok ? outcome.result.notice : outcome.message}</p>
                        {outcome.ok ? (
                          <p className="mt-1 break-all font-mono text-[11px] opacity-80">
                            {outcome.result.configPath}
                          </p>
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
