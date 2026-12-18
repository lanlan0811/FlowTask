import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Inbox,
  ListChecks,
  PlayCircle,
  ScrollText,
  Sparkles,
  TriangleAlert
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EmptyState, LoadingState } from '@/components/common/EmptyState'
import { TaskStatusBadge } from '@/components/common/Badges'
import { useTasksTree } from './TasksLayout'
import { flattenTree } from '@/lib/tree'
import { formatShortTime, errorMessage } from '@/lib/format'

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
            <h2 className="text-xl font-semibold tracking-tight">任务总览</h2>
            <p className="mt-1 text-sm text-muted-foreground">选择一个任务查看验收、问题、证据与 Git 记录。</p>
          </div>
          <Badge variant="outline">本地优先 · 自动审计</Badge>
        </div>

        <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
          <MetricCard label="全部任务" value={counts.total} icon={ListChecks} tone="text-primary" />
          <MetricCard label="待办" value={counts.pending} icon={Clock3} tone="text-slate-500" />
          <MetricCard label="进行中" value={counts.inProgress} icon={PlayCircle} tone="text-sky-600" />
          <MetricCard label="已完成" value={counts.completed} icon={CheckCircle2} tone="text-emerald-600" />
          <MetricCard label="已到期未完成" value={counts.due} icon={TriangleAlert} tone="text-red-600" />
        </div>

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
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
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
                      <div className="mt-0.5 font-semibold">{next.data.task.title}</div>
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
            <CardContent className="grid gap-2">
              {logs.isLoading ? (
                <LoadingState label="加载日志…" />
              ) : (logs.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">还没有操作记录。</p>
              ) : (
                logs.data?.items.map((log) => (
                  <div key={log.id} className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline">{log.action}</Badge>
                      <span>{formatShortTime(log.createdAt)}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-sm">{log.summary}</div>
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
          <CardContent className="grid gap-2 text-sm leading-relaxed text-muted-foreground md:grid-cols-3">
            <div className="rounded-lg border border-border/70 p-3">
              <div className="mb-1 font-medium text-foreground">顺序与依赖</div>
              同级任务只按 position 排序；依赖未满足的任务及其子树会被跳过，cancelled 视为阻塞。
            </div>
            <div className="rounded-lg border border-border/70 p-3">
              <div className="mb-1 font-medium text-foreground">blockDeep</div>
              开启后先执行任务自身，自身未完成前不深入子任务；完成后仍可继续调度未完成的子树。
            </div>
            <div className="rounded-lg border border-border/70 p-3">
              <div className="mb-1 font-medium text-foreground">双层验收</div>
              任务级验收失败会生成问题清单；问题全部解决后，仍需重新提交任务级验收才能完成。
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function MetricCard({
  label,
  value,
  icon: Icon,
  tone
}: {
  label: string
  value: number
  icon: typeof ListChecks
  tone: string
}) {
  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-3 p-4">
        <div>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="mt-1 text-2xl font-semibold tracking-tight">{value}</div>
        </div>
        <div className="flex size-9 items-center justify-center rounded-lg bg-muted">
          <Icon className={`size-4 ${tone}`} />
        </div>
      </CardContent>
    </Card>
  )
}
