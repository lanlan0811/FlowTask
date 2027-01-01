import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Copy, KeyRound, PlugZap, RefreshCw, ShieldCheck, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import type {
  DshBridgePairingCode,
  DshDesktopPluginState,
  DshPluginId
} from '@flowtask/contracts'
import { copyText, errorMessage, formatDateTime } from '@/lib/format'

function expiryLabel(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value))
}

function installActionLabel(state: DshDesktopPluginState | null, version: string): string {
  if (state === 'outdated') return `一键更新到 ${version}`
  if (state === 'broken') return '修复安装'
  return '一键安装到 DSH'
}

export function DshPluginDetailPage() {
  const params = useParams()
  const pluginId: DshPluginId | null =
    params.pluginId === 'brainstorm' || params.pluginId === 'visualizer'
      ? params.pluginId
      : null
  const isBrainstorm = pluginId === 'brainstorm'
  const queryClient = useQueryClient()
  const [pairing, setPairing] = useState<DshBridgePairingCode | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState<'pairing' | 'revoke' | null>(null)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)

  const info = useQuery({
    queryKey: ['dsh-plugin', 'info'],
    queryFn: () => window.flowtask.dsh.info(),
    refetchInterval: 3000,
    enabled: isBrainstorm
  })
  const desktop = useQuery({
    queryKey: ['dsh-plugin', 'catalog'],
    queryFn: () => window.flowtask.dsh.desktopPlugins(),
    staleTime: 30_000,
    refetchOnWindowFocus: false
  })
  const plugin = desktop.data?.plugins.find((item) => item.id === pluginId) ?? null

  useEffect(() => {
    if (!pairing) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pairing])

  useEffect(() => {
    if (desktop.data?.state === 'ready' && plugin?.state === 'current') {
      setInstallError(null)
    }
  }, [desktop.data?.state, plugin?.state])

  const copy = async (text: string, label: string) => {
    if (await copyText(text)) {
      toast.success(`${label}已复制`)
    } else {
      toast.error('复制失败，请重试')
    }
  }

  const createPairingCode = async () => {
    if (busy) return
    setBusy('pairing')
    try {
      const created = await window.flowtask.dsh.createPairing()
      setPairing(created)
      setNow(Date.now())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '生成配对码失败')
    } finally {
      setBusy(null)
    }
  }

  const installPlugin = async () => {
    if (installing || !plugin?.canInstall || !pluginId) return
    setInstalling(true)
    setInstallError(null)
    try {
      const next = await window.flowtask.dsh.installDesktopPlugin({ pluginId })
      queryClient.setQueryData(['dsh-plugin', 'catalog'], next)
      if (next.plugins.find((item) => item.id === pluginId)?.state === 'current') {
        toast.success(`${plugin.title} 已安装并启用`)
      }
    } catch (error) {
      setInstallError(errorMessage(error))
    } finally {
      setInstalling(false)
    }
  }

  const revokeClient = async (clientId: string, label: string) => {
    if (busy || !window.confirm(`撤销「${label}」的 DSH 配对？该客户端需要重新配对才能继续访问画布。`)) {
      return
    }
    setBusy('revoke')
    try {
      await window.flowtask.dsh.revokeClient({ clientId })
      await queryClient.invalidateQueries({ queryKey: ['dsh-plugin', 'info'] })
      toast.success('已撤销 DSH 配对')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '撤销配对失败')
    } finally {
      setBusy(null)
    }
  }

  if (!pluginId) {
    return (
      <div className="ft-content h-full" data-testid="dsh-plugin-detail">
        <div className="ft-card p-6">
          <p className="font-medium">未找到这个 DSH 插件</p>
          <p className="ft-tiny ft-muted mt-1">请返回插件选择页重新选择。</p>
          <Link to="/dsh-plugin" className="ts-btn ts-btn--secondary ts-btn--sm mt-3 inline-flex">
            <ArrowLeft className="ts-icon" />
            返回插件选择
          </Link>
        </div>
      </div>
    )
  }
  if (isBrainstorm && info.isLoading) {
    return (
      <div className="ft-content h-full" data-testid="dsh-plugin-page">
        <div className="ft-card p-6">正在读取 DSH 插件安装信息…</div>
      </div>
    )
  }
  if (isBrainstorm && (info.isError || !info.data)) {
    return (
      <div className="ft-content h-full" data-testid="dsh-plugin-page">
        <div className="ft-card p-6">
          <p className="font-medium">DSH 插件安装信息读取失败</p>
          <p className="ft-tiny ft-muted mt-1">
            {info.error instanceof Error ? info.error.message : '请重试'}
          </p>
          <button
            type="button"
            className="ts-btn ts-btn--secondary ts-btn--sm mt-3"
            onClick={() => void info.refetch()}
          >
            <RefreshCw className="ts-icon" />
            重试
          </button>
        </div>
      </div>
    )
  }

  const data = info.data ?? null
  const activeClients = data?.clients.filter((client) => !client.revokedAt) ?? []
  const revokedClients = data?.clients.filter((client) => client.revokedAt) ?? []
  const pairingExpired = pairing ? new Date(pairing.expiresAt).getTime() <= now : false
  const installLabel = installActionLabel(
    plugin?.state ?? null,
    plugin?.version ?? data?.pluginVersion ?? ''
  )

  return (
    <div className="ft-content h-full" data-testid="dsh-plugin-detail">
      <div className="ft-page-head">
        <div>
          <Link
            to="/dsh-plugin"
            className="ts-btn ts-btn--ghost ts-btn--sm mb-3 inline-flex"
            data-testid="dsh-plugin-back"
          >
            <ArrowLeft className="ts-icon" />
            返回插件选择
          </Link>
          <h2>{plugin?.title ?? 'DSH 插件'}</h2>
          <p>{plugin?.description ?? '查看并安装 FlowTask 随附的 DSH 插件。'}</p>
        </div>
      </div>

      <div className="grid gap-4">
        <section className="ft-card p-5" aria-labelledby="dsh-install-title">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 id="dsh-install-title" className="flex items-center gap-2 text-base font-semibold">
                <PlugZap className="ts-icon" />
                安装 DSH 插件
              </h3>
              <p className="ft-tiny ft-muted mt-1">
                不需要复制插件目录，也不需要打开 DSH 的插件页；安装结果以 DSH 自己记录的配置为准。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {desktop.data?.desktopVersion ? (
                <span className="ts-badge whitespace-nowrap" data-testid="dsh-desktop-version">
                  DSH {desktop.data.desktopVersion}
                </span>
              ) : null}
              <span className="ts-badge whitespace-nowrap">插件 {plugin?.version ?? '—'}</span>
            </div>
          </div>

          <div
            className="mt-4 rounded-lg border border-border bg-muted/40 p-4"
            data-testid="dsh-install-state"
            aria-live="polite"
          >
            {desktop.isLoading ? (
              <p className="text-sm text-muted-foreground">正在识别 DSH Desktop…</p>
            ) : desktop.isError || !desktop.data ? (
              <div>
                <p className="text-sm font-medium">无法读取 DSH Desktop 状态</p>
                <p className="ft-tiny ft-muted mt-1">
                  {desktop.error ? errorMessage(desktop.error) : '请重试'}
                </p>
              </div>
            ) : desktop.data.state !== 'ready' ? (
              <div>
                <p className="text-sm font-medium">暂时无法一键安装</p>
                <p className="ft-tiny ft-muted mt-1">
                  {desktop.data.reason ?? '请稍后重新检测。'}
                </p>
              </div>
            ) : plugin?.state === 'current' ? (
              <div className="flex items-start gap-3">
                <ShieldCheck className="ts-icon mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-medium" data-testid="dsh-install-success">
                    已安装并启用
                  </p>
                  <p className="ft-tiny ft-muted mt-1">
                    当前 DSH 已记录插件 {plugin.installedVersion ?? plugin.version ?? '—'}，无需再次安装。
                    DSH 会按自己的机制加载插件；如果尚未出现“{plugin.title}”入口，请等待重载或重启 DSH。
                  </p>
                </div>
              </div>
            ) : plugin?.canInstall ? (
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="ts-btn ts-btn--primary ts-btn--sm"
                    data-testid="dsh-install-button"
                    disabled={installing}
                    onClick={() => void installPlugin()}
                  >
                    {installing ? (
                      <RefreshCw className="ts-icon animate-spin" />
                    ) : (
                      <PlugZap className="ts-icon" />
                    )}
                    {installing ? '正在安装到 DSH…' : installLabel}
                  </button>
                  <span className="ft-tiny ft-muted">由 DSH 校验、写入并启用</span>
                </div>
                <p className="ft-tiny ft-muted mt-2">
                  {plugin.state === 'missing'
                    ? `将把随包插件 ${plugin.version ?? '—'} 安装到当前 DSH 的 desktop 配置，无需复制目录或登录 DSH 账号。`
                    : plugin.state === 'outdated'
                      ? `当前 DSH 记录的是 ${plugin.installedVersion ?? '旧版本'}；将安装当前随包版本 ${plugin.version ?? '—'} 并重新启用。`
                      : 'DSH 中已有的插件记录不完整；将按相同流程重新安装当前随包版本并核实结果。'}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium">当前状态不允许一键处理</p>
                <p className="ft-tiny ft-muted mt-1">
                  {plugin?.reason ?? desktop.data.reason ?? '请在 DSH 中确认插件状态后重新检测。'}
                </p>
              </div>
            )}
          </div>

          {installError ? (
            <p
              className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              role="alert"
              data-testid="dsh-install-error"
            >
              {installError}
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="ft-tiny ft-muted">
              安装与启用由已识别的 DSH Desktop 自己完成，FlowTask 不直接改写 DSH 配置。
            </p>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              data-testid="dsh-desktop-refresh"
              disabled={desktop.isFetching || installing}
              onClick={() => void desktop.refetch()}
            >
              <RefreshCw className={`ts-icon${desktop.isFetching ? ' animate-spin' : ''}`} />
              {desktop.isFetching ? '检测中…' : '重新检测'}
            </button>
          </div>

          <p className="ft-tiny ft-muted mt-3" data-testid="dsh-version-policy">
            {isBrainstorm
              ? '当前插件提供完整画布并只同步头脑风暴数据。'
              : '当前插件只读展示执行过程，不写入 Session、不执行工具或模型。'}
            {plugin?.enginesDsh
              ? `需 DSH ${plugin.enginesDsh} 与当前 FlowTask 同机运行；`
              : '不声明 DSH 版本范围，由 DSH 在安装和加载时自行判定；'}
            插件版本与 FlowTask 安装包一致。
          </p>
        </section>

        {isBrainstorm && data ? (
          <>
        <section className="ft-card p-5" aria-labelledby="dsh-pair-title">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 id="dsh-pair-title" className="flex items-center gap-2 text-base font-semibold">
                <KeyRound className="ts-icon" />
                配对 DSH 插件
              </h3>
              <p className="ft-tiny ft-muted mt-1">
                配对码只在本机有效、仅可使用一次，默认 10 分钟内过期。长期凭据只保存在 DSH
                的凭据服务，本页不会显示它。
              </p>
            </div>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm whitespace-nowrap"
              data-testid="dsh-generate-code"
              disabled={busy !== null || !data.bridgeRunning}
              onClick={() => void createPairingCode()}
            >
              <KeyRound className="ts-icon" />
              {pairing ? '重新生成配对码' : '生成配对码'}
            </button>
          </div>
          {!data.bridgeRunning ? (
            <p className="ft-tiny ft-muted mt-4">
              画布桥未运行，无法生成配对码。请重启 FlowTask 或查看日志。
            </p>
          ) : null}
          {pairing ? (
            <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4" data-testid="dsh-pairing-panel">
              <div className="flex flex-wrap items-center gap-3">
                <code
                  className="rounded bg-background px-3 py-2 font-mono text-lg tracking-wide"
                  data-testid="dsh-pairing-code"
                >
                  {pairingExpired ? '已过期' : pairing.code}
                </code>
                {!pairingExpired ? (
                  <button
                    type="button"
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    onClick={() => void copy(pairing.code, '配对码')}
                  >
                    <Copy className="ts-icon" />
                    复制配对码
                  </button>
                ) : null}
              </div>
              <p className="ft-tiny ft-muted mt-2">
                {pairingExpired
                  ? '该配对码已过期，请重新生成。'
                  : `有效期至 ${expiryLabel(pairing.expiresAt)}。请在 DSH 的 FlowTask 面板中填入。`}
              </p>
            </div>
          ) : null}
        </section>

        <section className="ft-card p-5" aria-labelledby="dsh-clients-title">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 id="dsh-clients-title" className="flex items-center gap-2 text-base font-semibold">
                <ShieldCheck className="ts-icon" />
                已配对客户端
              </h3>
              <p className="ft-tiny ft-muted mt-1">
                每个 DSH Host 实例对应一个客户端。撤销后它立即失去画布访问权，需要重新配对。
              </p>
            </div>
            <span className="ts-badge whitespace-nowrap">{activeClients.length} 个在线配对</span>
          </div>
          {activeClients.length === 0 ? (
            <p className="ft-tiny ft-muted mt-4" data-testid="dsh-no-clients">
              还没有已配对客户端。完成上面的安装与配对后，它会出现在这里。
            </p>
          ) : (
            <div className="mt-4 grid gap-2">
              {activeClients.map((client) => (
                <div
                  key={client.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
                  data-testid="dsh-client-row"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{client.label}</div>
                    <div className="ft-tiny ft-muted">
                      创建于 {formatDateTime(client.createdAt)} ·{' '}
                      {client.lastSeenAt ? `最近活动 ${formatDateTime(client.lastSeenAt)}` : '尚未连接'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    data-testid="dsh-revoke-client"
                    disabled={busy !== null}
                    onClick={() => void revokeClient(client.id, client.label)}
                  >
                    <Unplug className="ts-icon" />
                    立即撤销
                  </button>
                </div>
              ))}
            </div>
          )}
          {revokedClients.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                已撤销记录（{revokedClients.length}）
              </summary>
              <div className="mt-2 grid gap-1">
                {revokedClients.map((client) => (
                  <div key={client.id} className="ft-tiny ft-muted">
                    {client.label} · 撤销于 {formatDateTime(client.revokedAt!)}
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </section>
          </>
        ) : null}
      </div>
    </div>
  )
}
