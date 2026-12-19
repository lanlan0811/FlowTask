import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, ArrowRight, Lightbulb, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { BrainstormStage, BrainstormStatus } from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { BrainstormStatusBadge, StageBadge } from '@/components/common/Badges'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { errorMessage, formatDateTime, truncateText } from '@/lib/format'
import { STAGE_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const STAGE_ORDER: BrainstormStage[] = ['idea', 'clarify', 'structure', 'finalized']

export function BrainstormsPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<'all' | BrainstormStatus>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [seedIdea, setSeedIdea] = useState('')
  const [saving, setSaving] = useState(false)

  const list = useQuery({
    queryKey: ['brainstorms', 'list', filter],
    queryFn: () =>
      window.flowtask.brainstorm.list({
        limit: 100,
        ...(filter === 'all' ? {} : { status: filter })
      })
  })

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
      await queryClient.invalidateQueries()
      toast.success('头脑风暴已创建')
      setCreateOpen(false)
      navigate(`/brainstorms/${detail.brainstorm.id}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const toggleArchive = async (id: string, status: BrainstormStatus) => {
    try {
      await window.flowtask.brainstorm.update({
        brainstormId: id,
        status: status === 'active' ? 'archived' : 'active'
      })
      await queryClient.invalidateQueries()
      toast.success(status === 'active' ? '已归档' : '已恢复为进行中')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      <PageHeader
        eyebrow="BRAINSTORM"
        title="头脑风暴"
        description="从一个种子想法出发，逐步澄清、结构化成需求与验收要点，定稿成不可变版本后再生成任务树。外部 AI 只能提议，采纳后才进入正式内容。"
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus />
            新建头脑风暴
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filter} onValueChange={(value) => setFilter(value as 'all' | BrainstormStatus)}>
          <SelectTrigger className="w-[150px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="active">进行中</SelectItem>
            <SelectItem value="archived">已归档</SelectItem>
          </SelectContent>
        </Select>
        <Badge variant="outline">共 {list.data?.items.length ?? 0} 个头脑风暴</Badge>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isLoading ? (
          <LoadingState label="加载头脑风暴…" />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={Lightbulb}
            title="还没有头脑风暴"
            description="从一个模糊想法开始，先发散问题与回答，再收敛成需求和验收要点。"
            action={<Button onClick={() => setCreateOpen(true)}><Plus />新建头脑风暴</Button>}
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {list.data?.items.map((storm) => (
              <Card key={storm.id} className="group transition-colors hover:border-primary/40">
                <CardHeader className="gap-2">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span className="line-clamp-1">{storm.title}</span>
                    <StageBadge stage={storm.stage} />
                    <BrainstormStatusBadge status={storm.status} />
                  </CardTitle>
                  <p className="line-clamp-2 text-sm text-muted-foreground">
                    {truncateText(storm.seedIdea, 160)}
                  </p>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <div className="grid grid-cols-4 gap-2" aria-label="阶段进度">
                    {STAGE_ORDER.map((stage, index) => {
                      const currentIndex = STAGE_ORDER.indexOf(storm.stage)
                      const reached = index <= currentIndex
                      return (
                        <div key={stage} className="grid gap-1">
                          <div className={cn('h-1 rounded-full', reached ? 'bg-primary' : 'bg-muted')} />
                          <div
                            className={cn(
                              'text-[11px]',
                              index === currentIndex
                                ? 'font-medium text-primary'
                                : reached
                                  ? 'text-secondary-foreground'
                                  : 'text-muted-foreground'
                            )}
                          >
                            {STAGE_LABEL[stage]}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-3 border-y border-border py-3 sm:grid-cols-4">
                    <StormStat label="节点" value={storm.nodeCount} />
                    <StormStat label="已采纳需求" value={storm.acceptedRequirementCount} />
                    <StormStat label="待处理提议" value={storm.pendingProposalCount} />
                    <StormStat label="最新版本" value={storm.latestVersionNo ? `v${storm.latestVersionNo}` : '未定稿'} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11px] text-muted-foreground">
                      更新于 {formatDateTime(storm.updatedAt)}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void toggleArchive(storm.id, storm.status)}
                      >
                        {storm.status === 'active' ? <Archive /> : <RotateCcw />}
                        {storm.status === 'active' ? '归档' : '恢复'}
                      </Button>
                      <Button size="sm" onClick={() => navigate(`/brainstorms/${storm.id}`)}>
                        打开画布
                        <ArrowRight />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建头脑风暴</DialogTitle>
            <DialogDescription>
              阶段：{([ 'idea', 'clarify', 'structure', 'finalized' ] as const).map((stage) => STAGE_LABEL[stage]).join(' → ')}。种子想法会自动成为画布根节点。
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
            <Button variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button onClick={() => void create()} disabled={saving}>
              {saving ? '创建中…' : '创建并打开画布'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StormStat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-base font-medium leading-tight text-foreground">{value}</span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  )
}
