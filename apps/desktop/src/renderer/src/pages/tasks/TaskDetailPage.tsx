import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock3,
  FileText,
  FolderGit2,
  GitCommit,
  History,
  Link2,
  ListChecks,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  AcceptanceCriterion,
  AcceptanceSubmission,
  AuditLog,
  Evidence,
  GitCommit as GitCommitRecord,
  GitLogEntry,
  GitRepo,
  GitShowResult,
  IssueDetail,
  TaskDetail,
  TaskStatus
} from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import {
  AcceptanceModeBadge,
  CriterionStatusBadge,
  IssueSeverityBadge,
  IssueStatusBadge,
  SourceBadge,
  TaskPriorityBadge,
  TaskStatusBadge
} from '@/components/common/Badges'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { Markdown } from '@/components/common/Markdown'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { TaskFormDialog } from '@/components/tasks/TaskFormDialog'
import { SaveTemplateDialog } from '@/components/tasks/SaveTemplateDialog'
import { CriterionDialog } from '@/components/tasks/CriterionDialog'
import { AcceptanceDialog } from '@/components/tasks/AcceptanceDialog'
import { IssueFormDialog } from '@/components/tasks/IssueFormDialog'
import { IssueVerifyDialog } from '@/components/tasks/IssueVerifyDialog'
import { EvidenceDialog } from '@/components/tasks/EvidenceDialog'
import { DependencyDialog } from '@/components/tasks/DependencyDialog'
import { RollbackDialog } from '@/components/logs/RollbackDialog'
import { useTasksTree } from './TasksLayout'
import { findPath, findTask } from '@/lib/tree'
import {
  errorMessage,
  formatBytes,
  formatClockTime,
  formatDateTime,
  formatShortTime,
  shortId
} from '@/lib/format'
import { ACCEPTANCE_MODE_LABEL, CRITERION_STATUS_LABEL, TASK_STATUS_LABEL } from '@/lib/labels'

type TabValue = 'overview' | 'criteria' | 'issues' | 'evidence' | 'dependencies' | 'git' | 'history'

type TimelineEntry =
  | { kind: 'audit'; id: string; at: string; log: AuditLog }
  | { kind: 'evidence'; id: string; at: string; evidence: Evidence }
  | { kind: 'git-commit'; id: string; at: string; commit: GitCommitRecord }
  | { kind: 'git-repo'; id: string; at: string; repo: GitRepo }

const EVIDENCE_KIND_LABEL: Record<string, string> = {
  note: '笔记',
  link: '链接',
  file: '附件'
}

const RESULT_LABEL: Record<string, string> = {
  passed: '通过',
  rejected: '未通过',
  pending: '待验证'
}

function countDescendants(node: ReturnType<typeof findTask>): number {
  if (!node) return 0
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0)
}

function buildTimeline(detail: TaskDetail): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...detail.auditLogs.map((log): TimelineEntry => ({
      kind: 'audit',
      id: log.id,
      at: log.createdAt,
      log
    })),
    ...detail.evidence.map((item): TimelineEntry => ({
      kind: 'evidence',
      id: item.id,
      at: item.createdAt,
      evidence: item
    })),
    ...detail.gitCommits.map((commit): TimelineEntry => ({
      kind: 'git-commit',
      id: commit.id,
      at: commit.createdAt,
      commit
    }))
  ]
  if (detail.gitRepo) {
    entries.push({
      kind: 'git-repo',
      id: detail.gitRepo.id,
      at: detail.gitRepo.createdAt,
      repo: detail.gitRepo
    })
  }
  return entries.sort((left, right) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id))
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2 text-sm last:border-b-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  )
}

function TaskLink({ task }: { task: { id: string; title: string } }) {
  return (
    <Link to={`/tasks/${task.id}`} className="font-medium text-primary hover:underline">
      {task.title}
    </Link>
  )
}

