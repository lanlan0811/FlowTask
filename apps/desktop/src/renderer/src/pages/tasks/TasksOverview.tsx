import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Inbox,
  Layers,
  List,
  Lock,
  Play,
  Plus
} from 'lucide-react'
import { CanvasBadge } from '@/components/common/CanvasBadges'
import { useTasksActions, useTasksTree } from './TasksLayout'
import { flattenTree } from '@/lib/tree'
import { errorMessage, formatClockTime } from '@/lib/format'
import { TASK_STATUS_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const SOURCE_LABEL: Record<string, string> = {
  ui: '界面',
  rest: 'REST',
  mcp: 'MCP',
  fcvm: 'FCVM',
  mobile: '移动端',
  user: '用户',
  external: '外部'
}

export function TasksOverview() {
  const tree = useTasksTree()
  const { openNewTask, openOutline, openTemplateApply } = useTasksActions()
  const flat = flattenTree(tree)
  const next = useQuery({
    queryKey: ['tasks', 'next'],
    queryFn: () => window.flowtask.tasks.next()
  })
  const logs = useQuery({
    queryKey: ['logs', 'audit', 'recent'],
    queryFn: () => window.flowtask.logs.audit({ limit: 6, summaryOnly: true })
  })
  const now = Date.now()
  const dueTasks = flat.filter(
    (task) =>
      task.dueAt &&
      new Date(task.dueAt).getTime() <= now &&
      (task.status === 'pending' || task.status === 'in_progress')
  )
  const counts = {
    total: flat.length,
    pending: flat.filter((task) => task.status === 'pending').length,
    inProgress: flat.filter((task) => task.status === 'in_progress').length,
    completed: flat.filter((task) => task.status === 'completed').length,
    due: dueTasks.length
  }

  const header = (
    <div className="ft-page-head">
      <div>
        <h2>任务总览</h2>
        <p>
          {counts.total} 个任务，{tree.length} 棵任务树。
          {counts.due > 0
            ? ` 当前有 ${counts.due} 项已到期未完成，请先处理阻塞发布链路的验收与依赖问题。`
            : ' 当前没有到期未完成任务，可以按任务树顺序推进。'}
        </p>
      </div>
      <div className="ft-btnrow">
        <button
          className="ts-btn ts-btn--secondary ts-btn--sm"
          type="button"
          data-testid="open-template-apply"
          onClick={openTemplateApply}
        >
          <Layers className="ts-icon" />
          套用模板
        </button>
        <button
          className="ts-btn ts-btn--secondary ts-btn--sm"
          type="button"
          data-testid="open-outline-dialog"
          onClick={openOutline}
        >
          <List className="ts-icon" />
          批量拆解
        </button>
        <button
          className="ts-btn ts-btn--primary ts-btn--sm"
          type="button"
          data-testid="new-root-task"
          onClick={openNewTask}
        >
          <Plus className="ts-icon" />
          新建根任务
        </button>
      </div>
    </div>
  )

  if (flat.length === 0) {
    return (
      <div>
        {header}
        <div className="ft-card ts-empty">
          <span className="ts-empty__icon">
            <Inbox className="ts-icon" />
          </span>
          <div className="ts-empty__title">还没有任务</div>
          <div className="ts-empty__desc">
            新建一个根任务，或先到头脑风暴把想法整理成需求再生成任务树；也可以粘贴 Markdown 大纲批量拆解。
          </div>
        </div>
      </div>
    )
  }

  const nextTask = next.data?.task
  const nextPath = next.data?.path ?? []
  const firstDue = dueTasks[0]

  return (
    <div>
      {header}

      {next.isLoading ? (
        <div className="ft-next">
          <span className="ft-next-icon">
            <Play className="ts-icon" />
          </span>
          <div className="ft-next-main">
            <div className="ft-next-kicker">下一个可执行</div>
            <div className="ft-next-title">正在计算…</div>
          </div>
        </div>
      ) : next.isError ? (
        <div className="ft-next">
          <span className="ft-next-icon">
            <Play className="ts-icon" />
          </span>
          <div className="ft-next-main">
            <div className="ft-next-kicker">下一个可执行</div>
            <div className="ft-next-title">计算失败：{errorMessage(next.error)}</div>
          </div>
        </div>
      ) : nextTask ? (
        <div className="ft-next">
          <span className="ft-next-icon">
            <Play className="ts-icon" />
          </span>
          <div className="ft-next-main">
            <div className="ft-next-kicker">下一个可执行</div>
            <div className="ft-next-title">{nextTask.title}</div>
            <div className="ft-next-path">
              {nextPath.map((item, index) => (
                <span key={item.id} className="inline-flex items-center gap-1">
                  {index > 0 ? <ChevronRight className="ts-icon" /> : null}
                  {item.title}
                </span>
              ))}
            </div>
          </div>
          <div className="ft-next-side">
            <CanvasBadge tone={nextTask.status === 'in_progress' ? 'info' : 'neutral'}>
              {TASK_STATUS_LABEL[nextTask.status]}
            </CanvasBadge>
            <Link
              className="ts-btn ts-btn--secondary ts-btn--sm"
              to={`/tasks/${nextTask.id}`}
            >
              打开任务
              <ArrowRight className="ts-icon" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="ft-next">
          <span className="ft-next-icon">
            <CheckCircle2 className="ts-icon" />
          </span>
          <div className="ft-next-main">
            <div className="ft-next-kicker">下一个可执行</div>
            <div className="ft-next-title">当前没有可调度任务</div>
            <div className="ft-next-path">所有任务可能已完成，或剩余任务的依赖尚未满足。</div>
          </div>
        </div>
      )}

      <div className="ft-metrics ft-card">
        <MetricCell label="全部任务" value={counts.total} note={`分布在 ${tree.length} 棵任务树`} />
        <MetricCell
          label="进行中"
          value={counts.inProgress}
          note={`${counts.inProgress} 项正在执行`}
          dotClass="ft-dot--blue"
        />
        <MetricCell
          label="待办"
          value={counts.pending}
          note={`${counts.pending} 项等待调度`}
        />
        <MetricCell
          label="已完成"
          value={counts.completed}
          note="已通过任务级验收"
          dotClass="ft-dot--green"
        />
        <MetricCell
          label="已到期"
          value={counts.due}
          note={firstDue ? firstDue.title : '当前无到期任务'}
          dotClass="ft-dot--amber"
          warning
        />
      </div>

      <div className="ft-overview-grid">
        <div className="ft-card">
          <div className="ft-card-head">
            <h3>最近操作</h3>
            <Link className="ts-btn ts-btn--ghost ts-btn--sm" to="/logs">
              全部日志
              <ArrowRight className="ts-icon" />
            </Link>
          </div>
          <div className="ft-loglist">
            {logs.isLoading ? (
              <p className="px-3 py-3 text-sm text-muted-foreground">加载日志…</p>
            ) : (logs.data?.items.length ?? 0) === 0 ? (
              <p className="px-3 py-3 text-sm text-muted-foreground">还没有操作记录。</p>
            ) : (
              logs.data?.items.slice(0, 5).map((log) => (
                <div key={log.id} className="ft-logrow">
                  <span className="ft-logtime">{formatClockTime(log.createdAt)}</span>
                  <div className="ft-logmain">
                    <span className="ft-logaction">{log.action}</span>
                    <span className="ft-logsum">{log.summary}</span>
                  </div>
                  <span className="ts-badge">{SOURCE_LABEL[log.source] ?? log.source}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="ft-card">
          <div className="ft-card-head">
            <h3>调度与验收规则</h3>
            <span className="ts-badge">只读</span>
          </div>
          <div className="ft-rules">
            <div className="ft-rule">
              <span className="ft-rule-icon">
                <List className="ts-icon" />
              </span>
              <div>
                <strong>顺序与依赖</strong>
                <p>同级任务只按 position 排序；依赖未满足的任务及其子树跳过，cancelled 视为阻塞。</p>
              </div>
            </div>
            <div className="ft-rule">
              <span className="ft-rule-icon">
                <Lock className="ts-icon" />
              </span>
              <div>
                <strong>blockDeep</strong>
                <p>开启后先执行任务自身，自身未完成前不深入子任务；完成后仍可继续调度未完成的子树。</p>
              </div>
            </div>
            <div className="ft-rule">
              <span className="ft-rule-icon">
                <CheckCircle2 className="ts-icon" />
              </span>
              <div>
                <strong>双层验收</strong>
                <p>任务级验收失败会生成问题清单；问题全部解决后，仍需重新提交任务级验收。</p>
              </div>
            </div>
          </div>
        </div>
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
  dotClass?: string
  warning?: boolean
}) {
  return (
    <div className={cn('ft-metric', warning && 'ft-metric--warning')}>
      <span className="ft-metric-label">
        {dotClass ? <span className={cn('ft-dot', dotClass)} /> : null}
        {label}
      </span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  )
}
