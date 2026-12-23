import * as React from 'react'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import type { Brainstorm, TaskTreeNode } from '@flowtask/contracts'
import type { CanvasBridgeStatus } from './manager'
import {
  BrainstormWorkbench,
  BrainstormWorkbenchAdapterProvider,
  type BrainstormWorkbenchAdapter
} from '@flowtask/brainstorm-workbench'
import { FlowTaskOriginalIcon, FlowTaskPiMark } from './icons'
import { SHARED_STYLE_APPENDIX } from './styles'
import WORKBENCH_CSS from 'virtual:flowtask-workbench-css'

const API_ROOT = '/flowtask-brainstorm/api'
const PANEL_KEY = 'flowtask-brainstorm'

class HostClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
  }
}

async function hostJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) }
  })
  const text = await response.text()
  let payload: Record<string, unknown> = {}
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>
    } catch {
      payload = {}
    }
  }
  if (!response.ok || payload.ok !== true) {
    const error = payload.error
    const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : undefined
    throw new HostClientError(
      typeof record?.code === 'string' ? record.code : 'BRIDGE_ERROR',
      typeof record?.message === 'string' ? record.message : 'FlowTask 画布桥请求失败',
      record?.details
    )
  }
  return payload as T
}

async function fetchStatus(): Promise<CanvasBridgeStatus> {
  const payload = await hostJson<{ status: CanvasBridgeStatus }>('/status')
  return payload.status
}

async function queryBridge<T>(type: string, input?: unknown): Promise<T> {
  const payload = await hostJson<{ data: T }>('/query', {
    method: 'POST',
    body: JSON.stringify(input === undefined ? { type } : { type, input })
  })
  return payload.data
}

async function runBridgeCommand(
  type: string,
  input: unknown,
  queryClient?: QueryClient
): Promise<unknown> {
  try {
    const payload = await hostJson<{ revision: number | null; data: unknown }>('/command', {
      method: 'POST',
      body: JSON.stringify(input === undefined ? { type } : { type, input })
    })
    return payload.data
  } catch (error) {
    if (queryClient && error instanceof HostClientError && error.code === 'STATE_CONFLICT') {
      void queryClient.invalidateQueries()
    }
    throw error
  }
}

function taskOptionsToTree(options: Array<{ id: string; parentId: string | null; title: string }>): TaskTreeNode[] {
  const map = new Map<string, TaskTreeNode>()
  for (const option of options) {
    map.set(option.id, {
      id: option.id,
      parentId: option.parentId,
      title: option.title,
      children: []
    } as unknown as TaskTreeNode)
  }
  const roots: TaskTreeNode[] = []
  for (const option of options) {
    const node = map.get(option.id)!
    if (option.parentId) {
      const parent = map.get(option.parentId)
      if (parent) parent.children.push(node)
      else roots.push(node)
    } else {
      roots.push(node)
    }
  }
  return roots
}

