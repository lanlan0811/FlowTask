import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, ArrowRight, Lightbulb, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { BrainstormStatus } from '@flowtask/contracts'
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
    <div className="flex h-full flex-col gap-4 overflow-hidden p-5">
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
      <div className="flex items-center gap-2">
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
          <div className="grid gap-3 xl:grid-cols-2">
            {list.data?.items.map((storm) => (
              <Card key={storm.id} className="group transition-colors hover:border-primary/40">
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      <span className="line-clamp-1">{storm.title}</span>
                      <StageBadge stage={storm.stage} />
                      <BrainstormStatusBadge status={storm.status} />
                    </CardTitle>
                    <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                      {truncateText(storm.seedIdea, 160)}
                    </p>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{storm.nodeCount} 个节点</span>
                    <span>{storm.acceptedRequirementCount} 个已采纳需求</span>
                    <span>{storm.pendingProposalCount} 个待处理提议</span>
                    <span>{storm.latestVersionNo ? `最新 v${storm.latestVersionNo}` : '未定稿'}</span>
                    <span>{formatDateTime(storm.updatedAt)}</span>
                  </div>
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
                      打开
                      <ArrowRight />
                    </Button>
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
