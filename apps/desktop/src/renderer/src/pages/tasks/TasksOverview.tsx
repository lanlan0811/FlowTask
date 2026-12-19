import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, Inbox, ScrollText, Sparkles } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EmptyState, LoadingState } from '@/components/common/EmptyState'
import { TaskStatusBadge } from '@/components/common/Badges'
import { useTasksTree } from './TasksLayout'
import { flattenTree } from '@/lib/tree'
import { formatShortTime, errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

export function TasksOverview() {
  const tree = useTasksTree()
  const flat = flattenTree(tree)
  const next = useQuery({
    queryKey: ['tasks', 'next'],
    queryFn: () => window.flowtask.tasks.next()
  })
  const logs = useQuery({
    queryKey: ['logs', 'audit', 'recent'],
    queryFn: () => window.flowtask.logs.audit({ limit: 8 })
  })
  const now = Date.now()
  const counts = {
    total: flat.length,
    pending: flat.filter((task) => task.status === 'pending').length,
    inProgress: flat.filter((task) => task.status === 'in_progress').length,
    completed: flat.filter((task) => task.status === 'completed').length,
    due: flat.filter(
      (task) =>
        task.dueAt &&
        new Date(task.dueAt).getTime() <= now &&
        (task.status === 'pending' || task.status === 'in_progress')
    ).length
  }

  if (flat.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-7">
        <EmptyState
          icon={Inbox}
          title="从第一个任务开始"
          description="在左侧新建根任务，或先到头脑风暴把想法整理成需求再生成任务树；也可以粘贴 Markdown 大纲批量拆解。"
          action={
            <Button asChild>
              <Link to="/brainstorms">
                打开头脑风暴
                <ArrowRight />
              </Link>
            </Button>
          }
          className="w-full max-w-xl"
        />
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="grid gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-medium tracking-tight">任务总览</h2>
            <p className="mt-1 text-sm text-muted-foreground">选择一个任务查看验收、问题、证据与 Git 记录。</p>
          </div>
          <Badge variant="outline">本地优先 · 自动审计</Badge>
        </div>

        <Card className="grid grid-cols-2 overflow-hidden lg:grid-cols-5">
          <MetricCell label="全部任务" value={counts.total} note={`${tree.length} 棵任务树`} dotClass="bg-primary" />
          <MetricCell label="待办" value={counts.pending} note="等待调度" dotClass="bg-muted-foreground/40" />
          <MetricCell label="进行中" value={counts.inProgress} note="正在执行" dotClass="bg-info" />
          <MetricCell label="已完成" value={counts.completed} note="已通过验收" dotClass="bg-success" />
          <MetricCell label="已到期未完成" value={counts.due} note="需要跟进" dotClass="bg-danger" warning />
        </Card>

        <div className="grid gap-5 xl:grid-cols-[1.2fr_0.9fr]">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-primary" />
                <CardTitle>下一个可执行任务</CardTitle>
              </div>
              {next.data ? <TaskStatusBadge status={next.data.task.status} /> : null}
            </CardHeader>
            <CardContent>
              {next.isLoading ? (
                <LoadingState label="计算中…" />
              ) : next.isError ? (
                <p className="text-sm text-destructive">计算失败：{errorMessage(next.error)}</p>
              ) : next.data ? (
                <div className="grid gap-3">
                  <div className="rounded-md border border-primary/20 bg-accent p-4">
                    <div className="text-xs text-muted-foreground">执行路径</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {next.data.path.map((item, index) => (
                        <span key={item.id} className="inline-flex items-center gap-1.5">
                          {index > 0 ? <span className="text-muted-foreground">/</span> : null}
                          <span>{item.title}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="text-muted-foreground">当前任务</div>
                      <div className="mt-0.5 font-medium">{next.data.task.title}</div>
                    </div>
                    <Button asChild>
                      <Link to={`/tasks/${next.data.task.id}`}>
                        查看详情
                        <ArrowRight />
                      </Link>
                    </Button>
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={CheckCircle2}
                  title="当前没有可调度任务"
                  description="所有任务可能已完成，或剩余任务的依赖尚未满足。"
                  className="min-h-36"
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ScrollText className="size-4 text-primary" />
                <CardTitle>最近操作</CardTitle>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/logs">全部日志</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid gap-0">
              {logs.isLoading ? (
                <LoadingState label="加载日志…" />
              ) : (logs.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">还没有操作记录。</p>
              ) : (
                logs.data?.items.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start justify-between gap-3 border-b border-border py-2.5 first:pt-0 last:border-b-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-sm leading-normal text-foreground">{log.summary}</div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{log.action}</div>
                    </div>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{formatShortTime(log.createdAt)}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>调度与验收规则</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm leading-normal text-muted-foreground md:grid-cols-3">
            <div className="rounded-md border border-border p-3">
              <div className="mb-1 font-medium text-foreground">顺序与依赖</div>
              同级任务只按 position 排序；依赖未满足的任务及其子树会被跳过，cancelled 视为阻塞。
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="mb-1 font-medium text-foreground">blockDeep</div>
              开启后先执行任务自身，自身未完成前不深入子任务；完成后仍可继续调度未完成的子树。
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="mb-1 font-medium text-foreground">双层验收</div>
              任务级验收失败会生成问题清单；问题全部解决后，仍需重新提交任务级验收才能完成。
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function MetricCell({
  label,
  value,
  note,
  dotClass,
  warning = false
}: {
  label: string
  value: number
  note: string
  dotClass: string
  warning?: boolean
}) {
  return (
    <div className="flex flex-col gap-1 border-b border-border p-4 last:border-b-0 lg:border-b-0 lg:border-r lg:last:border-r-0">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className={cn('size-2 shrink-0 rounded-full', dotClass)} />
        {label}
      </div>
      <div className={cn('text-[32px] font-normal leading-none tracking-tight', warning ? 'text-danger' : 'text-foreground')}>
        {value}
      </div>
      <div className="text-[11px] text-muted-foreground">{note}</div>
    </div>
  )
}