export function TaskDetailPage() {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const tree = useTasksTree()
  const [tab, setTab] = useState<TabValue>('overview')
  const [editOpen, setEditOpen] = useState(false)
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [cascadeDeleteConfirmed, setCascadeDeleteConfirmed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [criterionDialog, setCriterionDialog] = useState<{ criterion: AcceptanceCriterion | null } | null>(null)
  const [deleteCriterion, setDeleteCriterion] = useState<AcceptanceCriterion | null>(null)
  const [acceptanceOpen, setAcceptanceOpen] = useState(false)
  const [issueDialog, setIssueDialog] = useState<{ issue: IssueDetail | null } | null>(null)
  const [verifyIssue, setVerifyIssue] = useState<IssueDetail | null>(null)
  const [evidenceDialogOpen, setEvidenceDialogOpen] = useState(false)
  const [evidenceToDelete, setEvidenceToDelete] = useState<Evidence | null>(null)
  const [dependencyOpen, setDependencyOpen] = useState(false)
  const [rollbackLogId, setRollbackLogId] = useState<string | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [gitRepoPath, setGitRepoPath] = useState('')
  const [gitCommitSha, setGitCommitSha] = useState('')
  const [gitBusy, setGitBusy] = useState(false)
  const [repoLog, setRepoLog] = useState<GitLogEntry[] | null>(null)
  const [gitShow, setGitShow] = useState<GitShowResult | null>(null)
  const [gitShowEntry, setGitShowEntry] = useState<GitLogEntry | null>(null)
  const [gitLogLoading, setGitLogLoading] = useState(false)

  const detailQuery = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => window.flowtask.tasks.detail({ taskId: taskId as string }),
    enabled: Boolean(taskId)
  })
  const detail = detailQuery.data
  const timeline = useMemo(() => (detail ? buildTimeline(detail) : []), [detail])

  useEffect(() => {
    if (detail?.gitRepo) setGitRepoPath(detail.gitRepo.path)
    else setGitRepoPath('')
  }, [detail?.gitRepo?.id, detail?.gitRepo?.path])

  useEffect(() => {
    setRepoLog(null)
    setGitShow(null)
    setGitShowEntry(null)
    setTab('overview')
  }, [taskId])

  const path = useMemo(() => (taskId ? findPath(tree, taskId) : []), [tree, taskId])
  const treeNode = taskId ? findTask(tree, taskId) : null

  const nextInSubtree = useQuery({
    queryKey: ['tasks', 'next', taskId],
    queryFn: () => window.flowtask.tasks.next({ rootTaskId: taskId as string }),
    enabled: Boolean(taskId)
  })

  if (!taskId) {
    return <div className="p-6"><EmptyState title="未选择任务" description="请从左侧任务树选择任务。" /></div>
  }
  if (detailQuery.isLoading) return <LoadingState label="加载任务详情…" />
  if (detailQuery.isError || !detail) {
    return (
      <div className="p-6">
        <ErrorState
          message={detailQuery.error ? errorMessage(detailQuery.error) : '任务不存在'}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    )
  }

  const { task } = detail
  const openIssues = detail.issues.filter((issue) => issue.status !== 'resolved')
  const passedCriteria = detail.criteria.filter((criterion) => criterion.status === 'passed').length
  const isTerminal = task.status === 'completed' || task.status === 'cancelled'
  const parentNode = path.length > 1 ? path[path.length - 2] : null
  const descendantCount = countDescendants(treeNode)

  const setStatus = async (status: TaskStatus) => {
    setStatusBusy(true)
    try {
      await window.flowtask.tasks.update({ taskId: task.id, status })
      await queryClient.invalidateQueries()
      toast.success(`任务状态已更新为「${TASK_STATUS_LABEL[status]}」`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setStatusBusy(false)
    }
  }

  const deleteTask = async () => {
    setDeleting(true)
    try {
      const cascade = detail.children.length > 0
      await window.flowtask.tasks.delete({ taskId: task.id, cascade })
      await queryClient.invalidateQueries()
      toast.success(cascade ? '任务及子树已删除' : '任务已删除')
      setDeleteOpen(false)
      navigate(parentNode ? `/tasks/${parentNode.id}` : '/tasks')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const deleteCriterionNow = async () => {
    if (!deleteCriterion) return
    try {
      await window.flowtask.acceptance.deleteCriterion({ taskId: task.id, criterionId: deleteCriterion.id })
      await queryClient.invalidateQueries()
      toast.success('验收标准已删除')
      setDeleteCriterion(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const deleteEvidenceNow = async () => {
    if (!evidenceToDelete) return
    try {
      await window.flowtask.evidence.delete({ evidenceId: evidenceToDelete.id })
      await queryClient.invalidateQueries()
      toast.success('证据已删除')
      setEvidenceToDelete(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const uploadEvidence = async () => {
    setUploading(true)
    try {
      await window.flowtask.evidence.uploadFile({ taskId: task.id })
      await queryClient.invalidateQueries()
      toast.success('附件已上传')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setUploading(false)
    }
  }

  const bindRepo = async () => {
    if (!gitRepoPath.trim()) {
      toast.error('请输入本地 Git 仓库路径')
      return
    }
    setGitBusy(true)
    try {
      await window.flowtask.git.bind({ taskId: task.id, path: gitRepoPath.trim() })
      await queryClient.invalidateQueries()
      toast.success('Git 仓库已绑定')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setGitBusy(false)
    }
  }

  const recordCommit = async (sha: string) => {
    if (!sha.trim()) {
      toast.error('请输入提交 sha')
      return
    }
    setGitBusy(true)
    try {
      await window.flowtask.git.recordCommit({ taskId: task.id, sha: sha.trim() })
      await queryClient.invalidateQueries()
      toast.success('提交已关联')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setGitBusy(false)
    }
  }

  const loadRepoLog = async () => {
    setGitLogLoading(true)
    try {
      const entries = await window.flowtask.git.repoLog({ taskId: task.id, limit: 30 })
      setRepoLog(entries)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setGitLogLoading(false)
    }
  }

  const showCommit = async (entry: GitLogEntry) => {
    try {
      const result = await window.flowtask.git.show({ taskId: task.id, sha: entry.sha })
      setGitShowEntry(entry)
      setGitShow(result)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const criteriaLabel = detail.criteria.length > 0 ? `${passedCriteria}/${detail.criteria.length}` : '无标准'
  const hasChildren = detail.children.length > 0
  const showProgress = task.status === 'in_progress' || task.status === 'completed'
  const progressPercent = task.status === 'completed' ? 100 : task.progressPercent
  const progressUpdatedAt =
    task.progressUpdatedAt ?? (task.status === 'completed' ? task.completedAt : null)

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="border-b border-border px-6 py-4">
        <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <Link to="/tasks" className="hover:text-foreground">任务</Link>
          {path.map((node) => (
            <span key={node.id} className="inline-flex items-center gap-1">
              <ChevronRight className="size-3" />
              <Link to={`/tasks/${node.id}`} className={node.id === task.id ? 'font-medium text-foreground' : 'hover:text-foreground'}>
                {node.title}
              </Link>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-medium tracking-tight" data-testid="task-title">{task.title}</h1>
              <TaskStatusBadge status={task.status} />
              <TaskPriorityBadge priority={task.priority} />
              {task.blockDeep ? <Badge variant="outline">blockDeep</Badge> : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1"><Clock3 className="size-3.5" />截止 {formatDateTime(task.dueAt)}</span>
              <span>验收 {criteriaLabel}</span>
              <span>未解决问题 {openIssues.length}</span>
              <span>证据 {detail.evidence.length}</span>
              <span>提交 {detail.gitCommits.length}</span>
            </div>
            {showProgress ? (
              <div className="mt-3 max-w-xl" data-testid="task-progress">
                {progressPercent !== null ? (
                  <>
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>执行进度</span>
                      <span
                        className="font-medium tabular-nums text-foreground"
                        data-testid="task-progress-percent"
                      >
                        {progressPercent}%
                      </span>
                      {progressUpdatedAt ? <span>更新于 {formatClockTime(progressUpdatedAt)}</span> : null}
                    </div>
                    <div
                      role="progressbar"
                      aria-label="任务执行进度"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progressPercent}
                      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    {task.progressNote ? (
                      <p
                        className="mt-1.5 whitespace-pre-wrap break-words text-sm text-muted-foreground"
                        data-testid="task-progress-note"
                      >
                        {task.progressNote}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground" data-testid="task-progress-empty">
                    暂无进度上报
                  </p>
                )}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {task.status === 'pending' ? (
              <Button disabled={statusBusy} onClick={() => void setStatus('in_progress')}>
                <Play />
                开始执行
              </Button>
            ) : null}
            {task.status === 'pending' || task.status === 'in_progress' ? (
              <Button
                variant={task.status === 'in_progress' ? 'default' : 'outline'}
                data-testid="task-submit-acceptance"
                onClick={() => setAcceptanceOpen(true)}
              >
                <CheckCircle2 />
                提交验收
              </Button>
            ) : null}
            {task.status === 'in_progress' ? (
              <Button variant="outline" disabled={statusBusy} onClick={() => void setStatus('completed')}>
                标记完成
              </Button>
            ) : null}
            {isTerminal ? (
              <Button variant="outline" disabled={statusBusy} onClick={() => void setStatus('pending')}>
                <RotateCcw />
                重开
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="更多操作">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>任务操作</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                  <Pencil />
                  编辑任务
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setSaveTemplateOpen(true)}>
                  <Save />
                  另存为模板
                </DropdownMenuItem>
                {task.status === 'pending' || task.status === 'in_progress' ? (
                  <DropdownMenuItem onSelect={() => void setStatus('cancelled')}>
                    <Ban />
                    取消任务
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                  onSelect={() => {
                    setCascadeDeleteConfirmed(false)
                    setDeleteOpen(true)
                  }}
                >
                  <Trash2 />
                  删除任务
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <Tabs value={tab} onValueChange={(value) => setTab(value as TabValue)}>
          <TabsList>
            <TabsTrigger value="overview">概览</TabsTrigger>
            <TabsTrigger value="criteria">验收标准 {detail.criteria.length > 0 ? `(${passedCriteria}/${detail.criteria.length})` : ''}</TabsTrigger>
            <TabsTrigger value="issues">问题 {openIssues.length > 0 ? `(${openIssues.length})` : ''}</TabsTrigger>
            <TabsTrigger value="evidence">证据 {detail.evidence.length > 0 ? `(${detail.evidence.length})` : ''}</TabsTrigger>
            <TabsTrigger value="dependencies">依赖/流程</TabsTrigger>
            <TabsTrigger value="git">Git</TabsTrigger>
            <TabsTrigger value="history">操作历史</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="grid gap-5 xl:grid-cols-[1.25fr_0.9fr]">
              <div className="grid content-start gap-5">
                <Card>
                  <CardHeader>
                    <CardTitle>描述</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {task.description.trim() ? (
                      <Markdown>{task.description}</Markdown>
                    ) : (
                      <p className="text-sm text-muted-foreground">暂无描述。</p>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex-row items-center justify-between">
                    <CardTitle>验收与问题</CardTitle>
                    <Button variant="ghost" size="sm" onClick={() => setAcceptanceOpen(true)} disabled={isTerminal}>
                      提交验收
                    </Button>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      className="rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted/40"
                      onClick={() => setTab('criteria')}
                    >
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>验收标准</span>
                        <ListChecks className="size-3.5" />
                      </div>
                      <div className="mt-2 text-2xl font-semibold">{passedCriteria}<span className="text-sm font-normal text-muted-foreground"> / {detail.criteria.length}</span></div>
                      <div className="mt-1 text-xs text-muted-foreground">已通过 / 全部</div>
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted/40"
                      onClick={() => setTab('issues')}
                    >
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>问题清单</span>
                        <CircleDot className="size-3.5" />
                      </div>
                      <div className="mt-2 text-2xl font-semibold">{openIssues.length}<span className="text-sm font-normal text-muted-foreground"> / {detail.issues.length}</span></div>
                      <div className="mt-1 text-xs text-muted-foreground">未解决 / 全部</div>
                    </button>
                  </CardContent>
                </Card>
              </div>
              <div className="grid content-start gap-5">
                <Card>
                  <CardHeader>
                    <CardTitle>任务属性</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-0">
                    <InfoRow label="状态"><TaskStatusBadge status={task.status} /></InfoRow>
                    <InfoRow label="优先级"><TaskPriorityBadge priority={task.priority} /></InfoRow>
                    <InfoRow label="父任务">{parentNode ? <TaskLink task={parentNode} /> : '根任务'}</InfoRow>
                    <InfoRow label="子任务">{detail.children.length}</InfoRow>
                    <InfoRow label="同级位置">{task.position}</InfoRow>
                    <InfoRow label="blockDeep">{task.blockDeep ? '开启' : '关闭'}</InfoRow>
                    <InfoRow label="标签">
                      {task.tags.length > 0 ? (
                        <span className="flex flex-wrap justify-end gap-1">
                          {task.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
                        </span>
                      ) : '无'}
                    </InfoRow>
                    <InfoRow label="创建时间">{formatDateTime(task.createdAt)}</InfoRow>
                    <InfoRow label="更新时间">{formatDateTime(task.updatedAt)}</InfoRow>
                    <InfoRow label="开始时间">{formatDateTime(task.startedAt)}</InfoRow>
                    <InfoRow label="完成时间">{formatDateTime(task.completedAt)}</InfoRow>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>验收历史</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-2">
                    {detail.acceptanceSubmissions.length === 0 ? (
                      <p className="text-sm text-muted-foreground">还没有验收提交。</p>
                    ) : (
                      detail.acceptanceSubmissions.slice(0, 5).map((submission) => (
                        <div key={submission.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm">
                          <span className="inline-flex items-center gap-2">
                            <Badge variant={submission.passed ? 'success' : 'danger'}>
                              {submission.passed ? '通过' : '未通过'}
                            </Badge>
                            <span className="text-muted-foreground">{ACCEPTANCE_MODE_LABEL[submission.mode]}</span>
                          </span>
                          <span className="text-xs text-muted-foreground">{formatShortTime(submission.createdAt)}</span>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="criteria">
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">验收标准</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">修改已通过标准的内容或人工复核标记会将其重置为待验证。</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setCriterionDialog({ criterion: null })}>
                    <Plus />
                    新增标准
                  </Button>
                  <Button onClick={() => setAcceptanceOpen(true)} disabled={isTerminal}>
                    <CheckCircle2 />
                    提交验收
                  </Button>
                </div>
              </div>
              {detail.criteria.length === 0 ? (
                <EmptyState
                  icon={ListChecks}
                  title="还没有验收标准"
                  description="添加验收标准后，任务级验收必须逐条覆盖；也可以保留空标准并通过问题闭环验收。"
                  action={<Button variant="outline" onClick={() => setCriterionDialog({ criterion: null })}><Plus />新增标准</Button>}
                />
              ) : (
                <div className="grid gap-2">
                  {detail.criteria.map((criterion, index) => (
                    <div key={criterion.id} className="rounded-xl border border-border bg-card p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-muted-foreground">#{index + 1}</span>
                            <CriterionStatusBadge status={criterion.status} />
                            {criterion.requireManualReview ? <Badge variant="warning">需人工复核</Badge> : null}
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{criterion.content}</p>
                        </div>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" onClick={() => setCriterionDialog({ criterion })} aria-label="编辑验收标准">
                            <Pencil />
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => setDeleteCriterion(criterion)} aria-label="删除验收标准">
                            <Trash2 />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-2 grid gap-2">
                <h3 className="text-base font-semibold">验收提交历史</h3>
                {detail.acceptanceSubmissions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">还没有验收提交记录。</p>
                ) : (
                  detail.acceptanceSubmissions.map((submission) => (
                    <SubmissionCard key={submission.id} submission={submission} criteria={detail.criteria} />
                  ))
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="issues">
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">问题清单</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">问题全部通过问题级验收后，任务仍需重新提交任务级验收。</p>
                </div>
                <Button variant="outline" onClick={() => setIssueDialog({ issue: null })}>
                  <Plus />
                  新建问题
                </Button>
              </div>
              {detail.issues.length === 0 ? (
                <EmptyState
                  icon={CircleDot}
                  title="没有问题"
                  description="验收失败时会自动按失败标准生成问题，也可以在这里手动补充。"
                />
              ) : (
                <div className="grid gap-3">
                  {detail.issues.map((issue) => (
                    <IssueCard
                      key={issue.id}
                      issue={issue}
                      onVerify={() => setVerifyIssue(issue)}
                      onEdit={() => setIssueDialog({ issue })}
                    />
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="evidence">
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">执行证据</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">笔记、链接与附件按时间线展示，附件由界面选择并复制到 artifacts/。</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setEvidenceDialogOpen(true)}>
                    <Plus />
                    添加证据
                  </Button>
                  <Button variant="outline" disabled={uploading} onClick={() => void uploadEvidence()}>
                    <Upload />
                    {uploading ? '上传中…' : '上传附件'}
                  </Button>
                </div>
              </div>
              {detail.evidence.length === 0 ? (
                <EmptyState icon={Paperclip} title="还没有证据" description="记录验收依据、复现结果、链接或附件，便于后续回滚和复盘。" />
              ) : (
                <div className="relative grid gap-3 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-border">
                  {detail.evidence.map((item) => (
                    <EvidenceCard key={item.id} item={item} onDelete={() => setEvidenceToDelete(item)} />
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="dependencies">
            <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle>任务关系</CardTitle>
                  <Button variant="outline" size="sm" onClick={() => setDependencyOpen(true)}>
                    <Plus />
                    编辑依赖
                  </Button>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">父任务</div>
                    {parentNode ? <TaskLink task={parentNode} /> : <span className="text-sm text-muted-foreground">根任务</span>}
                  </div>
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">子任务</div>
                    {detail.children.length === 0 ? (
                      <span className="text-sm text-muted-foreground">无</span>
                    ) : (
                      detail.children.map((child) => (
                        <div key={child.id} className="flex items-center gap-2 text-sm">
                          <TaskStatusBadge status={child.status} />
                          <TaskLink task={child} />
                        </div>
                      ))
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">前置依赖（dependsOn）</div>
                    {detail.dependsOn.length === 0 ? (
                      <span className="text-sm text-muted-foreground">无</span>
                    ) : (
                      detail.dependsOn.map((item) => (
                        <div key={item.id} className="flex items-center gap-2 text-sm">
                          <TaskStatusBadge status={item.status} />
                          <TaskLink task={item} />
                        </div>
                      ))
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">被依赖（dependents）</div>
                    {detail.dependents.length === 0 ? (
                      <span className="text-sm text-muted-foreground">无</span>
                    ) : (
                      detail.dependents.map((item) => (
                        <div key={item.id} className="flex items-center gap-2 text-sm">
                          <TaskStatusBadge status={item.status} />
                          <TaskLink task={item} />
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
              <div className="grid content-start gap-5">
                <Card>
                  <CardHeader>
                    <CardTitle>调度属性</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-0">
                    <InfoRow label="同级 position">{task.position}</InfoRow>
                    <InfoRow label="blockDeep">{task.blockDeep ? '开启（先执行自身，再进入子任务）' : '关闭'}</InfoRow>
                    <InfoRow label="依赖满足性">
                      {detail.dependsOn.every((item) => item.status === 'completed') ? (
                        <Badge variant="success">已满足</Badge>
                      ) : (
                        <Badge variant="warning">未满足</Badge>
                      )}
                    </InfoRow>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>从此任务限定子树调度</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {nextInSubtree.isLoading ? (
                      <LoadingState label="计算中…" />
                    ) : nextInSubtree.data ? (
                      <div className="grid gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm">
                          {nextInSubtree.data.path.map((item, index) => (
                            <span key={item.id} className="inline-flex items-center gap-1">
                              {index > 0 ? <ChevronRight className="size-3 text-muted-foreground" /> : null}
                              <span className={index === nextInSubtree.data.path.length - 1 ? 'font-medium' : 'text-muted-foreground'}>{item.title}</span>
                            </span>
                          ))}
                        </div>
                        <Button asChild size="sm" variant="outline" className="w-fit">
                          <Link to={`/tasks/${nextInSubtree.data.task.id}`}>打开任务</Link>
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">该子树当前没有可执行任务。</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="git">
            <div className="grid gap-5 xl:grid-cols-[0.95fr_1.05fr]">
              <div className="grid content-start gap-5">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2"><FolderGit2 className="size-4 text-primary" />仓库绑定</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-3">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      任务树子树会继承最近的祖先绑定。应用对仓库只执行 rev-parse、log、show、status 等只读命令。
                    </p>
                    {detail.gitRepo ? (
                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                        <div className="text-[11px] font-medium text-muted-foreground">当前直接绑定</div>
                        <div className="mt-1 break-all font-mono text-xs">{detail.gitRepo.path}</div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                        当前任务未直接绑定仓库；如果祖先任务已绑定，本任务会自动继承。
                      </div>
                    )}
                    <div className="grid gap-2">
                      <Label htmlFor="git-repo-path">本地仓库路径</Label>
                      <div className="flex gap-2">
                        <Input
                          id="git-repo-path"
                          placeholder="例如：D:\\projects\\my-app"
                          value={gitRepoPath}
                          onChange={(event) => setGitRepoPath(event.target.value)}
                        />
                        <Button onClick={() => void bindRepo()} disabled={gitBusy}>
                          {detail.gitRepo ? '更新' : '绑定'}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2"><GitCommit className="size-4 text-primary" />关联提交</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-3">
                    <div className="flex gap-2">
                      <Input
                        placeholder="提交 sha（完整或缩写）"
                        value={gitCommitSha}
                        onChange={(event) => setGitCommitSha(event.target.value)}
                      />
                      <Button
                        onClick={() => void recordCommit(gitCommitSha)}
                        disabled={gitBusy || !gitCommitSha.trim()}
                      >
                        关联
                      </Button>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      关联时校验提交存在，并记录分支、主题、作者、时间与改动统计；同一任务重复关联同一提交是幂等的。
                    </div>
                  </CardContent>
                </Card>
              </div>
              <div className="grid content-start gap-5">
                <Card>
                  <CardHeader className="flex-row items-center justify-between">
                    <CardTitle>已关联提交（{detail.gitCommits.length}）</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-2">
                    {detail.gitCommits.length === 0 ? (
                      <p className="text-sm text-muted-foreground">还没有关联提交。</p>
                    ) : (
                      detail.gitCommits.map((commit) => (
                        <CommitRow key={commit.id} commit={commit} />
                      ))
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex-row items-center justify-between">
                    <CardTitle>仓库日志（只读）</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => void loadRepoLog()} disabled={gitLogLoading}>
                      <RefreshCw />
                      {gitLogLoading ? '读取中…' : '读取 git log'}
                    </Button>
                  </CardHeader>
                  <CardContent className="grid max-h-[52vh] gap-2 overflow-y-auto">
                    {repoLog === null ? (
                      <p className="text-sm text-muted-foreground">点击“读取 git log”获取仓库最近提交，并可使用 git show --stat 查看详情。</p>
                    ) : repoLog.length === 0 ? (
                      <p className="text-sm text-muted-foreground">仓库没有提交。</p>
                    ) : (
                      repoLog.map((entry) => (
                        <div key={entry.sha} className="rounded-lg border border-border p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="line-clamp-1 text-sm font-medium">{entry.subject}</div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                <span className="font-mono">{shortId(entry.sha)}</span>
                                <span>{entry.author}</span>
                                <span>{formatShortTime(entry.committedAt)}</span>
                                <span>{entry.filesChanged} files</span>
                                <span className="text-emerald-600">+{entry.insertions}</span>
                                <span className="text-red-600">-{entry.deletions}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 gap-1">
                              <Button variant="ghost" size="sm" onClick={() => void showCommit(entry)}>
                                详情
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => void recordCommit(entry.sha)} disabled={gitBusy}>
                                关联
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="history">
            <div className="grid gap-4">
              <div>
                <h2 className="text-lg font-semibold">操作历史</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  合并展示任务、验收、问题、证据与 Git 事件；带任务快照的操作可回滚。
                </p>
              </div>
              {timeline.length === 0 ? (
                <EmptyState icon={History} title="没有操作记录" description="任务创建后会在这里出现可审计的操作历史。" />
              ) : (
                <div className="grid gap-2">
                  {timeline.map((entry) => {
                    if (entry.kind === 'audit') {
                      return (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-card p-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">{entry.log.action}</Badge>
                              <SourceBadge source={entry.log.source} />
                              <span className="text-xs text-muted-foreground">{formatDateTime(entry.at)}</span>
                              <span className="text-xs text-muted-foreground">操作者：{entry.log.actor}</span>
                            </div>
                            <div className="mt-1.5 text-sm leading-relaxed">{entry.log.summary}</div>
                          </div>
                          {entry.log.rollbackable ? (
                            <Button variant="outline" size="sm" onClick={() => setRollbackLogId(entry.log.id)}>
                              <RotateCcw />
                              回滚预览
                            </Button>
                          ) : null}
                        </div>
                      )
                    }
                    if (entry.kind === 'evidence') {
                      const EvidenceIcon =
                        entry.evidence.kind === 'link'
                          ? Link2
                          : entry.evidence.kind === 'file'
                            ? Paperclip
                            : FileText
                      return (
                        <div key={entry.id} className="rounded-lg border border-border bg-card p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="gap-1">
                              <EvidenceIcon />
                              证据 · {EVIDENCE_KIND_LABEL[entry.evidence.kind]}
                            </Badge>
                            <SourceBadge source={entry.evidence.source} />
                            <span className="text-xs text-muted-foreground">{formatDateTime(entry.at)}</span>
                          </div>
                          <div className="mt-1.5 text-sm font-medium">{entry.evidence.title}</div>
                          <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                            {entry.evidence.kind === 'file'
                              ? entry.evidence.artifact?.originalName ?? entry.evidence.content
                              : entry.evidence.content}
                          </div>
                        </div>
                      )
                    }
                    if (entry.kind === 'git-commit') {
                      return (
                        <div key={entry.id} className="rounded-lg border border-border bg-card p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="gap-1">
                              <GitCommit />
                              Git 提交
                            </Badge>
                            <SourceBadge source={entry.commit.source} />
                            <span className="text-xs text-muted-foreground">{formatDateTime(entry.at)}</span>
                          </div>
                          <div className="mt-1.5 text-sm font-medium">{entry.commit.subject}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {shortId(entry.commit.sha, 10)} · {entry.commit.branch} · {entry.commit.author}
                          </div>
                        </div>
                      )
                    }
                    return (
                      <div key={entry.id} className="rounded-lg border border-border bg-card p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="gap-1">
                            <FolderGit2 />
                            Git 绑定
                          </Badge>
                          <span className="text-xs text-muted-foreground">{formatDateTime(entry.at)}</span>
                        </div>
                        <div className="mt-1.5 break-all text-sm">{entry.repo.path}</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <TaskFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        mode="edit"
        task={task}
      />
      <SaveTemplateDialog
        open={saveTemplateOpen}
        onOpenChange={setSaveTemplateOpen}
        task={task}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={hasChildren ? '级联删除任务子树' : '删除任务'}
        description={
          hasChildren
            ? `任务「${task.title}」还有 ${descendantCount} 个子任务。级联删除会移除整棵子树及其验收、问题与证据，相关依赖也会一并清理。`
            : `确认删除任务「${task.title}」？该操作会写入审计日志，可在日志页回滚。`
        }
        confirmLabel={hasChildren ? '级联删除' : '删除'}
        destructive
        disabled={deleting || (hasChildren && !cascadeDeleteConfirmed)}
        onConfirm={() => void deleteTask()}
      >
        {hasChildren ? (
          <label className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
            <Checkbox
              checked={cascadeDeleteConfirmed}
              onCheckedChange={(checked) => setCascadeDeleteConfirmed(checked === true)}
            />
            <span>我确认级联删除该任务及其全部子任务</span>
          </label>
        ) : null}
      </ConfirmDialog>
      <CriterionDialog
        open={Boolean(criterionDialog)}
        onOpenChange={(open) => {
          if (!open) setCriterionDialog(null)
        }}
        taskId={task.id}
        criterion={criterionDialog?.criterion ?? null}
      />
      <ConfirmDialog
        open={Boolean(deleteCriterion)}
        onOpenChange={(open) => {
          if (!open) setDeleteCriterion(null)
        }}
        title="删除验收标准"
        description={`确认删除验收标准「${deleteCriterion?.content ?? ''}」？相关操作会写入审计。`}
        confirmLabel="删除"
        destructive
        onConfirm={() => void deleteCriterionNow()}
      />
      <AcceptanceDialog open={acceptanceOpen} onOpenChange={setAcceptanceOpen} detail={detail} />
      <IssueFormDialog
        open={Boolean(issueDialog)}
        onOpenChange={(open) => {
          if (!open) setIssueDialog(null)
        }}
        taskId={task.id}
        issue={issueDialog?.issue ?? null}
      />
      <IssueVerifyDialog
        open={Boolean(verifyIssue)}
        onOpenChange={(open) => {
          if (!open) setVerifyIssue(null)
        }}
        issue={verifyIssue}
      />
      <EvidenceDialog
        open={evidenceDialogOpen}
        onOpenChange={setEvidenceDialogOpen}
        taskId={task.id}
        issues={detail.issues}
        criteria={detail.criteria}
      />
      <ConfirmDialog
        open={Boolean(evidenceToDelete)}
        onOpenChange={(open) => {
          if (!open) setEvidenceToDelete(null)
        }}
        title="删除证据"
        description={`确认删除证据「${evidenceToDelete?.title ?? ''}」？如果是附件且没有其他引用，附件文件也会被清理。`}
        confirmLabel="删除"
        destructive
        onConfirm={() => void deleteEvidenceNow()}
      />
      <DependencyDialog
        open={dependencyOpen}
        onOpenChange={setDependencyOpen}
        taskId={task.id}
        tree={tree}
        currentDependencies={detail.dependsOn.map((item) => item.id)}
      />
      <RollbackDialog
        open={Boolean(rollbackLogId)}
        onOpenChange={(open) => {
          if (!open) setRollbackLogId(null)
        }}
        logId={rollbackLogId}
      />
      <Dialog
        open={Boolean(gitShow)}
        onOpenChange={(open) => {
          if (!open) {
            setGitShow(null)
            setGitShowEntry(null)
          }
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>提交详情</DialogTitle>
            <DialogDescription>
              {gitShowEntry?.subject ?? gitShow?.subject ?? ''}
            </DialogDescription>
          </DialogHeader>
          {gitShow ? (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <InfoRow label="Sha"><span className="font-mono text-xs">{shortId(gitShow.sha, 12)}</span></InfoRow>
                <InfoRow label="分支">{gitShow.branch}</InfoRow>
                <InfoRow label="作者">{gitShow.author}</InfoRow>
                <InfoRow label="时间">{formatDateTime(gitShow.committedAt)}</InfoRow>
              </div>
              <pre className="max-h-[52vh] overflow-auto rounded-lg border border-border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed">
                {gitShow.stat || '（无文件统计）'}
              </pre>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SubmissionCard({
  submission,
  criteria
}: {
  submission: AcceptanceSubmission
  criteria: AcceptanceCriterion[]
}) {
  const criterionById = new Map(criteria.map((criterion) => [criterion.id, criterion]))
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={submission.passed ? 'success' : 'danger'}>{submission.passed ? '验收通过' : '验收未通过'}</Badge>
        <AcceptanceModeBadge mode={submission.mode} />
        <SourceBadge source={submission.source} />
        <span className="text-xs text-muted-foreground">{formatDateTime(submission.createdAt)}</span>
      </div>
      {submission.notes ? (
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{submission.notes}</p>
      ) : null}
      {submission.criteriaResults.length > 0 ? (
        <div className="mt-2 grid gap-1">
          {submission.criteriaResults.map((result) => (
            <div key={result.criterionId} className="flex items-start gap-2 text-xs">
              <Badge variant={result.result === 'passed' ? 'success' : result.result === 'rejected' ? 'danger' : 'muted'}>
                {RESULT_LABEL[result.result] ?? result.result}
              </Badge>
              <span className="text-muted-foreground">
                {criterionById.get(result.criterionId)?.content ?? `已删除标准 ${shortId(result.criterionId)}`}
                {result.evidence ? ` · 证据：${result.evidence}` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function IssueCard({
  issue,
  onVerify,
  onEdit
}: {
  issue: IssueDetail
  onVerify: () => void
  onEdit: () => void
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <IssueSeverityBadge severity={issue.severity} />
            <IssueStatusBadge status={issue.status} />
            <AcceptanceModeBadge mode={issue.acceptanceMode} />
            <span className="text-xs text-muted-foreground">{formatDateTime(issue.createdAt)}</span>
          </div>
          <h3 className="mt-2 text-base font-semibold">{issue.title}</h3>
          {issue.description ? (
            <Markdown className="mt-2 text-sm text-muted-foreground">{issue.description}</Markdown>
          ) : null}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon" onClick={onEdit} aria-label="编辑问题">
            <Pencil />
          </Button>
          <Button variant="outline" size="sm" onClick={onVerify} disabled={issue.status === 'resolved'}>
            {issue.status === 'resolved' ? '已解决' : '验收问题'}
          </Button>
        </div>
      </div>
      {issue.criteria.length > 0 ? (
        <div className="mt-3 grid gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-3">
          {issue.criteria.map((criterion) => (
            <div key={criterion.id} className="flex items-start gap-2 text-sm">
              <CriterionStatusBadge status={criterion.status} />
              <span className="leading-relaxed">{criterion.content}</span>
            </div>
          ))}
        </div>
      ) : null}
      {issue.verifications.length > 0 ? (
        <details className="mt-3 rounded-lg border border-border/70 p-3 text-xs">
          <summary className="cursor-pointer font-medium text-foreground">验收记录（{issue.verifications.length}）</summary>
          <div className="mt-2 grid gap-2">
            {issue.verifications.map((verification) => (
              <div key={verification.id} className="rounded-md bg-muted/30 p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={verification.passed ? 'success' : 'danger'}>
                    {verification.passed ? '通过' : '未通过'}
                  </Badge>
                  <AcceptanceModeBadge mode={verification.mode} />
                  <SourceBadge source={verification.source} />
                  <span className="text-muted-foreground">{formatDateTime(verification.createdAt)}</span>
                </div>
                {verification.notes ? (
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{verification.notes}</p>
                ) : null}
                <div className="mt-1 grid gap-0.5">
                  {verification.results.map((result) => (
                    <div key={result.criterionId} className="flex items-start gap-1.5">
                      <span className="text-muted-foreground">{CRITERION_STATUS_LABEL[result.result] ?? result.result}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )
}

function EvidenceCard({ item, onDelete }: { item: Evidence; onDelete: () => void }) {
  const Icon = item.kind === 'link' ? Link2 : item.kind === 'file' ? FileText : FileText
  return (
    <div className="relative flex gap-3 pl-1">
      <div className="z-10 flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-primary">
        <Icon className="size-3.5" />
      </div>
      <div className="min-w-0 flex-1 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{item.title}</span>
              <Badge variant="outline">{EVIDENCE_KIND_LABEL[item.kind]}</Badge>
              <SourceBadge source={item.source} />
              <span className="text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</span>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onDelete} aria-label="删除证据">
            <Trash2 />
          </Button>
        </div>
        <div className="mt-2">
          {item.kind === 'note' ? (
            <Markdown className="text-sm">{item.content}</Markdown>
          ) : item.kind === 'link' ? (
            <a href={item.content} target="_blank" rel="noreferrer noopener" className="break-all text-sm text-primary hover:underline">
              {item.content}
            </a>
          ) : (
            <div className="grid gap-1 rounded-md border border-border/70 bg-muted/20 p-3 text-xs">
              <div className="font-medium">{item.artifact?.originalName ?? item.content}</div>
              {item.artifact ? (
                <>
                  <div className="text-muted-foreground">
                    {item.artifact.mime} · {formatBytes(item.artifact.size)} · SHA-256 {shortId(item.artifact.sha256, 12)}
                  </div>
                  <div className="break-all font-mono text-[11px] text-muted-foreground">{item.artifact.relativePath}</div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CommitRow({ commit }: { commit: GitCommitRecord }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="line-clamp-1 text-sm font-medium">{commit.subject}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
            <span className="font-mono">{shortId(commit.sha)}</span>
            <span>{commit.branch}</span>
            <span>{commit.author}</span>
            <span>{formatShortTime(commit.committedAt)}</span>
            <span>{commit.filesChanged} files</span>
            <span className="text-emerald-600">+{commit.insertions}</span>
            <span className="text-red-600">-{commit.deletions}</span>
            <SourceBadge source={commit.source} />
          </div>
        </div>
      </div>
    </div>
  )
}
