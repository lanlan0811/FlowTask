import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock3,
  FileText,
  FolderGit2,
  GitCommit,
  History,
  Info,
  Link2,
  ListTree,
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
  TriangleAlert,
  Upload,
  User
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
import { CanvasBadge, type CanvasTone } from '@/components/common/CanvasBadges'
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
import { useTasksActions, useTasksTree } from './TasksLayout'
import { findPath, findTask } from '@/lib/tree'
import { cn } from '@/lib/utils'
import {
  errorMessage,
  formatBytes,
  formatClockTime,
  formatDateTime,
  formatShortTime,
  shortId
} from '@/lib/format'
import {
  ACCEPTANCE_MODE_LABEL,
  CRITERION_STATUS_LABEL,
  ISSUE_SEVERITY_LABEL,
  ISSUE_STATUS_LABEL,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL
} from '@/lib/labels'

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

export function TaskDetailPage() {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const tree = useTasksTree()
  const { openOutline } = useTasksActions()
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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

  const hasChildren = detail.children.length > 0
  const showProgress = task.status === 'in_progress' || task.status === 'completed'
  const progressPercent = task.status === 'completed' ? 100 : task.progressPercent
  const progressUpdatedAt =
    task.progressUpdatedAt ?? (task.status === 'completed' ? task.completedAt : null)

  const overdue = Boolean(
    task.dueAt &&
      !isTerminal &&
      new Date(task.dueAt).getTime() < Date.now()
  )
  const overdueDays =
    overdue && task.dueAt
      ? Math.max(1, Math.ceil((Date.now() - new Date(task.dueAt).getTime()) / 86_400_000))
      : 0
  const pendingCriteria = detail.criteria.length - passedCriteria
  const manualPendingCriteria = detail.criteria.filter(
    (criterion) => criterion.requireManualReview && criterion.status !== 'passed'
  ).length
  const resolvedIssues = detail.issues.length - openIssues.length
  const severeOpenIssues = openIssues.filter(
    (issue) => issue.severity === 'fatal' || issue.severity === 'serious'
  ).length
  const criteriaPercent =
    detail.criteria.length > 0 ? Math.round((passedCriteria / detail.criteria.length) * 100) : 0
  const issuePercent =
    detail.issues.length > 0 ? Math.round((resolvedIssues / detail.issues.length) * 100) : 0

  const tabItems: Array<{ value: TabValue; label: string }> = [
    { value: 'overview', label: '概览' },
    {
      value: 'criteria',
      label: `验收标准${detail.criteria.length > 0 ? ` (${passedCriteria}/${detail.criteria.length})` : ''}`
    },
    { value: 'issues', label: `问题${openIssues.length > 0 ? ` (${openIssues.length})` : ''}` },
    { value: 'evidence', label: `证据${detail.evidence.length > 0 ? ` (${detail.evidence.length})` : ''}` },
    { value: 'dependencies', label: '依赖/流程' },
    { value: 'git', label: 'Git' },
    { value: 'history', label: '操作历史' }
  ]

  return (
    <>
      <div className="ft-detail-top">
        <div className="min-w-0">
          <div className="ft-crumbs">
            <Link to="/tasks">任务</Link>
            {path.map((node) => (
              <span key={node.id} className="inline-flex items-center gap-1">
                <ChevronRight className="ts-icon" />
                <Link to={`/tasks/${node.id}`}>{node.title}</Link>
              </span>
            ))}
          </div>
          <div className="ft-titleline">
            <h2 data-testid="task-title">{task.title}</h2>
            <CanvasBadge tone={statusTone(task.status)}>{TASK_STATUS_LABEL[task.status]}</CanvasBadge>
            <CanvasBadge tone={priorityTone(task.priority)}>
              {TASK_PRIORITY_LABEL[task.priority]}
            </CanvasBadge>
            {overdue ? <CanvasBadge tone="warning">已逾期 {overdueDays} 天</CanvasBadge> : null}
            {task.blockDeep ? <CanvasBadge>blockDeep</CanvasBadge> : null}
          </div>
          {detail.brainstormSources && detail.brainstormSources.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid="task-brainstorm-sources">
              <span className="text-muted-foreground">来源风暴：</span>
              {detail.brainstormSources.map((source, index) => {
                const label = `${source.brainstormTitle} · v${source.versionNo ?? '?'} · ${source.nodeTitle}`
                const key = `${source.brainstormId}-${source.versionId}-${source.nodeId}-${index}`
                return source.brainstormDeletedAt ? (
                  <span
                    key={key}
                    className="rounded-sm border px-1.5 py-0.5 text-muted-foreground"
                    data-testid="task-brainstorm-source-deleted"
                    title="来源头脑风暴已删除，历史版本与任务来源保留"
                  >
                    {label} · 已删除
                  </span>
                ) : (
                  <Link
                    key={key}
                    className="underline"
                    to={`/brainstorms/${source.brainstormId}?node=${encodeURIComponent(source.nodeId)}`}
                  >
                    {label}
                  </Link>
                )
              })}
            </div>
          ) : null}
          <div className="ft-detail-desc">
            {task.description.trim() ? (
              <Markdown>{task.description}</Markdown>
            ) : (
              <span>暂无描述。</span>
            )}
          </div>
          {showProgress ? (
            <div className="mt-3 max-w-xl" data-testid="task-progress">
              {progressPercent !== null ? (
                <>
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>执行进度</span>
                    <span className="font-medium tabular-nums text-foreground" data-testid="task-progress-percent">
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
                    className="ts-progress"
                  >
                    <span className="ts-progress__bar" style={{ width: `${progressPercent}%` }} />
                  </div>
                  {task.progressNote ? (
                    <p
                      className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground"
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
        <div className="ft-btnrow">
          <button
            className="ts-btn ts-btn--secondary ts-btn--sm"
            type="button"
            data-testid="open-outline-dialog"
            onClick={openOutline}
          >
            <ListTree className="ts-icon" />
            批量拆解
          </button>
          <button
            className="ts-btn ts-btn--secondary ts-btn--sm"
            type="button"
            onClick={() => setEditOpen(true)}
          >
            <Pencil className="ts-icon" />
            编辑
          </button>
          {task.status === 'pending' || task.status === 'in_progress' ? (
            <button
              className="ts-btn ts-btn--primary ts-btn--sm"
              type="button"
              data-testid="task-submit-acceptance"
              onClick={() => setAcceptanceOpen(true)}
            >
              <CheckCircle2 className="ts-icon" />
              提交验收
            </button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="ts-icon-btn" type="button" aria-label="更多操作">
                <MoreHorizontal className="ts-icon" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>任务操作</DropdownMenuLabel>
              {task.status === 'pending' ? (
                <DropdownMenuItem disabled={statusBusy} onSelect={() => void setStatus('in_progress')}>
                  <Play />
                  开始执行
                </DropdownMenuItem>
              ) : null}
              {task.status === 'in_progress' ? (
                <DropdownMenuItem disabled={statusBusy} onSelect={() => void setStatus('completed')}>
                  <CheckCircle2 />
                  标记完成
                </DropdownMenuItem>
              ) : null}
              {isTerminal ? (
                <DropdownMenuItem disabled={statusBusy} onSelect={() => void setStatus('pending')}>
                  <RotateCcw />
                  重开
                </DropdownMenuItem>
              ) : null}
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

      <div className="ft-tabsbar">
        <div className="ts-tabs" role="tablist" aria-label="任务详情分区">
          {tabItems.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={tab === item.value}
              className={`ts-tab${tab === item.value ? ' ts-tab--active' : ''}`}
              onClick={() => setTab(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ft-tab-inner" role="tabpanel">
        {tab === 'overview' ? (
          <div className="ft-detail-grid">
            <div className="ft-stack">
              <div className="ft-card">
                <div className="ft-card-head">
                  <h3>验收与问题</h3>
                  <button
                    className="ts-btn ts-btn--ghost ts-btn--sm"
                    type="button"
                    onClick={() => setAcceptanceOpen(true)}
                    disabled={isTerminal}
                  >
                    提交验收
                    <ArrowRight className="ts-icon" />
                  </button>
                </div>
                <div className="ft-accept-body">
                  <div className="ft-gate">
                    <div className="ft-gate-top">
                      <span>验收标准</span>
                      <ListChecks className="ts-icon" />
                    </div>
                    <div className="ft-gate-value">
                      {passedCriteria}
                      <span> / {detail.criteria.length}</span>
                    </div>
                    <div className="ts-progress">
                      <span className="ts-progress__bar" style={{ width: `${criteriaPercent}%` }} />
                    </div>
                    <div className="ft-gate-note">
                      已通过 {passedCriteria} 条 · 待验证 {pendingCriteria} 条
                    </div>
                  </div>
                  <div className="ft-gate">
                    <div className="ft-gate-top">
                      <span>问题清单</span>
                      <CircleDot className="ts-icon" />
                    </div>
                    <div className="ft-gate-value">
                      {openIssues.length}
                      <span> / {detail.issues.length}</span>
                    </div>
                    <div className="ts-progress">
                      <span className="ts-progress__bar" style={{ width: `${issuePercent}%` }} />
                    </div>
                    <div className="ft-gate-note">
                      未解决 {openIssues.length} 个 · 已解决 {resolvedIssues} 个
                    </div>
                  </div>
                </div>
                <div className="ft-divider" />
                <div className="ft-subblock">
                  <h4>完成条件</h4>
                  {pendingCriteria > 0 ? (
                    <div className="ft-checkline">
                      <Clock3 className="ts-icon" />
                      <span>{pendingCriteria} 条验收标准待验证</span>
                      <CanvasBadge tone="warning">待验证</CanvasBadge>
                    </div>
                  ) : null}
                  {openIssues.length > 0 ? (
                    <div className="ft-checkline">
                      <TriangleAlert className="ts-icon" />
                      <span>
                        {openIssues.length} 个问题未解决
                        {severeOpenIssues > 0 ? `，其中 ${severeOpenIssues} 个为严重` : ''}
                      </span>
                      <CanvasBadge tone="danger">阻塞验收</CanvasBadge>
                    </div>
                  ) : (
                    <div className="ft-checkline">
                      <CheckCircle2 className="ts-icon" />
                      <span>问题已全部解决</span>
                      <CanvasBadge tone="success">已清零</CanvasBadge>
                    </div>
                  )}
                  {manualPendingCriteria > 0 ? (
                    <div className="ft-checkline">
                      <User className="ts-icon" />
                      <span>{manualPendingCriteria} 条标准标记为人工复核，AI 不能代为通过</span>
                      <CanvasBadge tone="info">人工复核</CanvasBadge>
                    </div>
                  ) : null}
                  {pendingCriteria === 0 && openIssues.length === 0 ? (
                    <div className="ft-checkline">
                      <CheckCircle2 className="ts-icon" />
                      <span>验收条件已满足，可以提交任务级验收</span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="ft-card">
                <div className="ft-card-head">
                  <h3>待处理问题</h3>
                  <button
                    className="ts-icon-btn"
                    type="button"
                    aria-label="新建问题"
                    onClick={() => setIssueDialog({ issue: null })}
                  >
                    <Plus className="ts-icon" />
                  </button>
                </div>
                {openIssues.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-muted-foreground">当前没有待处理问题。</p>
                ) : (
                  openIssues.slice(0, 3).map((issue) => (
                    <div className="ft-issue-row" key={issue.id}>
                      <span
                        className={cn(
                          'ft-issue-icon',
                          issue.severity !== 'fatal' && issue.severity !== 'serious' && 'ft-issue-icon--warning'
                        )}
                      >
                        {issue.severity === 'fatal' || issue.severity === 'serious' ? (
                          <TriangleAlert className="ts-icon" />
                        ) : (
                          <CircleDot className="ts-icon" />
                        )}
                      </span>
                      <div className="ft-issue-main">
                        <div className="ft-issue-title">
                          <span>{issue.title}</span>
                          <CanvasBadge tone={severityTone(issue.severity)}>
                            {ISSUE_SEVERITY_LABEL[issue.severity]}
                          </CanvasBadge>
                          <CanvasBadge tone={issueStatusTone(issue.status)}>
                            {ISSUE_STATUS_LABEL[issue.status]}
                          </CanvasBadge>
                        </div>
                        <div className="ft-issue-meta">
                          {shortId(issue.id, 8)} · {formatDateTime(issue.createdAt)}
                        </div>
                      </div>
                      <div className="ft-issue-actions">
                        <button
                          className="ts-btn ts-btn--secondary ts-btn--sm"
                          type="button"
                          onClick={() => setVerifyIssue(issue)}
                          disabled={issue.status === 'resolved'}
                        >
                          {issue.status === 'resolved' ? '已解决' : '验证'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="ft-card">
                <div className="ft-card-head">
                  <h3>关键证据</h3>
                  <button
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    type="button"
                    onClick={() => setEvidenceDialogOpen(true)}
                  >
                    <Plus className="ts-icon" />
                    添加证据
                  </button>
                </div>
                {detail.evidence.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-muted-foreground">还没有证据。</p>
                ) : (
                  detail.evidence.slice(0, 3).map((item) => (
                    <EvidenceSummaryRow key={item.id} item={item} onOpen={() => setTab('evidence')} />
                  ))
                )}
              </div>
            </div>

            <aside className="ft-stack">
              <div className="ft-card">
                <div className="ft-card-head">
                  <h3>任务属性</h3>
                </div>
                <dl className="ft-kv">
                  <dt>状态</dt>
                  <dd>
                    <CanvasBadge tone={statusTone(task.status)}>
                      {TASK_STATUS_LABEL[task.status]}
                    </CanvasBadge>
                  </dd>
                  <dt>优先级</dt>
                  <dd>
                    <CanvasBadge tone={priorityTone(task.priority)}>
                      {TASK_PRIORITY_LABEL[task.priority]}
                    </CanvasBadge>
                  </dd>
                  <dt>父任务</dt>
                  <dd>{parentNode ? <TaskLink task={parentNode} /> : '根任务'}</dd>
                  <dt>子任务</dt>
                  <dd>{detail.children.length} 个</dd>
                  <dt>同级位置</dt>
                  <dd>{task.position}</dd>
                  <dt>blockDeep</dt>
                  <dd>{task.blockDeep ? '开启' : '关闭'}</dd>
                  <dt>标签</dt>
                  <dd>
                    {task.tags.length > 0
                      ? task.tags.map((tag) => <CanvasBadge key={tag}>{tag}</CanvasBadge>)
                      : '无'}
                  </dd>
                  <dt>到期</dt>
                  <dd>{formatDateTime(task.dueAt)}</dd>
                </dl>
              </div>

              <div className="ft-card">
                <div className="ft-card-head">
                  <h3>验收记录</h3>
                  <button
                    className="ts-btn ts-btn--ghost ts-btn--sm"
                    type="button"
                    onClick={() => setAcceptanceOpen(true)}
                    disabled={isTerminal}
                  >
                    提交
                  </button>
                </div>
                <div className="ft-records">
                  {detail.acceptanceSubmissions.length === 0 ? (
                    <p className="py-2 text-sm text-muted-foreground">还没有验收提交。</p>
                  ) : (
                    detail.acceptanceSubmissions.slice(0, 3).map((submission) => (
                      <div className="ft-record" key={submission.id}>
                        <div className="ft-record-left">
                          <CanvasBadge tone={submission.passed ? 'success' : 'danger'}>
                            {submission.passed ? '通过' : '未通过'}
                          </CanvasBadge>
                          <span>{ACCEPTANCE_MODE_LABEL[submission.mode]}</span>
                        </div>
                        <span className="ft-record-meta">{formatShortTime(submission.createdAt)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="ft-section-note">
                <Info className="ts-icon" />
                <span>
                  人工复核标准只能在界面中标记通过；REST 与 MCP 不能把外部人工验收伪装成自验。
                </span>
              </div>
            </aside>
          </div>
        ) : null}

        {tab === 'criteria' ? (
          <div className="ft-tab-inner">
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>验收标准</h3>
                <button
                  className="ts-btn ts-btn--secondary ts-btn--sm"
                  type="button"
                  onClick={() => setCriterionDialog({ criterion: null })}
                >
                  <Plus className="ts-icon" />
                  新增标准
                </button>
              </div>
              {detail.criteria.length === 0 ? (
                <EmptyState
                  icon={ListChecks}
                  title="还没有验收标准"
                  description="添加验收标准后，任务级验收必须逐条覆盖；也可以保留空标准并通过问题闭环验收。"
                />
              ) : (
                <div className="ft-list">
                  {detail.criteria.map((criterion, index) => (
                    <div className="ft-criterion" key={criterion.id}>
                      <CriterionIcon status={criterion.status} />
                      <div className="ft-criterion-main">
                        <div className="ft-criterion-title">{criterion.content}</div>
                        <div className="ft-criterion-meta">
                          标准 {String(index + 1).padStart(2, '0')} · {criterion.requireManualReview ? '人工复核' : 'AI 自验'}
                          {criterion.requireManualReview ? ' · 需要用户明确标记通过' : ''}
                        </div>
                      </div>
                      <CanvasBadge tone={criterionTone(criterion.status)}>
                        {CRITERION_STATUS_LABEL[criterion.status] ?? criterion.status}
                      </CanvasBadge>
                      <div className="flex shrink-0 gap-1">
                        <button
                          className="ts-icon-btn"
                          type="button"
                          aria-label="编辑验收标准"
                          onClick={() => setCriterionDialog({ criterion })}
                        >
                          <Pencil className="ts-icon" />
                        </button>
                        <button
                          className="ts-icon-btn"
                          type="button"
                          aria-label="删除验收标准"
                          onClick={() => setDeleteCriterion(criterion)}
                        >
                          <Trash2 className="ts-icon" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>验收提交历史</h3>
              </div>
              {detail.acceptanceSubmissions.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">还没有验收提交记录。</p>
              ) : (
                <div className="ft-list">
                  {detail.acceptanceSubmissions.map((submission) => (
                    <SubmissionCard key={submission.id} submission={submission} criteria={detail.criteria} />
                  ))}
                </div>
              )}
            </div>
            <div className="ft-section-note">
              <Info className="ts-icon" />
              <span>修改已通过标准的内容或人工复核标记会将其重置为待验证。</span>
            </div>
          </div>
        ) : null}

        {tab === 'issues' ? (
          <div className="ft-tab-inner">
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>问题清单</h3>
                <button
                  className="ts-btn ts-btn--secondary ts-btn--sm"
                  type="button"
                  onClick={() => setIssueDialog({ issue: null })}
                >
                  <Plus className="ts-icon" />
                  新建问题
                </button>
              </div>
              {detail.issues.length === 0 ? (
                <EmptyState
                  icon={CircleDot}
                  title="没有问题"
                  description="验收失败时会自动按失败标准生成问题，也可以在这里手动补充。"
                />
              ) : (
                <div className="ft-list">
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
            <div className="ft-section-note">
              <Info className="ts-icon" />
              <span>问题全部通过问题级验收后，任务仍需重新提交任务级验收。</span>
            </div>
          </div>
        ) : null}

        {tab === 'evidence' ? (
          <div className="ft-tab-inner">
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>证据时间线</h3>
                <div className="ft-btnrow">
                  <button
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    type="button"
                    onClick={() => setEvidenceDialogOpen(true)}
                  >
                    <Plus className="ts-icon" />
                    添加证据
                  </button>
                  <button
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    type="button"
                    disabled={uploading}
                    onClick={() => void uploadEvidence()}
                  >
                    <Upload className="ts-icon" />
                    {uploading ? '上传中…' : '上传附件'}
                  </button>
                </div>
              </div>
              {detail.evidence.length === 0 ? (
                <EmptyState
                  icon={Paperclip}
                  title="还没有证据"
                  description="记录验收依据、复现结果、链接或附件，便于后续回滚和复盘。"
                />
              ) : (
                detail.evidence.map((item) => (
                  <EvidenceCard key={item.id} item={item} onDelete={() => setEvidenceToDelete(item)} />
                ))
              )}
            </div>
            <div className="ft-section-note">
              <Info className="ts-icon" />
              <span>笔记、链接与附件按时间线展示；附件由界面选择并复制到 artifacts/。</span>
            </div>
          </div>
        ) : null}

        {tab === 'dependencies' ? (
          <div className="ft-tab-inner">
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>任务关系</h3>
                <button
                  className="ts-btn ts-btn--secondary ts-btn--sm"
                  type="button"
                  onClick={() => setDependencyOpen(true)}
                >
                  <Plus className="ts-icon" />
                  编辑依赖
                </button>
              </div>
              <div className="ft-list">
                <div className="ft-criterion">
                  <div className="ft-criterion-main">
                    <div className="ft-criterion-title">父任务</div>
                    <div className="ft-criterion-meta">
                      {parentNode ? <TaskLink task={parentNode} /> : '根任务'}
                    </div>
                  </div>
                </div>
                <div className="ft-criterion">
                  <div className="ft-criterion-main">
                    <div className="ft-criterion-title">子任务</div>
                    <div className="ft-criterion-meta flex flex-wrap items-center gap-2">
                      {detail.children.length === 0
                        ? '无'
                        : detail.children.map((child) => (
                            <span key={child.id} className="inline-flex items-center gap-1">
                              <TaskStatusTiny status={child.status} />
                              <TaskLink task={child} />
                            </span>
                          ))}
                    </div>
                  </div>
                </div>
                <div className="ft-criterion">
                  <div className="ft-criterion-main">
                    <div className="ft-criterion-title">前置依赖（dependsOn）</div>
                    <div className="ft-criterion-meta flex flex-wrap items-center gap-2">
                      {detail.dependsOn.length === 0
                        ? '无'
                        : detail.dependsOn.map((item) => (
                            <span key={item.id} className="inline-flex items-center gap-1">
                              <TaskStatusTiny status={item.status} />
                              <TaskLink task={item} />
                            </span>
                          ))}
                    </div>
                  </div>
                </div>
                <div className="ft-criterion">
                  <div className="ft-criterion-main">
                    <div className="ft-criterion-title">被依赖（dependents）</div>
                    <div className="ft-criterion-meta flex flex-wrap items-center gap-2">
                      {detail.dependents.length === 0
                        ? '无'
                        : detail.dependents.map((item) => (
                            <span key={item.id} className="inline-flex items-center gap-1">
                              <TaskStatusTiny status={item.status} />
                              <TaskLink task={item} />
                            </span>
                          ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>调度属性</h3>
              </div>
              <dl className="ft-kv">
                <dt>同级 position</dt>
                <dd>{task.position}</dd>
                <dt>blockDeep</dt>
                <dd>{task.blockDeep ? '开启（先执行自身，再进入子任务）' : '关闭'}</dd>
                <dt>依赖满足性</dt>
                <dd>
                  {detail.dependsOn.every((item) => item.status === 'completed') ? (
                    <CanvasBadge tone="success">已满足</CanvasBadge>
                  ) : (
                    <CanvasBadge tone="warning">未满足</CanvasBadge>
                  )}
                </dd>
              </dl>
            </div>
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>从此任务限定子树调度</h3>
              </div>
              <div className="ft-subblock">
                {nextInSubtree.isLoading ? (
                  <p className="text-sm text-muted-foreground">计算中…</p>
                ) : nextInSubtree.data ? (
                  <div className="grid gap-2">
                    <div className="ft-criterion-meta flex flex-wrap items-center gap-1">
                      {nextInSubtree.data.path.map((item, index) => (
                        <span key={item.id} className="inline-flex items-center gap-1">
                          {index > 0 ? <ChevronRight className="ts-icon" /> : null}
                          {item.title}
                        </span>
                      ))}
                    </div>
                    <Link className="ts-btn ts-btn--secondary ts-btn--sm w-fit" to={`/tasks/${nextInSubtree.data.task.id}`}>
                      打开任务
                    </Link>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">该子树当前没有可执行任务。</p>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'git' ? (
          <div className="ft-tab-inner">
            <div className="ft-detail-grid">
              <div className="ft-stack">
                <div className="ft-card">
                  <div className="ft-card-head">
                    <h3>仓库绑定</h3>
                    <span className="ts-badge">{detail.gitRepo ? '已绑定' : '未绑定'}</span>
                  </div>
                  <div className="ft-subblock">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      任务树子树会继承最近的祖先绑定。应用对仓库只执行 rev-parse、log、show、status 等只读命令。
                    </p>
                    {detail.gitRepo ? (
                      <div className="ft-checkline">
                        <FolderGit2 className="ts-icon" />
                        <span className="ft-mono break-all">{detail.gitRepo.path}</span>
                        <CanvasBadge tone="success">已绑定</CanvasBadge>
                      </div>
                    ) : (
                      <div className="ft-section-note">
                        <Info className="ts-icon" />
                        <span>当前任务未直接绑定仓库；如果祖先任务已绑定，本任务会自动继承。</span>
                      </div>
                    )}
                    <div className="grid gap-2">
                      <label htmlFor="git-repo-path" className="text-xs font-medium text-muted-foreground">
                        本地仓库路径
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <input
                          id="git-repo-path"
                          className="ts-input min-w-0 flex-1"
                          placeholder="例如：D:\\projects\\my-app"
                          value={gitRepoPath}
                          onChange={(event) => setGitRepoPath(event.target.value)}
                        />
                        <button
                          className="ts-btn ts-btn--primary ts-btn--sm"
                          type="button"
                          onClick={() => void bindRepo()}
                          disabled={gitBusy}
                        >
                          {detail.gitRepo ? '更新' : '绑定'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="ft-card">
                  <div className="ft-card-head">
                    <h3>关联提交</h3>
                  </div>
                  <div className="ft-subblock">
                    <div className="flex flex-wrap gap-2">
                      <input
                        className="ts-input min-w-0 flex-1"
                        placeholder="提交 sha（完整或缩写）"
                        value={gitCommitSha}
                        onChange={(event) => setGitCommitSha(event.target.value)}
                      />
                      <button
                        className="ts-btn ts-btn--primary ts-btn--sm"
                        type="button"
                        onClick={() => void recordCommit(gitCommitSha)}
                        disabled={gitBusy || !gitCommitSha.trim()}
                      >
                        关联
                      </button>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      关联时校验提交存在，并记录分支、主题、作者、时间与改动统计；同一任务重复关联同一提交是幂等的。
                    </div>
                  </div>
                </div>
                <div className="ft-card">
                  <div className="ft-card-head">
                    <h3>仓库日志（只读）</h3>
                    <button
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      type="button"
                      onClick={() => void loadRepoLog()}
                      disabled={gitLogLoading}
                    >
                      <RefreshCw className="ts-icon" />
                      {gitLogLoading ? '读取中…' : '读取 git log'}
                    </button>
                  </div>
                  <div className="ft-subblock">
                    {repoLog === null ? (
                      <p className="text-sm text-muted-foreground">
                        点击“读取 git log”获取仓库最近提交，并可使用 git show --stat 查看详情。
                      </p>
                    ) : repoLog.length === 0 ? (
                      <p className="text-sm text-muted-foreground">仓库没有提交。</p>
                    ) : (
                      repoLog.map((entry) => (
                        <div key={entry.sha} className="rounded-md border border-border p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="line-clamp-1 text-sm font-medium">{entry.subject}</div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                <span className="font-mono">{shortId(entry.sha)}</span>
                                <span>{entry.author}</span>
                                <span>{formatShortTime(entry.committedAt)}</span>
                                <span>{entry.filesChanged} files</span>
                                <span className="text-success">+{entry.insertions}</span>
                                <span className="text-danger">-{entry.deletions}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 gap-1">
                              <button
                                className="ts-btn ts-btn--ghost ts-btn--sm"
                                type="button"
                                onClick={() => void showCommit(entry)}
                              >
                                详情
                              </button>
                              <button
                                className="ts-btn ts-btn--secondary ts-btn--sm"
                                type="button"
                                onClick={() => void recordCommit(entry.sha)}
                                disabled={gitBusy}
                              >
                                关联
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
              <div className="ft-stack">
                <div className="ft-card">
                  <div className="ft-card-head">
                    <h3>已关联提交（{detail.gitCommits.length}）</h3>
                  </div>
                  {detail.gitCommits.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-muted-foreground">还没有关联提交。</p>
                  ) : (
                    <div className="ft-list">
                      {detail.gitCommits.map((commit) => (
                        <CommitRow key={commit.id} commit={commit} />
                      ))}
                    </div>
                  )}
                </div>
                <div className="ft-section-note">
                  <FolderGit2 className="ts-icon" />
                  <span>仓库绑定与提交只读校验，不会修改或提交工作区文件。</span>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'history' ? (
          <div className="ft-tab-inner">
            <div className="ft-card">
              <div className="ft-card-head">
                <h3>操作历史</h3>
                <Link className="ts-btn ts-btn--ghost ts-btn--sm" to="/logs">
                  全部日志
                </Link>
              </div>
              {timeline.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="没有操作记录"
                  description="任务创建后会在这里出现可审计的操作历史。"
                />
              ) : (
                <div className="ft-timeline">
                  {timeline.map((entry) => (
                    <HistoryEntry
                      key={entry.id}
                      entry={entry}
                      onRollback={(logId) => setRollbackLogId(logId)}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="ft-section-note">
              <Info className="ts-icon" />
              <span>合并展示任务、验收、问题、证据与 Git 事件；带任务快照的操作可回滚。</span>
            </div>
          </div>
        ) : null}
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
      <AcceptanceDialog
        open={acceptanceOpen}
        onOpenChange={setAcceptanceOpen}
        detail={detail}
        path={path}
      />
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
                <InfoRow label="Sha">
                  <span className="font-mono text-xs">{shortId(gitShow.sha, 12)}</span>
                </InfoRow>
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
    </>
  )
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2 text-sm last:border-b-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  )
}

function statusTone(status: TaskStatus): CanvasTone {
  return status === 'in_progress' ? 'info' : status === 'completed' ? 'success' : status === 'cancelled' ? 'danger' : 'neutral'
}

function priorityTone(priority: TaskDetail['task']['priority']): CanvasTone {
  return priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : priority === 'medium' ? 'info' : 'neutral'
}

function criterionTone(status: string): CanvasTone {
  return status === 'passed' ? 'success' : status === 'rejected' || status === 'failed' ? 'danger' : 'warning'
}

function severityTone(severity: IssueDetail['severity']): CanvasTone {
  return severity === 'fatal' || severity === 'serious' ? 'danger' : severity === 'normal' ? 'warning' : 'neutral'
}

function issueStatusTone(status: IssueDetail['status']): CanvasTone {
  return status === 'resolved' ? 'success' : status === 'in_progress' ? 'info' : 'warning'
}

function CriterionIcon({ status }: { status: string }) {
  if (status === 'passed') return <CheckCircle2 className="ts-icon" />
  if (status === 'rejected' || status === 'failed') return <TriangleAlert className="ts-icon" />
  return <CircleDot className="ts-icon" />
}

function TaskStatusTiny({ status }: { status: TaskStatus }) {
  return <CanvasBadge tone={statusTone(status)}>{TASK_STATUS_LABEL[status]}</CanvasBadge>
}

function TaskLink({ task }: { task: { id: string; title: string } }) {
  return (
    <Link to={`/tasks/${task.id}`} className="font-medium text-primary hover:underline">
      {task.title}
    </Link>
  )
}

function EvidenceSummaryRow({ item, onOpen }: { item: Evidence; onOpen: () => void }) {
  const Icon = item.kind === 'link' ? Link2 : item.kind === 'file' ? Paperclip : FileText
  return (
    <div className="ft-evidence-row">
      <span className="ft-evidence-icon">
        <Icon className="ts-icon" />
      </span>
      <div className="ft-evidence-main">
        <strong>{item.title}</strong>
        <span>
          {EVIDENCE_KIND_LABEL[item.kind]} · {formatDateTime(item.createdAt)}
        </span>
      </div>
      <button className="ts-icon-btn" type="button" aria-label="打开证据" onClick={onOpen}>
        <ArrowRight className="ts-icon" />
      </button>
    </div>
  )
}

function HistoryEntry({
  entry,
  onRollback
}: {
  entry: TimelineEntry
  onRollback: (logId: string) => void
}) {
  if (entry.kind === 'audit') {
    return (
      <div className="ft-timeitem">
        <span className="ft-timedot" />
        <div>
          <strong>{entry.log.summary}</strong>
          <p>
            {entry.log.action} · 操作者：{entry.log.actor}
          </p>
          {entry.log.rollbackable ? (
            <button
              className="ts-btn ts-btn--ghost ts-btn--sm mt-1"
              type="button"
              onClick={() => onRollback(entry.log.id)}
            >
              <RotateCcw className="ts-icon" />
              回滚预览
            </button>
          ) : null}
        </div>
        <time>{formatShortTime(entry.at)}</time>
      </div>
    )
  }
  if (entry.kind === 'evidence') {
    const Icon = entry.evidence.kind === 'link' ? Link2 : entry.evidence.kind === 'file' ? Paperclip : FileText
    return (
      <div className="ft-timeitem">
        <span className="ft-timedot" />
        <div>
          <strong>
            <span className="inline-flex items-center gap-1">
              <Icon className="ts-icon" />
              {entry.evidence.title}
            </span>
            {entry.evidence.kind === 'file' && entry.evidence.artifact
              ? ` · ${entry.evidence.artifact.originalName}`
              : ''}
          </strong>
          <p>
            证据 · {EVIDENCE_KIND_LABEL[entry.evidence.kind]} · {formatDateTime(entry.at)}
          </p>
        </div>
        <time>{formatShortTime(entry.at)}</time>
      </div>
    )
  }
  if (entry.kind === 'git-commit') {
    return (
      <div className="ft-timeitem">
        <span className="ft-timedot" />
        <div>
          <strong>{entry.commit.subject}</strong>
          <p>
            Git 提交 · {shortId(entry.commit.sha, 10)} · {entry.commit.branch} · {entry.commit.author}
          </p>
        </div>
        <time>{formatShortTime(entry.at)}</time>
      </div>
    )
  }
  return (
    <div className="ft-timeitem">
      <span className="ft-timedot" />
      <div>
        <strong>{entry.repo.path}</strong>
        <p>Git 绑定 · {formatDateTime(entry.at)}</p>
      </div>
      <time>{formatShortTime(entry.at)}</time>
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
    <div className="ft-criterion">
      <CriterionIcon status={submission.passed ? 'passed' : 'rejected'} />
      <div className="ft-criterion-main">
        <div className="ft-criterion-title flex flex-wrap items-center gap-2">
          <CanvasBadge tone={submission.passed ? 'success' : 'danger'}>
            {submission.passed ? '验收通过' : '验收未通过'}
          </CanvasBadge>
          <span>{ACCEPTANCE_MODE_LABEL[submission.mode]}</span>
          <span className="text-xs font-normal text-muted-foreground">{formatDateTime(submission.createdAt)}</span>
        </div>
        {submission.notes ? (
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
            {submission.notes}
          </p>
        ) : null}
        {submission.criteriaResults.length > 0 ? (
          <div className="mt-2 grid gap-1">
            {submission.criteriaResults.map((result) => (
              <div key={result.criterionId} className="flex items-start gap-2 text-xs">
                <CanvasBadge tone={criterionTone(result.result)}>
                  {RESULT_LABEL[result.result] ?? result.result}
                </CanvasBadge>
                <span className="text-muted-foreground">
                  {criterionById.get(result.criterionId)?.content ??
                    `已删除标准 ${shortId(result.criterionId)}`}
                  {result.evidence ? ` · 证据：${result.evidence}` : ''}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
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
    <div className="ft-criterion">
      {issue.status === 'resolved' ? (
        <CheckCircle2 className="ts-icon" />
      ) : issue.severity === 'fatal' || issue.severity === 'serious' ? (
        <TriangleAlert className="ts-icon" />
      ) : (
        <CircleDot className="ts-icon" />
      )}
      <div className="ft-criterion-main">
        <div className="ft-criterion-title flex flex-wrap items-center gap-2">
          <span>{issue.title}</span>
          <CanvasBadge tone={severityTone(issue.severity)}>
            {ISSUE_SEVERITY_LABEL[issue.severity]}
          </CanvasBadge>
          <CanvasBadge tone={issueStatusTone(issue.status)}>
            {ISSUE_STATUS_LABEL[issue.status]}
          </CanvasBadge>
          <CanvasBadge>{ACCEPTANCE_MODE_LABEL[issue.acceptanceMode]}</CanvasBadge>
        </div>
        <div className="ft-criterion-meta">
          {shortId(issue.id, 8)} · {formatDateTime(issue.createdAt)}
        </div>
        {issue.description ? (
          <Markdown className="mt-2 text-sm text-muted-foreground">{issue.description}</Markdown>
        ) : null}
        {issue.criteria.length > 0 ? (
          <div className="mt-3 grid gap-1.5 rounded-md border border-border bg-background p-3">
            {issue.criteria.map((criterion) => (
              <div key={criterion.id} className="flex items-start gap-2 text-sm">
                <CanvasBadge tone={criterionTone(criterion.status)}>
                  {CRITERION_STATUS_LABEL[criterion.status] ?? criterion.status}
                </CanvasBadge>
                <span className="leading-relaxed">{criterion.content}</span>
              </div>
            ))}
          </div>
        ) : null}
        {issue.verifications.length > 0 ? (
          <details className="mt-3 rounded-md border border-border p-3 text-xs">
            <summary className="cursor-pointer font-medium text-foreground">
              验收记录（{issue.verifications.length}）
            </summary>
            <div className="mt-2 grid gap-2">
              {issue.verifications.map((verification) => (
                <div key={verification.id} className="rounded-md bg-muted/30 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CanvasBadge tone={verification.passed ? 'success' : 'danger'}>
                      {verification.passed ? '通过' : '未通过'}
                    </CanvasBadge>
                    <span>{ACCEPTANCE_MODE_LABEL[verification.mode]}</span>
                    <span className="text-muted-foreground">{formatDateTime(verification.createdAt)}</span>
                  </div>
                  {verification.notes ? (
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{verification.notes}</p>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap gap-1">
        <button
          className="ts-icon-btn"
          type="button"
          aria-label="编辑问题"
          onClick={onEdit}
        >
          <Pencil className="ts-icon" />
        </button>
        <button
          className="ts-btn ts-btn--secondary ts-btn--sm"
          type="button"
          onClick={onVerify}
          disabled={issue.status === 'resolved'}
        >
          {issue.status === 'resolved' ? '已解决' : '验收问题'}
        </button>
      </div>
    </div>
  )
}

function EvidenceCard({ item, onDelete }: { item: Evidence; onDelete: () => void }) {
  const Icon = item.kind === 'link' ? Link2 : item.kind === 'file' ? Paperclip : FileText
  return (
    <div className="ft-evidence-row items-start">
      <span className="ft-evidence-icon">
        <Icon className="ts-icon" />
      </span>
      <div className="ft-evidence-main">
        <strong>{item.title}</strong>
        <span>
          {EVIDENCE_KIND_LABEL[item.kind]} · {formatDateTime(item.createdAt)}
        </span>
        <div className="mt-2">
          {item.kind === 'note' ? (
            <Markdown className="text-sm">{item.content}</Markdown>
          ) : item.kind === 'link' ? (
            <a
              href={item.content}
              target="_blank"
              rel="noreferrer noopener"
              className="break-all text-sm text-primary hover:underline"
            >
              {item.content}
            </a>
          ) : (
            <div className="grid gap-1 rounded-md border border-border/70 bg-background p-3 text-xs">
              <div className="font-medium">{item.artifact?.originalName ?? item.content}</div>
              {item.artifact ? (
                <>
                  <div className="text-muted-foreground">
                    {item.artifact.mime} · {formatBytes(item.artifact.size)} · SHA-256{' '}
                    {shortId(item.artifact.sha256, 12)}
                  </div>
                  <div className="break-all font-mono text-[11px] text-muted-foreground">
                    {item.artifact.relativePath}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
      <button
        className="ts-icon-btn"
        type="button"
        aria-label="删除证据"
        onClick={onDelete}
      >
        <Trash2 className="ts-icon" />
      </button>
    </div>
  )
}

function CommitRow({ commit }: { commit: GitCommitRecord }) {
  return (
    <div className="ft-criterion">
      <GitCommit className="ts-icon" />
      <div className="ft-criterion-main">
        <div className="ft-criterion-title">{commit.subject}</div>
        <div className="ft-criterion-meta">
          {shortId(commit.sha)} · {commit.branch} · {commit.author} · {formatShortTime(commit.committedAt)} ·{' '}
          {commit.filesChanged} files{' '}
          <span className="text-success">+{commit.insertions}</span>{' '}
          <span className="text-danger">-{commit.deletions}</span>
        </div>
      </div>
      <CanvasBadge>{commit.source === 'ui' ? '界面' : commit.source === 'rest' ? 'REST' : commit.source === 'mcp' ? 'MCP' : commit.source}</CanvasBadge>
    </div>
  )
}
