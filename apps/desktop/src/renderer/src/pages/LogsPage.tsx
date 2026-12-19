import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { BellRing, CheckCircle2, ChevronDown, Info, RefreshCw, ScrollText, XCircle } from 'lucide-react'
import type {
  AuditLog,
  ListAuditLogsInput,
  ListIntegrationLogsInput,
  TaskTreeNode
} from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { SourceBadge } from '@/components/common/Badges'
import { AuditLogDialog } from '@/components/logs/AuditLogDialog'
import { RollbackDialog } from '@/components/logs/RollbackDialog'
import { errorMessage, formatDateTime, truncateText } from '@/lib/format'

const PAGE_SIZE = 50

export function LogsPage() {
  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      <PageHeader
        eyebrow="LOGS"
        title="日志"
        description="所有写操作都进入操作日志；外部 REST 与 MCP 调用进入外部调用日志；到期提醒进入通知日志。"
      />
      <div className="flex items-start gap-3 rounded-md border border-primary/30 bg-accent px-4 py-3 text-sm leading-normal text-secondary-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>日志只追加，不因界面筛选而改写。回滚会生成新的审计记录，不会删除原始操作。</span>
      </div>
      <Tabs defaultValue="audit" className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <TabsList className="w-fit">
          <TabsTrigger value="audit"><ScrollText />操作日志</TabsTrigger>
          <TabsTrigger value="integrations"><RefreshCw />外部调用</TabsTrigger>
          <TabsTrigger value="notifications"><BellRing />通知日志</TabsTrigger>
        </TabsList>
        <div className="min-h-0 flex-1 overflow-hidden pt-4">
          <TabsContent value="audit" className="h-full overflow-y-auto">
            <AuditPanel />
          </TabsContent>
          <TabsContent value="integrations" className="h-full overflow-y-auto">
            <IntegrationPanel />
          </TabsContent>
          <TabsContent value="notifications" className="h-full overflow-y-auto">
            <NotificationPanel />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  )
}

function LoadMoreButton({ hasNextPage, fetching, onClick }: { hasNextPage: boolean; fetching: boolean; onClick: () => void }) {
  if (!hasNextPage) return <div className="py-4 text-center text-xs text-muted-foreground">已经到底了</div>
  return (
    <div className="flex justify-center py-4">
      <Button variant="outline" size="sm" onClick={onClick} disabled={fetching}>
        <ChevronDown />
        {fetching ? '加载中…' : '加载更多'}
      </Button>
    </div>
  )
}

