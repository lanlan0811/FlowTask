import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { useInfiniteQuery, useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  BellRing,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  RefreshCw,
  ScrollText,
  XCircle
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type {
  AuditLog,
  ListAuditLogsInput,
  ListIntegrationLogsInput,
  NotificationLogKind,
  TaskTreeNode
} from '@flowtask/contracts'
import { ErrorState } from '@/components/common/EmptyState'
import { AuditLogDialog } from '@/components/logs/AuditLogDialog'
import { RollbackDialog } from '@/components/logs/RollbackDialog'
import { errorMessage, formatDateTime, formatShortTime, truncateText } from '@/lib/format'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 50

function setOptionalParam(params: URLSearchParams, key: string, value: string): void {
  const trimmed = value.trim()
  if (trimmed) params.set(key, trimmed)
  else params.delete(key)
}

function toIsoFromLocalInput(value: string): string | undefined {
  if (!value) return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

type LogTab = 'audit' | 'integrations' | 'notifications'

const TAB_ORDER: LogTab[] = ['audit', 'integrations', 'notifications']

const LOG_TABS: Array<{ key: LogTab; label: string }> = [
  { key: 'audit', label: '操作日志' },
  { key: 'integrations', label: '外部调用' },
  { key: 'notifications', label: '通知日志' }
]

const NOTIFICATION_KIND_LABEL: Record<NotificationLogKind, string> = {
  due: '到期提醒',
  cognitive_escalation: 'FCVM 升级提醒'
}

type TabCount = { loaded: number; more: boolean }

type ReportCount = (tab: LogTab, loaded: number | null, more: boolean) => void

const SOURCE_LABEL: Record<string, string> = {
  ui: '界面',
  rest: 'REST',
  mcp: 'MCP',
  fcvm: 'FCVM',
  mobile: '移动端',
  user: '用户',
  external: '外部'
}

function SourcePill({ source }: { source: string }) {
  const info = source === 'rest' || source === 'mcp' || source === 'fcvm' || source === 'mobile'
  return (
    <span className={info ? 'ts-badge ts-badge--info' : 'ts-badge'}>
      {SOURCE_LABEL[source] ?? source}
    </span>
  )
}

function PanelLoading({ label }: { label: string }) {
  return (
    <div className="ts-empty">
      <span className="ts-empty__icon">
        <Loader2 className="ts-icon animate-spin" />
      </span>
      <p className="ts-empty__desc">{label}</p>
    </div>
  )
}

function PanelEmpty({
  icon: Icon,
  title,
  description
}: {
  icon: LucideIcon
  title: string
  description: string
}) {
  return (
    <div className="ts-empty">
      <span className="ts-empty__icon">
        <Icon className="ts-icon" />
      </span>
      <div className="ts-empty__title">{title}</div>
      <p className="ts-empty__desc">{description}</p>
    </div>
  )
}

function LoadMoreFooter({
  loaded,
  hasNextPage,
  fetching,
  onLoadMore,
  note
}: {
  loaded: number
  hasNextPage: boolean
  fetching: boolean
  onLoadMore: () => void
  note?: string
}) {
  return (
    <div className="ft-loadmore">
      {hasNextPage ? (
        <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={onLoadMore} disabled={fetching}>
          <ChevronDown className="ts-icon" />
          {fetching ? '加载中…' : '加载更多'}
        </button>
      ) : null}
      <span>
        已显示 {loaded}
        {hasNextPage ? '+' : ''} 条{hasNextPage ? '' : ' · 已经到底了'}
        {note ? ` · ${note}` : ''}
      </span>
    </div>
  )
}

function FilterSummary({ items }: { items: string[] }) {
  return (
    <div className="ft-logfilter-summary">
      <span className="ft-logfilter-summary__label">当前筛选</span>
      {items.length > 0 ? (
        items.map((item) => (
          <span className="ft-filterchip" key={item}>
            {item}
          </span>
        ))
      ) : (
        <span className="ft-logfilter-summary__empty">未设置条件，显示全部</span>
      )}
    </div>
  )
}

function flattenTaskOptions(
  nodes: TaskTreeNode[],
  depth = 0
): Array<{ id: string; label: string }> {
  const result: Array<{ id: string; label: string }> = []
  for (const node of nodes) {
    result.push({ id: node.id, label: `${'　'.repeat(depth)}${node.title}` })
    result.push(...flattenTaskOptions(node.children, depth + 1))
  }
  return result
}

export function LogsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const fetching = useIsFetching({ queryKey: ['logs'] }) > 0
  const [counts, setCounts] = useState<Partial<Record<LogTab, TabCount>>>({})

  const rawTab = searchParams.get('tab')
  const tab: LogTab = rawTab === 'integrations' || rawTab === 'notifications' ? rawTab : 'audit'

  const reportCount = useCallback<ReportCount>((key, loaded, more) => {
    setCounts((prev) => {
      const current = prev[key]
      if (loaded === null) {
        if (!current) return prev
        const next = { ...prev }
        delete next[key]
        return next
      }
      if (current?.loaded === loaded && current.more === more) return prev
      return { ...prev, [key]: { loaded, more } }
    })
  }, [])

  const selectTab = (nextTab: LogTab) => {
    const nextParams = new URLSearchParams(searchParams)
    if (nextTab === 'audit') nextParams.delete('tab')
    else nextParams.set('tab', nextTab)
    setSearchParams(nextParams, { replace: true })
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: LogTab) => {
    const currentIndex = TAB_ORDER.indexOf(current)
    let nextIndex: number
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % TAB_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = TAB_ORDER.length - 1
    } else {
      return
    }
    event.preventDefault()
    const nextTab = TAB_ORDER[nextIndex]
    selectTab(nextTab)
    window.requestAnimationFrame(() => {
      document.getElementById(`logs-tab-${nextTab}`)?.focus()
    })
  }

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['logs'] })
  }

  return (
    <div className="ft-content h-full ft-logs-page">
      <header className="ft-logs-head">
        <div className="ft-logs-heading">
          <span className="ft-logs-eyebrow">追踪与审计</span>
          <h2>审计日志</h2>
          <p>
            所有写操作进入操作日志；外部 REST 与 MCP 调用进入外部调用日志；到期提醒与 FCVM
            升级提醒进入通知日志。操作日志可预览快照差异并回滚。
          </p>
        </div>
        <div className="ft-logs-head-actions">
          <button
            type="button"
            className="ts-btn ts-btn--secondary ts-btn--sm ft-logs-refresh"
            onClick={refresh}
            aria-busy={fetching}
          >
            <RefreshCw className={cn('ts-icon', fetching && 'animate-spin')} />
            刷新
          </button>
        </div>
      </header>

      <div className="ft-logs-shell">
        <div className="ft-logs-tabsrow">
          <div className="ts-tabs ft-logtabs" role="tablist" aria-label="日志类型">
          {LOG_TABS.map((item) => {
            const active = tab === item.key
            const count = counts[item.key]
            return (
              <button
                key={item.key}
                id={`logs-tab-${item.key}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`logs-panel-${item.key}`}
                tabIndex={active ? 0 : -1}
                data-state={active ? 'active' : 'inactive'}
                className={cn('ts-tab', active && 'ts-tab--active')}
                onClick={() => selectTab(item.key)}
                onKeyDown={(event) => onTabKeyDown(event, item.key)}
              >
                <span>{item.label}</span>
                {count ? (
                  <span className="ft-logtab-count" aria-hidden="true">
                    {count.loaded}
                    {count.more ? '+' : ''}
                  </span>
                ) : null}
              </button>
            )
          })}
          </div>
          <div className="ft-logs-footnote">
            <Info className="ts-icon" />
            <span>日志只追加，不因筛选而改写；回滚会生成新的审计记录，不会删除原始操作。</span>
          </div>
        </div>

        <div className="ts-i-tabs">
          <AuditPanel tab="audit" hidden={tab !== 'audit'} reportCount={reportCount} />
          <IntegrationPanel
            tab="integrations"
            hidden={tab !== 'integrations'}
            reportCount={reportCount}
          />
          <NotificationPanel
            tab="notifications"
            hidden={tab !== 'notifications'}
            reportCount={reportCount}
          />
        </div>
      </div>
    </div>
  )
}

function AuditPanel({
  tab,
  hidden,
  reportCount
}: {
  tab: LogTab
  hidden: boolean
  reportCount: ReportCount
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlAction = searchParams.get('auditAction') ?? ''
  const urlEntityType = searchParams.get('auditEntityType') ?? ''
  const urlSource = searchParams.get('auditSource') ?? 'all'
  const urlFrom = searchParams.get('auditFrom') ?? ''
  const urlTo = searchParams.get('auditTo') ?? ''
  const filters = useMemo(
    () => ({
      action: urlAction,
      entityType: urlEntityType,
      source: urlSource,
      from: urlFrom,
      to: urlTo
    }),
    [urlAction, urlEntityType, urlSource, urlFrom, urlTo]
  )
  const [draft, setDraft] = useState(filters)
  const [detailLog, setDetailLog] = useState<AuditLog | null>(null)
  const [rollbackLogId, setRollbackLogId] = useState<string | null>(null)
  useEffect(() => {
    setDraft(filters)
  }, [filters])

  const fromIso = toIsoFromLocalInput(filters.from)
  const toIso = toIsoFromLocalInput(filters.to)
  const query = useInfiniteQuery({
    queryKey: ['logs', 'audit', filters],
    queryFn: ({ pageParam }) => {
      const input: ListAuditLogsInput = {
        limit: PAGE_SIZE,
        summaryOnly: true,
        ...(filters.action.trim() ? { action: filters.action.trim() } : {}),
        ...(filters.entityType.trim() ? { entityType: filters.entityType.trim() } : {}),
        ...(filters.source !== 'all' ? { source: filters.source as ListAuditLogsInput['source'] } : {}),
        ...(fromIso ? { from: fromIso } : {}),
        ...(toIso ? { to: toIso } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }
      return window.flowtask.logs.audit(input)
    },
    enabled: !hidden,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    maxPages: 3
  })
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data])

  useEffect(() => {
    reportCount(tab, query.data ? items.length : null, Boolean(query.hasNextPage))
  }, [tab, query.data, items.length, query.hasNextPage, reportCount])

  const applyFilters = () => {
    const next = new URLSearchParams(searchParams)
    setOptionalParam(next, 'auditAction', draft.action)
    setOptionalParam(next, 'auditEntityType', draft.entityType)
    if (draft.source !== 'all') next.set('auditSource', draft.source)
    else next.delete('auditSource')
    setOptionalParam(next, 'auditFrom', draft.from)
    setOptionalParam(next, 'auditTo', draft.to)
    setSearchParams(next, { replace: true })
  }

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams)
    for (const key of [
      'auditAction',
      'auditEntityType',
      'auditSource',
      'auditFrom',
      'auditTo'
    ]) {
      next.delete(key)
    }
    setSearchParams(next, { replace: true })
    setDraft({ action: '', entityType: '', source: 'all', from: '', to: '' })
  }

  const activeFilters = [
    filters.action ? `动作：${filters.action}` : null,
    filters.entityType ? `实体：${filters.entityType}` : null,
    filters.source !== 'all' ? `来源：${SOURCE_LABEL[filters.source] ?? filters.source}` : null,
    filters.from ? `开始：${filters.from.replace('T', ' ')}` : null,
    filters.to ? `结束：${filters.to.replace('T', ' ')}` : null
  ].filter((item): item is string => Boolean(item))

  return (
    <div
      id={`logs-panel-${tab}`}
      role="tabpanel"
      aria-labelledby={`logs-tab-${tab}`}
      hidden={hidden}
      className="ft-loginner"
    >
      <section className="ft-card ft-logcard">
        <div className="ft-filterbar ft-logfilter">
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-action">
              操作动作
            </label>
            <input
              id="log-action"
              className="ts-input ts-input--sm"
              placeholder="如 task.update"
              value={draft.action}
              onChange={(event) => setDraft({ ...draft, action: event.target.value })}
            />
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-entity">
              实体类型
            </label>
            <input
              id="log-entity"
              className="ts-input ts-input--sm"
              placeholder="如 task / issue"
              value={draft.entityType}
              onChange={(event) => setDraft({ ...draft, entityType: event.target.value })}
            />
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-source">
              来源
            </label>
            <select
              id="log-source"
              className="ts-select ft-filterselect"
              value={draft.source}
              onChange={(event) => setDraft({ ...draft, source: event.target.value })}
            >
              <option value="all">全部</option>
              <option value="ui">界面</option>
              <option value="rest">REST</option>
              <option value="mcp">MCP</option>
              <option value="fcvm">FCVM</option>
              <option value="mobile">移动端</option>
            </select>
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-audit-from">
              开始时间
            </label>
            <input
              id="log-audit-from"
              className="ts-input ts-input--sm"
              type="datetime-local"
              value={draft.from}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
              data-testid="log-audit-from"
            />
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-audit-to">
              结束时间
            </label>
            <input
              id="log-audit-to"
              className="ts-input ts-input--sm"
              type="datetime-local"
              value={draft.to}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              data-testid="log-audit-to"
            />
          </div>
          <div className="ft-filteractions">
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={applyFilters}
              data-testid="log-audit-apply"
            >
              筛选
            </button>
            <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" onClick={clearFilters}>
              清空
            </button>
          </div>
        </div>
        <FilterSummary items={activeFilters} />

        {query.isLoading ? (
          <PanelLoading label="加载操作日志…" />
        ) : query.isError ? (
          <div className="ft-logstate">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <PanelEmpty
            icon={ScrollText}
            title="没有操作日志"
            description="界面与外部接口的写操作都会记录在这里。"
          />
        ) : (
          <>
            <div className="ft-tablewrap">
              <table className="ts-table ft-logtable ft-logtable--audit">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>操作</th>
                    <th>摘要</th>
                    <th>来源</th>
                    <th>操作者</th>
                    <th style={{ textAlign: 'right' }}>回滚</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((log) => (
                    <tr key={log.id}>
                      <td className="ft-tiny ft-muted" title={formatDateTime(log.createdAt)}>
                        {formatShortTime(log.createdAt)}
                      </td>
                      <td>
                        <span className="ft-action">{log.action}</span>
                      </td>
                      <td className="ft-summarycol">{log.summary}</td>
                      <td>
                        <SourcePill source={log.source} />
                      </td>
                      <td className="ft-small">{log.actor}</td>
                      <td>
                        <div className="ft-tableactions">
                          <button
                            type="button"
                            className="ts-btn ts-btn--ghost ts-btn--sm"
                            onClick={() => setDetailLog(log)}
                          >
                            查看
                          </button>
                          {log.rollbackable ? (
                            <button
                              type="button"
                              className="ts-badge ts-badge--success cursor-pointer"
                              data-testid="rollback-preview"
                              onClick={() => setRollbackLogId(log.id)}
                            >
                              回滚预览
                            </button>
                          ) : (
                            <span className="ft-tiny ft-muted">仅审计</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMoreFooter
              loaded={items.length}
              hasNextPage={Boolean(query.hasNextPage)}
              fetching={query.isFetchingNextPage}
              onLoadMore={() => void query.fetchNextPage()}
            />
          </>
        )}
      </section>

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

function IntegrationPanel({
  tab,
  hidden,
  reportCount
}: {
  tab: LogTab
  hidden: boolean
  reportCount: ReportCount
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlKind = searchParams.get('intKind') ?? 'all'
  const urlOk = searchParams.get('intOk') ?? 'all'
  const urlRoute = searchParams.get('intRoute') ?? ''
  const urlFrom = searchParams.get('intFrom') ?? ''
  const urlTo = searchParams.get('intTo') ?? ''
  const filters = useMemo(
    () => ({ kind: urlKind, ok: urlOk, route: urlRoute, from: urlFrom, to: urlTo }),
    [urlKind, urlOk, urlRoute, urlFrom, urlTo]
  )
  const [draft, setDraft] = useState(filters)
  useEffect(() => {
    setDraft(filters)
  }, [filters])

  const fromIso = toIsoFromLocalInput(filters.from)
  const toIso = toIsoFromLocalInput(filters.to)
  const query = useInfiniteQuery({
    queryKey: ['logs', 'integrations', filters],
    queryFn: ({ pageParam }) => {
      const input: ListIntegrationLogsInput = {
        limit: PAGE_SIZE,
        ...(filters.kind !== 'all' ? { kind: filters.kind as ListIntegrationLogsInput['kind'] } : {}),
        ...(filters.ok !== 'all' ? { ok: filters.ok === 'ok' } : {}),
        ...(filters.route.trim() ? { toolOrRoute: filters.route.trim() } : {}),
        ...(fromIso ? { from: fromIso } : {}),
        ...(toIso ? { to: toIso } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }
      return window.flowtask.logs.integrations(input)
    },
    enabled: !hidden,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    maxPages: 3
  })
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data]
  )

  useEffect(() => {
    reportCount(tab, query.data ? items.length : null, Boolean(query.hasNextPage))
  }, [tab, query.data, items.length, query.hasNextPage, reportCount])

  const applyFilters = () => {
    const next = new URLSearchParams(searchParams)
    if (draft.kind !== 'all') next.set('intKind', draft.kind)
    else next.delete('intKind')
    if (draft.ok !== 'all') next.set('intOk', draft.ok)
    else next.delete('intOk')
    setOptionalParam(next, 'intRoute', draft.route)
    setOptionalParam(next, 'intFrom', draft.from)
    setOptionalParam(next, 'intTo', draft.to)
    setSearchParams(next, { replace: true })
  }

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams)
    for (const key of ['intKind', 'intOk', 'intRoute', 'intFrom', 'intTo']) {
      next.delete(key)
    }
    setSearchParams(next, { replace: true })
    setDraft({ kind: 'all', ok: 'all', route: '', from: '', to: '' })
  }

  const activeFilters = [
    filters.kind !== 'all' ? `类型：${filters.kind.toUpperCase()}` : null,
    filters.ok !== 'all' ? `结果：${filters.ok === 'ok' ? '成功' : '失败'}` : null,
    filters.route.trim() ? `接口：${filters.route.trim()}` : null,
    filters.from ? `开始：${filters.from.replace('T', ' ')}` : null,
    filters.to ? `结束：${filters.to.replace('T', ' ')}` : null
  ].filter((item): item is string => Boolean(item))

  return (
    <div
      id={`logs-panel-${tab}`}
      role="tabpanel"
      aria-labelledby={`logs-tab-${tab}`}
      hidden={hidden}
      className="ft-loginner"
    >
      <section className="ft-card ft-logcard">
        <div className="ft-filterbar ft-logfilter">
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-kind">
              类型
            </label>
            <select
              id="log-kind"
              className="ts-select ft-filterselect"
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value })}
            >
              <option value="all">全部</option>
              <option value="rest">REST</option>
              <option value="mcp">MCP</option>
            </select>
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-ok">
              结果
            </label>
            <select
              id="log-ok"
              className="ts-select ft-filterselect"
              value={draft.ok}
              onChange={(event) => setDraft({ ...draft, ok: event.target.value })}
            >
              <option value="all">全部</option>
              <option value="ok">成功</option>
              <option value="fail">失败</option>
            </select>
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-route">
              工具或路由
            </label>
            <input
              id="log-route"
              className="ts-input ts-input--sm"
              placeholder="如 get_next_task"
              value={draft.route}
              onChange={(event) => setDraft({ ...draft, route: event.target.value })}
            />
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-integration-from">
              开始时间
            </label>
            <input
              id="log-integration-from"
              className="ts-input ts-input--sm"
              type="datetime-local"
              value={draft.from}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
              data-testid="log-integration-from"
            />
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-integration-to">
              结束时间
            </label>
            <input
              id="log-integration-to"
              className="ts-input ts-input--sm"
              type="datetime-local"
              value={draft.to}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              data-testid="log-integration-to"
            />
          </div>
          <div className="ft-filteractions">
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={applyFilters}
              data-testid="log-integration-apply"
            >
              筛选
            </button>
            <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" onClick={clearFilters}>
              清空
            </button>
          </div>
        </div>
        <FilterSummary items={activeFilters} />

        {query.isLoading ? (
          <PanelLoading label="加载外部调用日志…" />
        ) : query.isError ? (
          <div className="ft-logstate">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <PanelEmpty
            icon={RefreshCw}
            title="没有外部调用日志"
            description="外部 AI 通过 REST 或 MCP 的每次调用都会记录耗时、结果与参数摘要。"
          />
        ) : (
          <>
            <div className="ft-tablewrap">
              <table className="ts-table ft-logtable ft-logtable--integration">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>接口</th>
                    <th>方法</th>
                    <th>状态</th>
                    <th>耗时</th>
                    <th>调用方</th>
                    <th>请求摘要</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((log) => (
                    <tr key={log.id}>
                      <td className="ft-tiny ft-muted" title={formatDateTime(log.createdAt)}>
                        {formatShortTime(log.createdAt)}
                      </td>
                      <td>
                        <span className="ft-mono ft-small">{log.toolOrRoute}</span>
                      </td>
                      <td>
                        <span className="ts-badge">{log.kind.toUpperCase()}</span>
                      </td>
                      <td>
                        {log.ok ? (
                          <span className="ts-badge ts-badge--success">
                            <CheckCircle2 className="size-3" />
                            成功
                          </span>
                        ) : (
                          <span className="ts-badge ts-badge--danger">
                            <XCircle className="size-3" />
                            {log.errorCode ?? '失败'}
                          </span>
                        )}
                      </td>
                      <td className="ft-small">{log.durationMs} ms</td>
                      <td className="ft-small">{log.client}</td>
                      <td className="ft-summarycol">
                        <span className="ft-mono ft-tiny ft-muted">
                          {truncateText(log.requestSummary, 600)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMoreFooter
              loaded={items.length}
              hasNextPage={Boolean(query.hasNextPage)}
              fetching={query.isFetchingNextPage}
              onLoadMore={() => void query.fetchNextPage()}
              note="外部调用日志只读"
            />
          </>
        )}
      </section>
    </div>
  )
}

function NotificationPanel({
  tab,
  hidden,
  reportCount
}: {
  tab: LogTab
  hidden: boolean
  reportCount: ReportCount
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const appliedTaskId = searchParams.get('noteTask') ?? ''
  const appliedKindParam = searchParams.get('noteKind')
  const appliedKind: NotificationLogKind | 'all' =
    appliedKindParam === 'due' || appliedKindParam === 'cognitive_escalation'
      ? appliedKindParam
      : 'all'
  const [draftKind, setDraftKind] = useState<NotificationLogKind | 'all'>(appliedKind)
  const [draftTaskId, setDraftTaskId] = useState(appliedTaskId)
  useEffect(() => {
    setDraftKind(appliedKind)
    setDraftTaskId(appliedTaskId)
  }, [appliedKind, appliedTaskId])
  const tree = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 }),
    enabled: !hidden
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
  const taskOptions = useMemo(() => flattenTaskOptions(tree.data ?? []), [tree.data])
  const query = useInfiniteQuery({
    queryKey: ['logs', 'notifications', appliedKind, appliedTaskId],
    queryFn: ({ pageParam }) =>
      window.flowtask.logs.notifications({
        limit: PAGE_SIZE,
        ...(appliedKind !== 'all' ? { kind: appliedKind } : {}),
        ...(appliedTaskId ? { taskId: appliedTaskId } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {})
      }),
    enabled: !hidden,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    maxPages: 3
  })
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data]
  )

  useEffect(() => {
    reportCount(tab, query.data ? items.length : null, Boolean(query.hasNextPage))
  }, [tab, query.data, items.length, query.hasNextPage, reportCount])

  const applyFilters = () => {
    const next = new URLSearchParams(searchParams)
    if (draftKind !== 'all') next.set('noteKind', draftKind)
    else next.delete('noteKind')
    setOptionalParam(next, 'noteTask', draftTaskId)
    setSearchParams(next, { replace: true })
  }

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('noteKind')
    next.delete('noteTask')
    setSearchParams(next, { replace: true })
    setDraftKind('all')
    setDraftTaskId('')
  }

  const activeFilters = [
    appliedKind !== 'all' ? `类型：${NOTIFICATION_KIND_LABEL[appliedKind]}` : null,
    appliedTaskId
      ? `任务：${titleById.get(appliedTaskId) ?? `任务 ${appliedTaskId}`}`
      : null
  ].filter((item): item is string => Boolean(item))
  const taskOptionMissing =
    draftTaskId !== '' && !taskOptions.some((option) => option.id === draftTaskId)

  return (
    <div
      id={`logs-panel-${tab}`}
      role="tabpanel"
      aria-labelledby={`logs-tab-${tab}`}
      hidden={hidden}
      className="ft-loginner"
    >
      <section className="ft-card ft-logcard">
        <div className="ft-filterbar ft-logfilter">
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-notification-kind">
              通知类型
            </label>
            <select
              id="log-notification-kind"
              className="ts-select ft-filterselect"
              value={draftKind}
              onChange={(event) =>
                setDraftKind(event.target.value as NotificationLogKind | 'all')
              }
            >
              <option value="all">全部类型</option>
              <option value="due">到期提醒</option>
              <option value="cognitive_escalation">FCVM 升级提醒</option>
            </select>
          </div>
          <div className="ft-filterfield">
            <label className="ft-filterlabel" htmlFor="log-notification-task">
              关联任务
            </label>
            <select
              id="log-notification-task"
              className="ts-select ft-filterselect ft-notification-task-select"
              value={draftTaskId}
              onChange={(event) => setDraftTaskId(event.target.value)}
            >
              <option value="">全部任务</option>
              {taskOptionMissing ? (
                <option value={draftTaskId}>任务 {draftTaskId}</option>
              ) : null}
              {taskOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="ft-filteractions">
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={applyFilters}
              data-testid="log-notification-apply"
            >
              筛选
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--ghost ts-btn--sm"
              onClick={clearFilters}
            >
              清空
            </button>
          </div>
        </div>
        <FilterSummary items={activeFilters} />

        {query.isLoading ? (
          <PanelLoading label="加载通知日志…" />
        ) : query.isError ? (
          <div className="ft-logstate">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <PanelEmpty
            icon={BellRing}
            title="没有通知日志"
            description="到期提醒与 FCVM 升级提醒在系统通知实际发出时记录在这里；更早版本的 FCVM 提醒无法补记。"
          />
        ) : (
          <>
            <div className="ft-tablewrap ft-notelist">
              {items.map((item) => (
                <article key={item.id} className="ft-notecard" data-kind={item.kind}>
                  <span
                    className={cn(
                      'ft-noteicon',
                      item.kind === 'cognitive_escalation' && 'ft-noteicon--info'
                    )}
                  >
                    {item.kind === 'due' ? (
                      <BellRing className="ts-icon" />
                    ) : (
                      <BrainCircuit className="ts-icon" />
                    )}
                  </span>
                  <div className="ft-notemain">
                    <div className="ft-noteheading">
                      <span
                        className={cn(
                          'ts-badge',
                          item.kind === 'cognitive_escalation'
                            ? 'ts-badge--info'
                            : 'ts-badge--warning'
                        )}
                      >
                        {NOTIFICATION_KIND_LABEL[item.kind]}
                      </span>
                      <strong>
                        {item.kind === 'due'
                          ? (titleById.get(item.taskId) ?? '已删除或未知任务')
                          : item.title}
                      </strong>
                    </div>
                    <p className="ft-notebody">{item.body}</p>
                    <div className="ft-notemeta">
                      <span>任务：{titleById.get(item.taskId) ?? `任务 ${item.taskId}`}</span>
                      {item.kind === 'due' && item.dueAt ? (
                        <span>截止：{formatDateTime(item.dueAt)}</span>
                      ) : null}
                      <span>触发：{formatDateTime(item.firedAt)}</span>
                    </div>
                  </div>
                  <div className="ft-note-side">
                    <time className="ft-notetime" dateTime={item.firedAt}>
                      {formatShortTime(item.firedAt)}
                    </time>
                    <div className="ft-note-actions">
                      <Link to={`/tasks/${item.taskId}`} className="ft-note-link">
                        查看任务
                      </Link>
                      {item.kind === 'cognitive_escalation' && item.sessionId ? (
                        <Link
                          to={`/cognitive?session=${encodeURIComponent(item.sessionId)}`}
                          className="ft-note-link"
                        >
                          查看会话
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <LoadMoreFooter
              loaded={items.length}
              hasNextPage={Boolean(query.hasNextPage)}
              fetching={query.isFetchingNextPage}
              onLoadMore={() => void query.fetchNextPage()}
              note="通知日志只读"
            />
          </>
        )}
      </section>
    </div>
  )
}
