import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { Archive, ArrowLeft, ArrowRight, Info, Lightbulb, LoaderCircle, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Brainstorm, BrainstormStage, BrainstormStatus } from '@flowtask/contracts'
import { CanvasBadge, type CanvasTone } from '@/components/common/CanvasBadges'
import { DeleteBrainstormDialog } from '@/components/brainstorms/DeleteBrainstormDialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { errorMessage, formatShortTime, truncateText } from '@/lib/format'
import { BRAINSTORM_STATUS_LABEL, STAGE_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const STAGE_ORDER: BrainstormStage[] = ['idea', 'clarify', 'structure', 'finalized']

const STAGE_TONE: Record<BrainstormStage, CanvasTone> = {
  idea: 'neutral',
  clarify: 'warning',
  structure: 'info',
  finalized: 'success'
}

const STATUS_FILTERS: Array<{ value: 'all' | BrainstormStatus; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '进行中' },
  { value: 'archived', label: '已归档' }
]

export function BrainstormsPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<'all' | BrainstormStatus>('all')
  const [deleteTarget, setDeleteTarget] = useState<Brainstorm | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [seedIdea, setSeedIdea] = useState('')
  const [saving, setSaving] = useState(false)

  const countsQuery = useQuery({
    queryKey: ['brainstorms', 'counts'],
    queryFn: () => window.flowtask.brainstorm.counts()
  })
  const list = useInfiniteQuery({
    queryKey: ['brainstorms', 'infinite', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      window.flowtask.brainstorm.list({
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
        ...(filter === 'all' ? {} : { status: filter })
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined
  })

  const counts = countsQuery.data ?? { all: 0, active: 0, archived: 0 }
  const countFor = (value: 'all' | BrainstormStatus) =>
    counts[value]

  useEffect(() => {
    if (!createOpen) return
    setTitle('')
    setSeedIdea('')
  }, [createOpen])

  const create = async () => {
    if (!title.trim() || !seedIdea.trim()) {
      toast.error('请填写标题和种子想法')
      return
    }
    setSaving(true)
    try {
      const detail = await window.flowtask.brainstorm.create({ title, seedIdea })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.brainstormWrite)
      toast.success('头脑风暴已创建')
      setCreateOpen(false)
      navigate(`/brainstorms/${detail.brainstorm.id}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const toggleArchive = async (id: string, status: BrainstormStatus, expectedRevision: number) => {
    try {
      await window.flowtask.brainstorm.update({
        brainstormId: id,
        expectedRevision,
        status: status === 'active' ? 'archived' : 'active'
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.brainstormWrite)
      toast.success(status === 'active' ? '已归档' : '已恢复为进行中')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const emptyTitle =
    filter === 'all'
      ? '还没有头脑风暴'
      : filter === 'active'
        ? '没有进行中的头脑风暴'
        : '没有已归档的头脑风暴'
  const emptyDescription =
    filter === 'archived'
      ? '归档后的头脑风暴会出现在这里，可随时恢复。'
      : '从一个模糊想法开始，先发散问题与回答，再收敛成需求和验收要点。'

  return (
    <div className="ft-content h-full">
      <div className="ft-page-head">
        <div>
          <h2>头脑风暴</h2>
          <p>
            从一个种子想法出发，逐步澄清并结构化成需求与验收要点；定稿后生成不可变版本，再交给任务树执行。
          </p>
        </div>
        <div className="ft-btnrow">
          <Link to="/tasks" className="ts-btn ts-btn--secondary ts-btn--sm">
            <ArrowLeft className="ts-icon" />
            返回任务
          </Link>
          <button
            type="button"
            className="ts-btn ts-btn--primary ts-btn--sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="ts-icon" />
            新建头脑风暴
          </button>
        </div>
      </div>

      <div className="ft-toolbar">
        <div className="ft-chiprow" role="group" aria-label="按状态筛选头脑风暴">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={cn('ft-chip', filter === item.value && 'ft-chip--active')}
              aria-pressed={filter === item.value}
              onClick={() => setFilter(item.value)}
            >
              {item.label} {countFor(item.value)}
            </button>
          ))}
        </div>
        <span className="ft-tiny ft-muted">按最近更新排序 · 阶段由人推进</span>
      </div>

      <div className="ft-guide">
        <Info className="ts-icon" />
        <span>
          <strong>外部 AI 只能提议。</strong>{' '}
          采纳、拒绝、定稿、Fork 与生成任务都必须由界面中的用户完成；被拒绝的提议会级联拒绝其提议后代。
        </span>
      </div>

      {list.isLoading ? (
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <LoaderCircle className="ts-icon animate-spin" />
            </span>
            <div className="ts-empty__title">加载头脑风暴…</div>
          </div>
        </div>
      ) : list.isError ? (
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <Info className="ts-icon" />
            </span>
            <div className="ts-empty__title">加载失败</div>
            <div className="ts-empty__desc">{errorMessage(list.error)}</div>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => void list.refetch()}
            >
              重试
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <Lightbulb className="ts-icon" />
            </span>
            <div className="ts-empty__title">{emptyTitle}</div>
            <div className="ts-empty__desc">{emptyDescription}</div>
            {filter !== 'archived' ? (
              <button
                type="button"
                className="ts-btn ts-btn--primary ts-btn--sm"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="ts-icon" />
                新建头脑风暴
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="ft-storms">
          {items.map((storm) => {
            const currentIndex = STAGE_ORDER.indexOf(storm.stage)
            return (
              <article key={storm.id} className="ft-card ft-storm">
                <div className="ft-storm-top">
                  <CanvasBadge tone={STAGE_TONE[storm.stage]}>{STAGE_LABEL[storm.stage]}</CanvasBadge>
                  <CanvasBadge tone={storm.status === 'active' ? 'success' : 'neutral'}>
                    {BRAINSTORM_STATUS_LABEL[storm.status]}
                  </CanvasBadge>
                  <span className="ft-tiny ft-muted">更新于 {formatShortTime(storm.updatedAt)}</span>
                </div>
                <div>
                  <h3>{storm.title}</h3>
                  <p className="ft-storm-desc" style={{ marginTop: 'var(--ts-space-2)' }}>
                    {truncateText(storm.seedIdea, 160)}
                  </p>
                </div>
                <div className="ft-stagebar" aria-label="阶段：想法 → 澄清 → 结构化 → 定稿">
                  {STAGE_ORDER.map((stage, index) => (
                    <div
                      key={stage}
                      className={cn(
                        'ft-stage',
                        index < currentIndex
                          ? 'ft-stage--done'
                          : index === currentIndex
                            ? 'ft-stage--active'
                            : undefined
                      )}
                    >
                      {STAGE_LABEL[stage]}
                    </div>
                  ))}
                </div>
                <div className="ft-storm-stats">
                  <div className="ft-storm-stat">
                    <strong>{storm.nodeCount}</strong>
                    <span>节点</span>
                  </div>
                  <div className="ft-storm-stat">
                    <strong>{storm.acceptedRequirementCount}</strong>
                    <span>已采纳需求</span>
                  </div>
                  <div className="ft-storm-stat">
                    <strong>{storm.pendingProposalCount}</strong>
                    <span>待处理提议</span>
                  </div>
                  <div className="ft-storm-stat">
                    <strong>{storm.latestVersionNo ? `v${storm.latestVersionNo}` : '未定稿'}</strong>
                    <span>最新版本</span>
                  </div>
                </div>
                <div className="ft-storm-foot">
                  <span className="ft-tiny ft-muted">
                    {storm.nodeCount} 个节点 · {storm.pendingProposalCount} 个待处理提议
                  </span>
                  <div className="ft-btnrow">
                    <button
                      type="button"
                      className="ts-btn ts-btn--ghost ts-btn--sm"
                      data-testid={`storm-delete-${storm.id}`}
                      aria-label={`删除头脑风暴 ${storm.title}`}
                      onClick={() => setDeleteTarget(storm)}
                    >
                      <Trash2 className="ts-icon" />
                      删除
                    </button>
                    <button
                      type="button"
                      className="ts-btn ts-btn--ghost ts-btn--sm"
                      onClick={() => void toggleArchive(storm.id, storm.status, storm.revision)}
                    >
                      {storm.status === 'active' ? (
                        <Archive className="ts-icon" />
                      ) : (
                        <RotateCcw className="ts-icon" />
                      )}
                      {storm.status === 'active' ? '归档' : '恢复'}
                    </button>
                    <button
                      type="button"
                      className={cn(
                        'ts-btn ts-btn--sm',
                        storm.status === 'active' ? 'ts-btn--primary' : 'ts-btn--secondary'
                      )}
                      onClick={() => navigate(`/brainstorms/${storm.id}`)}
                    >
                      打开画布
                      <ArrowRight className="ts-icon" />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
      {list.hasNextPage ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            className="ts-btn ts-btn--secondary ts-btn--sm"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? '加载中…' : '加载更多'}
          </button>
        </div>
      ) : null}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建头脑风暴</DialogTitle>
            <DialogDescription>
              阶段：{STAGE_ORDER.map((stage) => STAGE_LABEL[stage]).join(' → ')}。种子想法会自动成为画布根节点。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="storm-title">标题</Label>
              <Input
                id="storm-title"
                placeholder="例如：任务调度体验优化"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="storm-seed">种子想法</Label>
              <Textarea
                id="storm-seed"
                rows={5}
                placeholder="没有结构也没关系，把你现在想到的都写下来。"
                value={seedIdea}
                onChange={(event) => setSeedIdea(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={() => void create()}
              disabled={saving}
            >
              {saving ? '创建中…' : '创建并打开画布'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DeleteBrainstormDialog
        storm={deleteTarget}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  )
}
