import { useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  BellRing,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDriveDownload,
  Info,
  KeyRound,
  Lock,
  Palette,
  RefreshCw,
  Server,
  Smartphone
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  ThemePreference,
  UpdateSourceId,
  UpdateSourcePreference,
  UpdaterPhase
} from '@flowtask/contracts'
import { CanvasBadge, type CanvasTone } from '@/components/common/CanvasBadges'
import { LoadingState, ErrorState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AppearanceSettings } from '@/components/settings/AppearanceSettings'
import { AutoStartSetting } from '@/components/settings/AutoStartSetting'
import { MemorySettings } from '@/components/settings/MemorySettings'
import { MobileAccessSettings } from '@/components/settings/MobileAccessSettings'
import { SettingsPanelHeader } from '@/components/settings/SettingsPanelHeader'
import { useSettings } from '@/hooks/useSettings'
import { useUpdater } from '@/hooks/useUpdater'
import { copyText, errorMessage, formatDateTime } from '@/lib/format'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { cn } from '@/lib/utils'

const UPDATE_SOURCE_LABELS: Record<UpdateSourceId, string> = {
  github: 'GitHub',
  gitcode: 'GitCode'
}

const SECTION_NAV = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'memory', label: '内存与性能', icon: Activity },
  { id: 'service', label: '本地服务', icon: Server },
  { id: 'token', label: 'API 令牌', icon: KeyRound },
  { id: 'preferences', label: '通知与托盘', icon: BellRing },
  { id: 'fcvm', label: 'FCVM 自动触发', icon: Activity },
  { id: 'mobile', label: '移动端访问', icon: Smartphone },
  { id: 'data', label: '数据与备份', icon: Database },
  { id: 'update', label: '自动更新', icon: RefreshCw },
  { id: 'about', label: '关于', icon: Info }
]

const SECTION_GROUPS = [
  { label: '界面与性能', ids: ['appearance', 'memory'] },
  { label: '连接与自动化', ids: ['service', 'token', 'preferences', 'fcvm', 'mobile'] },
  { label: '数据与系统', ids: ['data', 'update', 'about'] }
] as const

function updaterPhaseLabel(phase: UpdaterPhase, version: string | null): string {
  switch (phase) {
    case 'checking':
      return '正在检查更新…'
    case 'up-to-date':
      return '已是最新版本'
    case 'available':
      return version ? `发现新版本 v${version}` : '发现新版本'
    case 'downloading':
      return version ? `正在下载 v${version}` : '正在下载'
    case 'downloaded':
      return version ? `已下载并校验 v${version}` : '已下载并校验'
    case 'installing':
      return '正在启动安装向导'
    case 'error':
      return version ? '下载/校验失败' : '检查更新失败'
    default:
      return '尚未检查'
  }
}

function updaterBadgeTone(phase: UpdaterPhase): CanvasTone {
  if (phase === 'error') return 'danger'
  if (phase === 'up-to-date' || phase === 'downloaded') return 'success'
  if (phase === 'idle') return 'neutral'
  return 'info'
}

