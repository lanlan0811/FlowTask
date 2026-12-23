import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, PlugZap, RefreshCw, ShieldCheck, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import type { DshBridgePairingCode } from '@flowtask/contracts'
import { formatDateTime } from '@/lib/format'

function expiryLabel(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value))
}

export function DshPluginPage() {
  const queryClient = useQueryClient()
  const [pairing, setPairing] = useState<DshBridgePairingCode | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState<'pairing' | 'revoke' | null>(null)

  const info = useQuery({
    queryKey: ['dsh-plugin', 'info'],
    queryFn: () => window.flowtask.dsh.info(),
    refetchInterval: 3000
  })

  useEffect(() => {
    if (!pairing) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pairing])

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label}已复制`)
    } catch {
      toast.error('复制失败，请手动选择文本复制')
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

  if (info.isLoading) {
    return (
      <div className="ft-content h-full" data-testid="dsh-plugin-page">
        <div className="ft-card p-6">正在读取 DSH 插件安装信息…</div>
      </div>
    )
  }
  if (info.isError || !info.data) {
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

  const data = info.data
  const activeClients = data.clients.filter((client) => !client.revokedAt)
  const revokedClients = data.clients.filter((client) => client.revokedAt)
  const pairingExpired = pairing ? new Date(pairing.expiresAt).getTime() <= now : false

  return (
    <div className="ft-content h-full" data-testid="dsh-plugin-page">
      <div className="ft-page-head">
        <div>
          <h2>DSH 插件</h2>
          <p>
            把 FlowTask 的完整头脑风暴工作台接入 DSH。插件随 FlowTask 安装包分发，由 DSH
            自己的插件管理界面安装；FlowTask 不修改 DSH 的用户配置。画布桥只在本机回环地址通信，
            并使用独立的配对凭据。
          </p>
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
                不需要在 FlowTask 里登录 DSH 账号；安装和启用由 DSH 的“插件 → 添加插件（本地目录）”完成。
              </p>
            </div>
            <span className="ts-badge whitespace-nowrap">插件 {data.pluginVersion}</span>
          </div>
          <ol className="mt-4 grid gap-3 text-sm">
            <li>
              <strong>1.</strong> 在 DSH 打开“插件 → 添加插件”，选择“本地目录”。
            </li>
            <li>
              <strong>2.</strong> 粘贴下面的 FlowTask 插件目录并确认安装；安装后在 DSH 左侧打开
              “FlowTask 头脑风暴”。
            </li>
            <li>
              <strong>3.</strong> 回到本页生成一次性配对码，并在 DSH 的 FlowTask 面板中填入。
            </li>
          </ol>
          <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
            <div className="ft-tiny ft-muted mb-1">本次 FlowTask 随附的插件目录</div>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1.5 text-xs"
                data-testid="dsh-plugin-path"
              >
                {data.pluginDirectory}
              </code>
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                data-testid="dsh-plugin-copy-path"
                onClick={() => void copy(data.pluginDirectory, '插件目录')}
              >
                <Copy className="ts-icon" />
                复制目录
              </button>
            </div>
          </div>
          <p className="ft-tiny ft-muted mt-3">
            当前插件提供完整画布并只同步头脑风暴数据。需 DSH {data.enginesDsh} 与 FlowTask 2.5.2
            同机运行；插件版本与 FlowTask 安装包一致。
          </p>
        </section>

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
      </div>
    </div>
  )
}
