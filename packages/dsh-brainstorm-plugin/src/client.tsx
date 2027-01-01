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
import { formatShortTime } from '@/lib/format'
import { BRAINSTORM_STATUS_LABEL, STAGE_LABEL } from '@/lib/labels'
import { FlowTaskOriginalIcon } from './icons'
import { SHARED_STYLE_APPENDIX } from './styles'
import {
  DisconnectedView,
  LoadingView,
  PairingView,
  StormLobbyView,
  summarizeStorms,
  type MessageTone,
  type StormCardModel
} from './ui'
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

function PairingScreen({
  onRefresh,
  notice
}: {
  onRefresh: () => Promise<void>
  notice?: string | null
}) {
  const [code, setCode] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)
  const [messageTone, setMessageTone] = React.useState<MessageTone | null>(null)
  const submit = async (): Promise<void> => {
    if (!code.trim() || busy) return
    setBusy(true)
    setMessage(null)
    setMessageTone(null)
    try {
      await hostJson('/pair', { method: 'POST', body: JSON.stringify({ code: code.trim() }) })
      setCode('')
      setMessage('配对成功，正在连接 FlowTask 画布桥…')
      setMessageTone('success')
      await onRefresh()
    } catch (error) {
      setMessage(errorMessage(error))
      setMessageTone('error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <PairingView
      code={code}
      busy={busy}
      message={message}
      messageTone={messageTone}
      notice={notice}
      onCodeChange={setCode}
      onSubmit={() => void submit()}
    />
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
  const create = async (): Promise<void> => {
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
  const storms = React.useMemo<StormCardModel[]>(
    () =>
      (listQuery.data?.items ?? []).map((storm) => ({
        id: storm.id,
        title: storm.title,
        archived: storm.status === 'archived',
        statusLabel: BRAINSTORM_STATUS_LABEL[storm.status],
        stageLabel: STAGE_LABEL[storm.stage],
        nodeCount: storm.nodeCount,
        pendingProposalCount: storm.pendingProposalCount,
        updatedLabel: formatShortTime(storm.updatedAt)
      })),
    [listQuery.data]
  )
  const summary = React.useMemo(
    () => summarizeStorms(listQuery.data?.items ?? []),
    [listQuery.data]
  )
  return (
    <StormLobbyView
      storms={storms}
      summary={summary}
      loading={listQuery.isLoading}
      error={listQuery.isError ? errorMessage(listQuery.error) : null}
      title={title}
      seed={seed}
      creating={creating}
      message={message}
      onTitleChange={setTitle}
      onSeedChange={setSeed}
      onCreate={() => void create()}
      onSelect={onSelect}
      onRetry={() => void listQuery.refetch()}
    />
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
          await new Promise((resolve) => setTimeout(resolve, 1500))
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
          <LoadingView />
        ) : state === 'unpaired' ? (
          <PairingScreen onRefresh={refreshStatus} notice={status?.message ?? null} />
        ) : (
          <DisconnectedView
            status={status!}
            onRefresh={() => void refreshStatus()}
            onUnpair={() => void unpair()}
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