export function SettingsPage() {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const { state: updaterState, check: checkUpdate, reopen: reopenUpdate } = useUpdater()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const activeSection = SECTION_NAV.some((item) => item.id === requestedSection)
    ? (requestedSection as string)
    : 'appearance'
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [revealToken, setRevealToken] = useState(false)
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false)
  const [portInput, setPortInput] = useState('')
  const [savingPort, setSavingPort] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [preferenceBusy, setPreferenceBusy] = useState(false)
  const [rotating, setRotating] = useState(false)
  const rotationDrafts = useRef<{ intervalText?: string; timesText?: string }>({})

  if (settings.isLoading) {
    return (
      <div className="ft-content h-full">
        <LoadingState label="加载设置…" />
      </div>
    )
  }
  if (settings.isError || !settings.data) {
    return (
      <div className="ft-content h-full">
        <ErrorState
          message={settings.error ? errorMessage(settings.error) : '设置加载失败'}
          onRetry={() => void settings.refetch()}
        />
      </div>
    )
  }
  const data = settings.data
  const portValue = portInput || String(data.configuredPort)

  const selectSection = (id: string) => {
    if (id === activeSection) return
    const next = new URLSearchParams(searchParams)
    if (id === 'appearance') next.delete('section')
    else next.set('section', id)
    setSearchParams(next, { replace: true })
  }

  const onSectionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: string) => {
    const order = SECTION_NAV.map((item) => item.id)
    const currentIndex = order.indexOf(current)
    let nextIndex: number
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % order.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + order.length) % order.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = order.length - 1
    } else {
      return
    }
    event.preventDefault()
    const nextId = order[nextIndex]!
    selectSection(nextId)
    window.requestAnimationFrame(() => {
      document.getElementById(`settings-tab-${nextId}`)?.focus()
    })
  }

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text)
    if (ok) toast.success(`${label}已复制`)
    else toast.error('复制失败，请重试')
  }

  const rotateToken = async () => {
    setRotating(true)
    try {
      await window.flowtask.settings.rotateToken({})
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.settingsWrite)
      setRevealToken(true)
      toast.success('令牌已轮换，旧令牌立即失效')
      setRotateConfirmOpen(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setRotating(false)
    }
  }

  const savePort = async () => {
    if (savingPort) return
    const parsed = Number(portValue)
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      toast.error('端口必须是 1024–65535 的整数')
      return
    }
    setSavingPort(true)
    try {
      const updated = await window.flowtask.settings.setPort({ port: parsed })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.settingsOnly)
      setPortInput('')
      if (!updated.serverRunning || updated.actualPort !== parsed) {
        toast.error(
          `端口切换结果未确认：配置为 ${updated.configuredPort}，当前实际端口为 ${updated.actualPort ?? '未运行'}`
        )
      } else {
        toast.success(`本地服务已切换到端口 ${parsed}`)
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSavingPort(false)
    }
  }

  const updatePreferences = async (patch: {
    theme?: ThemePreference
    notificationsEnabled?: boolean
    closeToTray?: boolean
    autoCheckUpdates?: boolean
    updateSource?: UpdateSourcePreference
    fcvmAutoTriggerOnMcp?: boolean
  }) => {
    setPreferenceBusy(true)
    try {
      await window.flowtask.settings.updatePreferences(patch)
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.settingsWrite)
      toast.success('偏好已更新')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setPreferenceBusy(false)
    }
  }

  const runUpdateCheck = async () => {
    setCheckingUpdate(true)
    try {
      const next = await checkUpdate()
      if (next.phase === 'available') {
        toast.success(`发现新版本 v${next.update?.version ?? ''}`)
      } else if (next.phase === 'up-to-date') {
        toast.success('当前已是最新版本')
      } else if (next.phase === 'error') {
        toast.error(next.error?.message ?? '检查更新失败')
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setCheckingUpdate(false)
    }
  }

  const backupNow = async () => {
    setBackingUp(true)
    try {
      const result = await window.flowtask.settings.backupNow({})
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.settingsOnly)
      toast.success(`备份完成：${result.path}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBackingUp(false)
    }
  }

  const updatePhase = updaterState?.phase ?? 'idle'
  const updateVersion = updaterState?.update?.version ?? null
  const updateBusy =
    checkingUpdate ||
    updatePhase === 'checking' ||
    updatePhase === 'downloading' ||
    updatePhase === 'installing'
  const hasPendingUpdate = Boolean(
    updaterState?.update &&
      (updatePhase === 'available' ||
        updatePhase === 'downloading' ||
        updatePhase === 'downloaded' ||
        updatePhase === 'installing' ||
        updatePhase === 'error')
  )

  return (
    <>
      <div className="ft-content h-full ft-settings-page">
        <header className="ft-settings-head">
          <div className="ft-settings-heading">
            <span className="ft-settings-eyebrow">偏好与运行</span>
            <h2>设置</h2>
            <p>调整界面与性能、连接与自动化，以及本机数据和更新。所有配置只保存在本机。</p>
          </div>
          <div className="ft-settings-privacy" role="note" data-testid="settings-privacy">
            <span className="ft-settings-privacy-icon" aria-hidden="true">
              <Lock className="ts-icon" />
            </span>
            <span>
              <strong>仅保存在本机</strong>
              <span>API 只监听 127.0.0.1；移动端访问默认关闭，仅在你主动开启后监听选定私有 IPv4 网卡。令牌写入 config.json，不写入数据库或日志。</span>
            </span>
          </div>
        </header>

        <div className="ft-set-layout">
          <nav className="ft-card ft-setnav" aria-label="设置分区" role="tablist" aria-orientation="vertical">
            {SECTION_GROUPS.map((group) => {
              return (
                <div className="ft-setnav-group" key={group.label} role="presentation">
                  <div className="ft-setnav-label" aria-hidden="true">
                    {group.label}
                  </div>
                  {group.ids.map((id) => {
                    const item = SECTION_NAV.find((entry) => entry.id === id)
                    if (!item) return null
                    const Icon = item.icon
                    const active = activeSection === item.id
                    return (
                      <button
                        key={item.id}
                        id={`settings-tab-${item.id}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls={`settings-panel-${item.id}`}
                        tabIndex={active ? 0 : -1}
                        className={cn('ft-setnav-item', active && 'ft-setnav--active')}
                        onClick={() => selectSection(item.id)}
                        onKeyDown={(event) => onSectionKeyDown(event, item.id)}
                        data-testid={`settings-tab-${item.id}`}
                      >
                        <Icon className="ts-icon" />
                        <span>{item.label}</span>
                      </button>
                    )
                  })}
                </div>
              )
            })}
            <div className="ft-setnav-foot">
              <span className="ft-dot ft-dot--green" aria-hidden="true" />
              设置自动保存
            </div>
          </nav>

          <div className="ft-setbody">
            <div
              id={`settings-panel-${activeSection}`}
              className="ft-settings-panel"
              role="tabpanel"
              aria-labelledby={`settings-tab-${activeSection}`}
              tabIndex={0}
            >
            {activeSection === 'appearance' ? (
              <AppearanceSettings
                onOpenMemory={() => selectSection('memory')}
                rotationDrafts={rotationDrafts}
              />
            ) : null}
            {activeSection === 'memory' ? <MemorySettings /> : null}

            {activeSection === 'service' ? (
            <section className="ft-card ft-settings-section" id="service">
              <SettingsPanelHeader
                icon={Server}
                title="本地 API 服务"
                description="只对这台电脑提供 REST 与 MCP 入口，读写都经过同一个本地后台。"
                badge={
                  <CanvasBadge tone={data.serverRunning ? 'success' : 'danger'}>
                    {data.serverRunning ? '运行中' : '未运行'}
                  </CanvasBadge>
                }
              />
              <div className="ft-cardbody">
                <div className="ft-kvrows">
                  <div className="ft-kvrow">
                    <span>监听地址</span>
                    <strong>
                      <span
                        className={cn(
                          'ft-dot',
                          data.serverRunning ? 'ft-dot--green' : 'ft-dot--red'
                        )}
                        style={{ marginRight: 'var(--ts-space-2)' }}
                      />
                      仅 127.0.0.1
                    </strong>
                  </div>
                  <div className="ft-kvrow">
                    <span>配置端口</span>
                    <strong className="ft-mono">{data.configuredPort}</strong>
                  </div>
                  <div className="ft-kvrow">
                    <span>实际端口</span>
                    <strong className="ft-mono">{data.actualPort ?? '—'}</strong>
                  </div>
                  <div className="ft-kvrow">
                    <span>API 基地址</span>
                    <strong className="ft-mono ft-small">
                      http://127.0.0.1:{data.actualPort ?? data.configuredPort}
                    </strong>
                  </div>
                </div>
                <div className="ft-portrow">
                  <label className="ft-field" htmlFor="service-port">
                    <span className="ft-label">修改服务端口</span>
                    <input
                      className="ts-input"
                      id="service-port"
                      type="text"
                      inputMode="numeric"
                      value={portValue}
                      onChange={(event) => setPortInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          void savePort()
                        }
                      }}
                    />
                  </label>
                  <button
                    className="ts-btn ts-btn--primary"
                    type="button"
                    onClick={() => void savePort()}
                    disabled={savingPort}
                  >
                    {savingPort ? '应用中…' : '保存并重启'}
                  </button>
                </div>
                <p className="ft-hint">
                  保存时只使用这里填写的端口；如果端口被占用，会保留当前服务并提示原因，不会自动改用其他端口。使用 HTTP MCP 的客户端需要在端口切换后更新连接地址并重连。
                </p>
              </div>
            </section>
            ) : null}

              {activeSection === 'token' ? (
              <section className="ft-card ft-settings-section" id="token">
                <SettingsPanelHeader
                  icon={KeyRound}
                  title="API 访问令牌"
                  description="供外部 IDE 与自动化客户端调用本地 API / MCP 时携带；可直接复制或轮换。"
                  badge={<CanvasBadge>仅本机</CanvasBadge>}
                />
                <div className="ft-cardbody">
                  <p className="ft-hint">
                    除 <code className="ft-mono">GET /health</code> 外，所有{' '}
                    <code className="ft-mono">/api/*</code> 与 <code className="ft-mono">/mcp</code>{' '}
                    请求都需要携带此令牌。令牌保存在本机 config.json，不会写入数据库或日志。
                  </p>
                  <div className="ft-tokenbox">
                    <code
                      style={{
                        whiteSpace: revealToken ? 'normal' : undefined,
                        overflowWrap: revealToken ? 'anywhere' : undefined
                      }}
                    >
                      {revealToken ? data.apiToken : '•'.repeat(Math.min(data.apiToken.length, 48))}
                    </code>
                    <button
                      className="ts-icon-btn"
                      type="button"
                      onClick={() => setRevealToken((value) => !value)}
                      aria-label={revealToken ? '隐藏令牌' : '显示令牌'}
                    >
                      {revealToken ? (
                        <EyeOff className="ts-icon" />
                      ) : (
                        <Eye className="ts-icon" />
                      )}
                    </button>
                  </div>
                  <div className="ft-btnrow">
                    <button
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      type="button"
                      onClick={() => void copy(data.apiToken, '令牌')}
                    >
                      <Copy className="ts-icon" />
                      复制令牌
                    </button>
                    <button
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      type="button"
                      onClick={() =>
                        void copy(`Bearer ${data.apiToken}`, 'Authorization 请求头')
                      }
                    >
                      <Copy className="ts-icon" />
                      复制 Bearer 头
                    </button>
                    <button
                      className="ts-btn ts-btn--danger ts-btn--sm"
                      type="button"
                      onClick={() => setRotateConfirmOpen(true)}
                    >
                      <RefreshCw className="ts-icon" />
                      轮换令牌
                    </button>
                  </div>
                  <p className="ft-hint">
                    轮换后旧令牌立即失效，需要更新所有外部 IDE 的 HTTP / MCP
                    配置；可到 MCP 配置页一键更新已接入的 Agent。stdio
                    桥每次调用都会读取最新配置，无需更新令牌。
                  </p>
                </div>
              </section>
              ) : null}

              {activeSection === 'preferences' ? (
              <section className="ft-card ft-settings-section" id="preferences">
                <SettingsPanelHeader
                  icon={BellRing}
                  title="通知与托盘"
                  description="到期提醒与托盘行为只影响本机，主进程每 30 秒检查一次。"
                  badge={<CanvasBadge>本机偏好</CanvasBadge>}
                />
                <div className="ft-cardbody">
                  <div className="ft-switchrows">
                    <div className="ft-switchrow">
                      <div className="ft-switchtext">
                        <strong>到期系统通知</strong>
                        <span>主进程每 30 秒检查，每个任务与截止时间只提醒一次。</span>
                      </div>
                      <input
                        className="ft-toggle"
                        type="checkbox"
                        role="switch"
                        aria-label="到期系统通知"
                        checked={data.preferences.notificationsEnabled}
                        disabled={preferenceBusy}
                        onChange={(event) =>
                          void updatePreferences({
                            notificationsEnabled: event.target.checked
                          })
                        }
                      />
                    </div>
                    <div className="ft-switchrow">
                      <div className="ft-switchtext">
                        <strong>关闭窗口时隐藏到托盘</strong>
                        <span>托盘可显示窗口、查看到期数量与退出。</span>
                      </div>
                      <input
                        className="ft-toggle"
                        type="checkbox"
                        role="switch"
                        aria-label="关闭窗口时隐藏到托盘"
                        checked={data.preferences.closeToTray}
                        disabled={preferenceBusy}
                        onChange={(event) =>
                          void updatePreferences({ closeToTray: event.target.checked })
                        }
                      />
                    </div>
                    <AutoStartSetting />
                  </div>
                </div>
              </section>
              ) : null}

            {activeSection === 'fcvm' ? (
            <section className="ft-card ft-settings-section" id="fcvm">
              <SettingsPanelHeader
                icon={Activity}
                title="FCVM 自动触发"
                description="决定外部 AI 通过 MCP 写任务时是否自动创建并启动认知会话。"
                badge={<CanvasBadge>全局开关</CanvasBadge>}
              />
              <div className="ft-cardbody">
                <div className="ft-switchrows">
                  <div className="ft-switchrow">
                    <div className="ft-switchtext">
                      <strong>AI 通过 MCP 操作任务时自动触发 FCVM</strong>
                      <span>
                        AI 通过 MCP
                        成功写入任务相关数据时，自动为对应任务树创建并启动认知会话，无需手动添加；关闭后不影响手动创建与启动
                        FCVM。
                      </span>
                    </div>
                    <input
                      className="ft-toggle"
                      type="checkbox"
                      role="switch"
                      aria-label="AI 通过 MCP 操作任务时自动触发 FCVM"
                      data-testid="fcvm-auto-trigger"
                      data-state={
                        data.preferences.fcvmAutoTriggerOnMcp ? 'checked' : 'unchecked'
                      }
                      checked={data.preferences.fcvmAutoTriggerOnMcp}
                      disabled={preferenceBusy}
                      onChange={(event) =>
                        void updatePreferences({
                          fcvmAutoTriggerOnMcp: event.target.checked
                        })
                      }
                    />
                  </div>
                </div>
                <p className="ft-hint">
                  开关即时生效并持久化到本机偏好。用户暂停或终止的会话不会被自动恢复；已有手动会话不会被抢占。
                </p>
              </div>
            </section>
            ) : null}

            {activeSection === 'mobile' ? <MobileAccessSettings /> : null}

            {activeSection === 'data' ? (
            <section className="ft-card ft-settings-section" id="data">
              <SettingsPanelHeader
                icon={Database}
                title="数据目录与备份"
                description="数据目录、数据库位置与历史备份都留在这台电脑。"
                badge={<CanvasBadge>保存在本机</CanvasBadge>}
              />
              <div className="ft-cardbody ft-datagrid">
                <div className="ft-field">
                  <span className="ft-label">数据目录</span>
                  <code className="ft-path">{data.dataDir}</code>
                  <p className="ft-hint">
                    实际路径由本机设置页读取。新版只使用 flowtask-v2.db、config.json、server.json、artifacts/
                    与 backups/。
                  </p>
                  <div className="ft-backupline">
                    <span>数据库文件</span>
                    <span
                      className="ft-mono ft-tiny"
                      style={{ minWidth: 0, overflowWrap: 'anywhere', textAlign: 'right' }}
                    >
                      {data.dbPath}
                    </span>
                  </div>
                  <div className="ft-backupline">
                    <span>旧版数据</span>
                    <span className="ft-small ft-muted">不读取、不写入、不迁移</span>
                  </div>
                </div>
                <div className="ft-backupside">
                  <div className="ft-btnrow">
                    <button
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      type="button"
                      onClick={() => void backupNow()}
                      disabled={backingUp}
                    >
                      <HardDriveDownload className="ts-icon" />
                      {backingUp ? '备份中…' : '立即备份'}
                    </button>
                  </div>
                  <p className="ft-hint">
                    启动迁移前与手动备份都会写入 backups/，最多保留 10 份。
                  </p>
                  {data.backups.length === 0 ? (
                    <p className="ft-hint">还没有备份。</p>
                  ) : (
                    <div style={{ maxHeight: '11rem', overflowY: 'auto' }}>
                      {data.backups.map((backup) => (
                        <div className="ft-backupline" key={backup.name}>
                          <span
                            className="ft-mono ft-tiny"
                            title={backup.name}
                            style={{
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {backup.name}
                          </span>
                          <time style={{ flex: 'none' }}>
                            {formatDateTime(backup.createdAt)}
                          </time>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
            ) : null}

            {activeSection === 'update' ? (
            <section className="ft-card ft-settings-section" id="update">
              <SettingsPanelHeader
                icon={RefreshCw}
                title="自动更新"
                description="从 GitHub 或 GitCode 获取稳定版更新，并在下载后校验 SHA-256。"
                badge={<CanvasBadge>GitHub / GitCode</CanvasBadge>}
              />
              <div className="ft-cardbody">
                <p className="ft-hint">
                  安装包与更新日志来自对应版本的 GitHub / GitCode
                  Release；下载后校验 SHA-256，再由你确认启动安装向导。
                </p>
                <div className="ft-btnrow">
                  <button
                    className="ts-btn ts-btn--secondary ts-btn--sm"
                    type="button"
                    onClick={() => void runUpdateCheck()}
                    disabled={updateBusy}
                    data-testid="update-check-button"
                  >
                    <RefreshCw className="ts-icon" />
                    {checkingUpdate || updatePhase === 'checking' ? '检查中…' : '检查更新'}
                  </button>
                  {hasPendingUpdate && (
                    <button
                      className="ts-btn ts-btn--primary ts-btn--sm"
                      type="button"
                      onClick={reopenUpdate}
                      data-testid="updater-open-dialog"
                    >
                      <Download className="ts-icon" />
                      查看更新
                    </button>
                  )}
                </div>

                <div className="ft-switchrows">
                  <div className="ft-switchrow">
                    <div className="ft-switchtext">
                      <strong>更新源</strong>
                      <span>自动模式并发探测两源，按延迟优选并支持失败回退</span>
                    </div>
                    <div style={{ flex: '0 1 220px', minWidth: 140 }}>
                      <Select
                        value={data.preferences.updateSource}
                        onValueChange={(value) =>
                          void updatePreferences({
                            updateSource: value as UpdateSourcePreference
                          })
                        }
                        disabled={preferenceBusy}
                      >
                        <SelectTrigger
                          className="ts-select"
                          data-testid="update-source-select"
                          aria-label="更新源"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">自动检测（推荐）</SelectItem>
                          <SelectItem value="github">GitHub（境外源）</SelectItem>
                          <SelectItem value="gitcode">GitCode（国内源）</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="ft-switchrow">
                    <div className="ft-switchtext">
                      <strong>自动检查更新</strong>
                      <span>启动后自动检查，之后每 24 小时一次；发现新版本先弹窗确认</span>
                    </div>
                    <input
                      className="ft-toggle"
                      type="checkbox"
                      role="switch"
                      aria-label="自动检查更新"
                      data-testid="update-auto-check"
                      data-state={
                        data.preferences.autoCheckUpdates ? 'checked' : 'unchecked'
                      }
                      checked={data.preferences.autoCheckUpdates}
                      disabled={preferenceBusy}
                      onChange={(event) =>
                        void updatePreferences({ autoCheckUpdates: event.target.checked })
                      }
                    />
                  </div>
                </div>

                <div
                  data-testid="updater-status"
                  style={{
                    display: 'grid',
                    gap: 'var(--ts-space-2)',
                    padding: 'var(--ts-space-3) var(--ts-space-4)',
                    border: 'var(--ts-border-hairline) solid var(--ts-color-border-subtle)',
                    borderRadius: 'var(--ts-radius-md)',
                    background: 'var(--ts-color-bg-canvas)',
                    fontSize: 'var(--ts-fs-xs)'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 'var(--ts-space-2)'
                    }}
                  >
                    <span className="ft-muted">检查状态</span>
                    <CanvasBadge tone={updaterBadgeTone(updatePhase)}>
                      {updaterPhaseLabel(updatePhase, updateVersion)}
                    </CanvasBadge>
                    {updaterState?.checkedAt && (
                      <span className="ft-muted">
                        最近检查 {formatDateTime(updaterState.checkedAt)}
                      </span>
                    )}
                  </div>
                  {updaterState && updaterState.probes.length > 0 && (
                    <div
                      data-testid="updater-probes"
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 'var(--ts-space-2)'
                      }}
                    >
                      <span className="ft-muted">本机网络环境</span>
                      {updaterState.probes.map((probe) => (
                        <CanvasBadge
                          key={probe.source}
                          tone={probe.available ? 'success' : 'danger'}
                        >
                          {UPDATE_SOURCE_LABELS[probe.source]}：
                          {probe.available
                            ? `可用 ${probe.latencyMs ?? 0} ms`
                            : '不可用'}
                        </CanvasBadge>
                      ))}
                    </div>
                  )}
                  {updaterState?.error && updaterState.phase === 'error' && (
                    <div
                      data-testid="updater-error"
                      style={{ color: 'var(--ts-color-status-danger)' }}
                    >
                      {updaterState.error.message}
                    </div>
                  )}
                  {!updaterState && <div className="ft-muted">正在读取更新状态…</div>}
                </div>
              </div>
            </section>
            ) : null}

            {activeSection === 'about' ? (
            <section className="ft-card ft-settings-section" id="about">
              <SettingsPanelHeader
                icon={Info}
                title="关于"
                description="本地优先的 Vibe Coding 任务调度中心，数据与执行都留在本机。"
              />
              <div className="ft-cardbody ft-about">
                <div className="ft-aboutline">
                  <strong>简程 FlowTask</strong>
                  <CanvasBadge tone="info">v{data.version}</CanvasBadge>
                  <CanvasBadge>本地优先</CanvasBadge>
                </div>
                <p>
                  本地优先的 Vibe Coding 任务调度中心。用一个桌面应用管理“想法 → 需求 → 任务树 →
                  外部 AI 执行 → 双层验收 → 问题闭环”，所有数据保存在本机，不内置任何模型。旧版数据库与配置不会被读取或写入。
                </p>
                <div className="ft-chips">
                  <CanvasBadge>Electron</CanvasBadge>
                  <CanvasBadge>TypeScript</CanvasBadge>
                  <CanvasBadge>React</CanvasBadge>
                  <CanvasBadge>SQLite</CanvasBadge>
                  <CanvasBadge>Fastify</CanvasBadge>
                  <CanvasBadge>MCP SDK</CanvasBadge>
                </div>
              </div>
            </section>
            ) : null}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={rotateConfirmOpen}
        onOpenChange={setRotateConfirmOpen}
        title="轮换 API 令牌"
        description="轮换后旧令牌立即失效，所有使用旧令牌的 REST 和 MCP HTTP 客户端都会收到 401。stdio 桥会自动读取新配置。确认继续？"
        confirmLabel={rotating ? '轮换中…' : '确认轮换'}
        destructive
        disabled={rotating}
        onConfirm={() => void rotateToken()}
      />
    </>
  )
}