function createDshAdapter(queryClient: QueryClient): BrainstormWorkbenchAdapter {
  const command = (type: string, input: unknown) => runBridgeCommand(type, input, queryClient)
  return {
    brainstorm: {
      overview: (input: unknown) => queryBridge('brainstorm.overview', input),
      traceability: (input: unknown) => queryBridge('brainstorm.traceability', input),
      similarGroups: (input: unknown) => queryBridge('brainstorm.similarGroups', input),
      version: (input: unknown) => queryBridge('brainstorm.version', input),
      versionDiff: (input: unknown) => queryBridge('brainstorm.versionDiff', input),
      update: (input: unknown) => command('brainstorm.update', input),
      createNode: (input: unknown) => command('brainstorm.createNode', input),
      updateNode: (input: unknown) => command('brainstorm.updateNode', input),
      acceptNode: (input: unknown) => command('brainstorm.acceptNode', input),
      acceptSubtree: (input: unknown) => command('brainstorm.acceptSubtree', input),
      rejectNode: (input: unknown) => command('brainstorm.rejectNode', input),
      mergeNodes: (input: unknown) => command('brainstorm.mergeNodes', input),
      vote: (input: unknown) => command('brainstorm.vote', input),
      moveNode: (input: unknown) => command('brainstorm.moveNode', input),
      deleteNode: (input: unknown) => command('brainstorm.deleteNode', input),
      undo: (input: unknown) => command('brainstorm.undo', input),
      startRound: (input: unknown) => command('brainstorm.startRound', input),
      closeRound: (input: unknown) => command('brainstorm.closeRound', input),
      finalize: (input: unknown) => command('brainstorm.finalize', input),
      fork: (input: unknown) => command('brainstorm.fork', input),
      generatePreview: (input: unknown) => queryBridge('brainstorm.generatePreview', input),
      generateTasks: (input: unknown) => command('brainstorm.generateTasks', input)
    } as unknown as BrainstormWorkbenchAdapter['brainstorm'],
    tasks: {
      tree: async () =>
        taskOptionsToTree(
          await queryBridge<Array<{ id: string; parentId: string | null; title: string }>>(
            'canvas.taskOptions'
          )
        )
    } as BrainstormWorkbenchAdapter['tasks']
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '操作失败，请稍后重试'
}

function FlowTaskPanelIcon({ size }: { size: number; active?: boolean }) {
  return <FlowTaskOriginalIcon size={size} />
}

function PairingScreen({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [code, setCode] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setMessage(null)
    try {
      await hostJson('/pair', { method: 'POST', body: JSON.stringify({ code: code.trim() }) })
      setCode('')
      setMessage('配对成功，正在连接 FlowTask 画布桥…')
      await onRefresh()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ftwb-dsh-state" data-flowtask-pairing>
      <FlowTaskPiMark className="ftwb-dsh-state__mark" />
      <p className="ftwb-dsh-eyebrow">FLOWTASK · DSH</p>
      <h2>连接 FlowTask 头脑风暴</h2>
      <p className="ftwb-dsh-lead">
        打开 FlowTask 的“接入与配置 → DSH 插件”，生成一次性配对码后填入下方。配对码只在本机有效，画布凭据不会进入浏览器存储。
      </p>
      <form className="ftwb-dsh-pairform" onSubmit={(event) => void submit(event)}>
        <label htmlFor="flowtask-dsh-pair-code">配对码</label>
        <div className="ftwb-dsh-pairrow">
          <input
            id="flowtask-dsh-pair-code"
            name="pairing-code"
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="粘贴 FlowTask 生成的配对码"
          />
          <button type="submit" disabled={busy || !code.trim()}>
            {busy ? '配对中…' : '连接'}
          </button>
        </div>
      </form>
      {message ? (
        <p className="ftwb-dsh-message" role="status">
          {message}
        </p>
      ) : null}
      <p className="ftwb-dsh-footnote">配对由 FlowTask 桌面端确认；DSH 不修改 FlowTask 的数据文件。</p>
    </div>
  )
}

function DisconnectedScreen({
  status,
  onRefresh,
  onUnpair
}: {
  status: CanvasBridgeStatus
  onRefresh: () => Promise<void>
  onUnpair: () => Promise<void>
}) {
  return (
    <div className="ftwb-dsh-state" data-flowtask-disconnected>
      <FlowTaskPiMark className="ftwb-dsh-state__mark" />
      <p className="ftwb-dsh-eyebrow">FLOWTASK · DSH</p>
      <h2>FlowTask 暂时不可用</h2>
      <p className="ftwb-dsh-lead">
        {status.state === 'offline'
          ? '请确认 FlowTask 桌面端正在运行并能访问画布桥。已配对凭据会保留，连接恢复后回到画布。'
          : status.message ?? '当前无法连接 FlowTask 画布桥。'}
      </p>
      {status.state === 'incompatible' ? (
        <p className="ftwb-dsh-message" role="alert">
          当前 DSH 插件与 FlowTask 画布桥协议不兼容。请升级 FlowTask 或从新版本 FlowTask 重新安装本插件。
        </p>
      ) : null}
      {status.state === 'offline' ? (
        <div className="ftwb-dsh-state__actions">
          <button type="button" onClick={() => void onRefresh()}>
            重新检查
          </button>
          <button type="button" className="ftwb-dsh-linkbutton" onClick={() => void onUnpair()}>
            解除本机配对
          </button>
        </div>
      ) : null}
      <p className="ftwb-dsh-footnote">连接恢复前不会提交任何画布写入。</p>
    </div>
  )
}

function StormChooser({
  onSelect,
  refreshToken
}: {
  onSelect: (brainstormId: string) => void
  refreshToken: number
}) {
  const queryClient = useQueryClient()
  const listQuery = useQuery({
    queryKey: ['dsh-brainstorm-list', refreshToken],
    queryFn: () =>
      queryBridge<{ items: Brainstorm[] }>('brainstorm.list', {
        limit: 100
      })
  })
  const [title, setTitle] = React.useState('')
  const [seed, setSeed] = React.useState('')
  const [creating, setCreating] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)
  const create = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!title.trim() || !seed.trim() || creating) return
    setCreating(true)
    setMessage(null)
    try {
      const detail = (await runBridgeCommand(
        'brainstorm.create',
        { title: title.trim(), seedIdea: seed.trim() },
        queryClient
      )) as { brainstorm: { id: string } }
      setTitle('')
      setSeed('')
      await queryClient.invalidateQueries()
      onSelect(detail.brainstorm.id)
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setCreating(false)
    }
  }
  return (
    <div className="ftwb-dsh-chooser" data-flowtask-chooser>
      <div className="ftwb-dsh-chooser__head">
        <div>
          <p className="ftwb-dsh-eyebrow">FLOWTASK · DSH</p>
          <h1>FlowTask 头脑风暴</h1>
          <p className="ftwb-dsh-lead">选择一个进行中或已归档的头脑风暴；画布内保留桌面端的完整工作台能力。</p>
        </div>
        <span className="ftwb-dsh-online">
          <span aria-hidden="true" />
          已连接 FlowTask
        </span>
      </div>
      <div className="ftwb-dsh-chooser__grid">
        <section aria-label="选择头脑风暴">
          <h2>打开画布</h2>
          {listQuery.isLoading ? <p className="ftwb-dsh-muted">正在加载头脑风暴…</p> : null}
          {listQuery.isError ? (
            <p className="ftwb-dsh-message" role="alert">
              {errorMessage(listQuery.error)}
            </p>
          ) : null}
          {listQuery.data && listQuery.data.items.length === 0 ? (
            <p className="ftwb-dsh-muted">还没有头脑风暴。可在右侧新建一个。</p>
          ) : null}
          <div className="ftwb-dsh-storms">
            {listQuery.data?.items.map((storm) => (
              <button
                key={storm.id}
                type="button"
                className="ftwb-dsh-storm"
                onClick={() => onSelect(storm.id)}
              >
                <span className="ftwb-dsh-storm__title">{storm.title}</span>
                <span className="ftwb-dsh-storm__meta">
                  {storm.status === 'active' ? '进行中' : '已归档'} · {storm.nodeCount} 个节点
                  {storm.pendingProposalCount > 0 ? ` · ${storm.pendingProposalCount} 个待审提议` : ''}
                </span>
              </button>
            ))}
          </div>
        </section>
        <form className="ftwb-dsh-newstorm" onSubmit={(event) => void create(event)}>
          <h2>新建头脑风暴</h2>
          <label htmlFor="flowtask-dsh-storm-title">标题</label>
          <input
            id="flowtask-dsh-storm-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={500}
            placeholder="这次想讨论什么"
          />
          <label htmlFor="flowtask-dsh-storm-seed">种子想法</label>
          <textarea
            id="flowtask-dsh-storm-seed"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
            maxLength={20000}
            rows={4}
            placeholder="写下一句话或一个问题"
          />
          <button type="submit" disabled={creating || !title.trim() || !seed.trim()}>
            {creating ? '创建中…' : '创建并打开画布'}
          </button>
          {message ? (
            <p className="ftwb-dsh-message" role="alert">
              {message}
            </p>
          ) : null}
        </form>
      </div>
    </div>
  )
}