function AuditPanel() {
  const [draft, setDraft] = useState({ action: '', entityType: '', source: 'all' })
  const [filters, setFilters] = useState(draft)
  const [detailLog, setDetailLog] = useState<AuditLog | null>(null)
  const [rollbackLogId, setRollbackLogId] = useState<string | null>(null)
  const query = useInfiniteQuery({
    queryKey: ['logs', 'audit', filters],
    queryFn: ({ pageParam }) => {
      const input: ListAuditLogsInput = {
        limit: PAGE_SIZE,
        ...(filters.action.trim() ? { action: filters.action.trim() } : {}),
        ...(filters.entityType.trim() ? { entityType: filters.entityType.trim() } : {}),
        ...(filters.source !== 'all' ? { source: filters.source as ListAuditLogsInput['source'] } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }
      return window.flowtask.logs.audit(input)
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined
  })
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data])

  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-end gap-2 p-3">
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">Action</label>
          <Input
            className="h-8 w-[180px] text-xs"
            placeholder="如 task.update"
            value={draft.action}
            onChange={(event) => setDraft({ ...draft, action: event.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">实体类型</label>
          <Input
            className="h-8 w-[140px] text-xs"
            placeholder="如 task / issue"
            value={draft.entityType}
            onChange={(event) => setDraft({ ...draft, entityType: event.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">来源</label>
          <Select value={draft.source} onValueChange={(value) => setDraft({ ...draft, source: value })}>
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="ui">界面</SelectItem>
              <SelectItem value="rest">REST</SelectItem>
              <SelectItem value="mcp">MCP</SelectItem>
              <SelectItem value="fcvm">FCVM</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button size="sm" onClick={() => setFilters({ ...draft })}>筛选</Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft({ action: '', entityType: '', source: 'all' })
            setFilters({ action: '', entityType: '', source: 'all' })
          }}
        >
          清空
        </Button>
      </Card>
      {query.isLoading ? (
        <LoadingState label="加载操作日志…" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={ScrollText} title="没有操作日志" description="界面与外部接口的写操作都会记录在这里。" />
      ) : (
        <div className="grid gap-2">
          {items.map((log) => (
            <div key={log.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{log.action}</Badge>
                    <SourceBadge source={log.source} />
                    <span className="text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</span>
                    <span className="text-xs text-muted-foreground">操作者：{log.actor}</span>
                    {log.rollbackable ? <Badge variant="success">可回滚</Badge> : null}
                  </div>
                  <div className="mt-1.5 text-sm leading-relaxed">{log.summary}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{log.entityType} · {log.entityId}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setDetailLog(log)}>
                    查看
                  </Button>
                  {log.rollbackable ? (
                    <Button variant="outline" size="sm" data-testid="rollback-preview" onClick={() => setRollbackLogId(log.id)}>
                      回滚预览
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 ? (
        <LoadMoreButton
          hasNextPage={Boolean(query.hasNextPage)}
          fetching={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        />
      ) : null}
      <AuditLogDialog
        log={detailLog}
        onOpenChange={(open) => {
          if (!open) setDetailLog(null)
        }}
        onRollback={(log) => {
          setDetailLog(null)
          setRollbackLogId(log.id)
        }}
      />
      <RollbackDialog
        open={Boolean(rollbackLogId)}
        onOpenChange={(open) => {
          if (!open) setRollbackLogId(null)
        }}
        logId={rollbackLogId}
      />
    </div>
  )
}

function IntegrationPanel() {
  const [draft, setDraft] = useState({ kind: 'all', ok: 'all', route: '' })
  const [filters, setFilters] = useState(draft)
  const query = useInfiniteQuery({
    queryKey: ['logs', 'integrations', filters],
    queryFn: ({ pageParam }) => {
      const input: ListIntegrationLogsInput = {
        limit: PAGE_SIZE,
        ...(filters.kind !== 'all' ? { kind: filters.kind as ListIntegrationLogsInput['kind'] } : {}),
        ...(filters.ok !== 'all' ? { ok: filters.ok === 'ok' } : {}),
        ...(filters.route.trim() ? { toolOrRoute: filters.route.trim() } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }
      return window.flowtask.logs.integrations(input)
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined
  })
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data]
  )
  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-end gap-2 p-3">
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">类型</label>
          <Select value={draft.kind} onValueChange={(value) => setDraft({ ...draft, kind: value })}>
            <SelectTrigger className="h-8 w-[120px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="rest">REST</SelectItem>
              <SelectItem value="mcp">MCP</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">结果</label>
          <Select value={draft.ok} onValueChange={(value) => setDraft({ ...draft, ok: value })}>
            <SelectTrigger className="h-8 w-[120px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="ok">成功</SelectItem>
              <SelectItem value="fail">失败</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">工具或路由</label>
          <Input
            className="h-8 w-[220px] text-xs"
            placeholder="如 get_next_task"
            value={draft.route}
            onChange={(event) => setDraft({ ...draft, route: event.target.value })}
          />
        </div>
        <Button size="sm" onClick={() => setFilters({ ...draft })}>筛选</Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft({ kind: 'all', ok: 'all', route: '' })
            setFilters({ kind: 'all', ok: 'all', route: '' })
          }}
        >
          清空
        </Button>
      </Card>
      {query.isLoading ? (
        <LoadingState label="加载外部调用日志…" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={RefreshCw} title="没有外部调用日志" description="外部 AI 通过 REST 或 MCP 的每次调用都会记录耗时、结果与参数摘要。" />
      ) : (
        <div className="grid gap-2">
          {items.map((log) => (
            <div key={log.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={log.kind === 'mcp' ? 'default' : 'secondary'}>{log.kind.toUpperCase()}</Badge>
                {log.ok ? (
                  <Badge variant="success"><CheckCircle2 className="size-3" />成功</Badge>
                ) : (
                  <Badge variant="danger"><XCircle className="size-3" />{log.errorCode ?? '失败'}</Badge>
                )}
                <span className="font-mono text-xs font-medium">{log.toolOrRoute}</span>
                <span className="text-xs text-muted-foreground">{log.client}</span>
                <span className="text-xs text-muted-foreground">{log.durationMs} ms</span>
                <span className="ml-auto text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</span>
              </div>
              <div className="mt-2 break-all rounded-md bg-muted/30 px-2 py-1.5 font-mono text-[11px] text-muted-foreground">
                {truncateText(log.requestSummary, 600)}
              </div>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 ? (
        <LoadMoreButton
          hasNextPage={Boolean(query.hasNextPage)}
          fetching={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        />
      ) : null}
    </div>
  )
}

function NotificationPanel() {
  const [taskId, setTaskId] = useState('')
  const [appliedTaskId, setAppliedTaskId] = useState('')
  const tree = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 })
  })
  const titleById = useMemo(() => {
    const map = new Map<string, string>()
    const visit = (nodes: TaskTreeNode[]): void => {
      for (const node of nodes) {
        map.set(node.id, node.title)
        visit(node.children)
      }
    }
    if (tree.data) visit(tree.data)
    return map
  }, [tree.data])
  const query = useInfiniteQuery({
    queryKey: ['logs', 'notifications', appliedTaskId],
    queryFn: ({ pageParam }) =>
      window.flowtask.logs.notifications({
        limit: PAGE_SIZE,
        ...(appliedTaskId ? { taskId: appliedTaskId } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined
  })
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data]
  )
  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-end gap-2 p-3">
        <div className="grid gap-1">
          <label className="text-[11px] text-muted-foreground">任务 ID</label>
          <Input
            className="h-8 w-[300px] text-xs"
            placeholder="留空显示全部"
            value={taskId}
            onChange={(event) => setTaskId(event.target.value)}
          />
        </div>
        <Button size="sm" onClick={() => setAppliedTaskId(taskId.trim())}>筛选</Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setTaskId('')
            setAppliedTaskId('')
          }}
        >
          清空
        </Button>
      </Card>
      {query.isLoading ? (
        <LoadingState label="加载通知日志…" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={BellRing} title="没有到期通知" description="任务截止时间到达且尚未完成时，每个 (任务, 截止时间) 只提醒一次。" />
      ) : (
        <div className="grid gap-2">
          {items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center gap-2 text-sm">
                <BellRing className="size-4 text-amber-500" />
                <span className="font-medium">{titleById.get(item.taskId) ?? `任务 ${item.taskId}`}</span>
                <Badge variant="warning">due</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>截止 {formatDateTime(item.dueAt)}</span>
                <span>触发 {formatDateTime(item.firedAt)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 ? (
        <LoadMoreButton
          hasNextPage={Boolean(query.hasNextPage)}
          fetching={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        />
      ) : null}
    </div>
  )
}