function PanelBody() {
  const queryClient = useQueryClient()
  const [status, setStatus] = React.useState<CanvasBridgeStatus | null>(null)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [refreshToken, setRefreshToken] = React.useState(0)
  const [portalContainer, setPortalContainer] = React.useState<HTMLDivElement | null>(null)
  const [dark, setDark] = React.useState(() => document.body.hasAttribute('data-ds-dark-theme'))
  const seqRef = React.useRef(0)

  const refreshStatus = React.useCallback(async (): Promise<void> => {
    try {
      setStatus(await fetchStatus())
    } catch {
      // DSH 会话鉴权失败等宿主级错误由 DSH 展示；不伪造已连接状态
    }
  }, [])

  React.useEffect(() => {
    void refreshStatus()
    const timer = setInterval(() => void refreshStatus(), 3000)
    return () => clearInterval(timer)
  }, [refreshStatus])

  React.useEffect(() => {
    const syncTheme = (): void => setDark(document.body.hasAttribute('data-ds-dark-theme'))
    syncTheme()
    const observer = new MutationObserver(syncTheme)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    let stopped = false
    const loop = async (): Promise<void> => {
      while (!stopped) {
        try {
          const response = await fetch(`${API_ROOT}/notifications?since=${seqRef.current}`, {
            signal: controller.signal
          })
          const payload = (await response.json()) as {
            ok?: boolean
            seq?: number
            changed?: boolean
          }
          if (!response.ok || payload.ok !== true) throw new Error('notification failed')
          seqRef.current = typeof payload.seq === 'number' ? payload.seq : seqRef.current
          if (payload.changed) {
            setRefreshToken((value) => value + 1)
            void queryClient.invalidateQueries()
            await refreshStatus()
          }
        } catch {
          if (stopped) break
          await new Promise((resolve) => setTimeout(resolve, 1500))
        }
      }
    }
    void loop()
    return () => {
      stopped = true
      controller.abort()
    }
  }, [queryClient, refreshStatus])

  React.useEffect(() => {
    const globals = globalThis as { __FLOWTASK_WORKBENCH_PORTAL__?: HTMLElement }
    const previous = globals.__FLOWTASK_WORKBENCH_PORTAL__
    if (portalContainer) globals.__FLOWTASK_WORKBENCH_PORTAL__ = portalContainer
    return () => {
      if (globals.__FLOWTASK_WORKBENCH_PORTAL__ === portalContainer) {
        if (previous) globals.__FLOWTASK_WORKBENCH_PORTAL__ = previous
        else delete globals.__FLOWTASK_WORKBENCH_PORTAL__
      }
    }
  }, [portalContainer])

  const adapter = React.useMemo(() => createDshAdapter(queryClient), [queryClient])
  const state = status?.state ?? null
  const unpair = async (): Promise<void> => {
    await hostJson('/unpair', { method: 'POST', body: '{}' })
    setSelectedId(null)
    await refreshStatus()
  }

  return (
    <div className="flowtask-dsh-scope" data-flowtask-brainstorm-panel>
      <div className={dark ? 'ftwb-dsh-shell dark' : 'ftwb-dsh-shell'}>
        {state === 'online' ? (
          selectedId ? (
            <div className="ftwb-dsh-workbench">
              <BrainstormWorkbenchAdapterProvider adapter={adapter}>
                <BrainstormWorkbench
                  brainstormId={selectedId}
                  onBack={() => setSelectedId(null)}
                  onOpenBrainstorm={(id) => setSelectedId(id)}
                />
              </BrainstormWorkbenchAdapterProvider>
            </div>
          ) : (
            <div className="ftwb-dsh-stage">
              <StormChooser onSelect={setSelectedId} refreshToken={refreshToken} />
            </div>
          )
        ) : state === null ? (
          <div className="ftwb-dsh-state">
            <p className="ftwb-dsh-lead">正在检查 FlowTask 画布桥…</p>
          </div>
        ) : state === 'unpaired' ? (
          status?.message ? (
            <div className="ftwb-dsh-state">
              <p className="ftwb-dsh-message" role="alert">
                {status.message}
              </p>
              <PairingScreen onRefresh={refreshStatus} />
            </div>
          ) : (
            <PairingScreen onRefresh={refreshStatus} />
          )
        ) : (
          <DisconnectedScreen
            status={status!}
            onRefresh={refreshStatus}
            onUnpair={unpair}
          />
        )}
        <div ref={setPortalContainer} data-flowtask-portal-root />
      </div>
      <Toaster position="bottom-right" richColors />
    </div>
  )
}

export function FlowTaskBrainstormPanel() {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: true }
        }
      })
  )
  return (
    <QueryClientProvider client={queryClient}>
      <PanelBody />
    </QueryClientProvider>
  )
}

export const inject = ['slots']

export function apply(ctx: {
  slots: {
    inject(key: string, callback: () => () => void): void
    register(meta: Record<string, unknown>, component: unknown): () => void
  }
  effect(callback: () => () => void): void
}): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.flowtaskDsh = 'workbench'
    style.textContent = `${WORKBENCH_CSS}\n${SHARED_STYLE_APPENDIX}`
    document.head.appendChild(style)
    return () => style.remove()
  })
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_KEY,
        order: 20,
        label: 'FlowTask 头脑风暴'
      },
      FlowTaskPanelIcon
    )
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_KEY
      },
      FlowTaskBrainstormPanel
    )
  )
}
