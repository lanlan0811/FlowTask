import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  Copy,
  Inbox,
  LockKeyhole,
  Network,
  QrCode,
  Radio,
  RefreshCw,
  ScanLine,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TabletSmartphone,
  Trash2,
  UserCheck,
  Wifi,
  WifiOff,
  X,
  type LucideIcon
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  MobileAccessSnapshot,
  MobileCapabilityView,
  MobileDeviceView
} from '@flowtask/contracts'
import { CanvasBadge, type CanvasTone } from '@/components/common/CanvasBadges'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { copyText, errorMessage, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { SettingsPanelHeader } from './SettingsPanelHeader'

const CATEGORY_LABEL: Record<MobileCapabilityView['category'], string> = {
  inherent: '设备固有',
  read: '普通只读',
  write: '写入',
  sensitive_read: '敏感只读'
}

const DEVICE_STATUS_LABEL: Record<MobileDeviceView['status'], string> = {
  active: '已授权',
  expired: '已过期',
  revoked: '已撤销'
}

const DEVICE_STATUS_TONE: Record<MobileDeviceView['status'], CanvasTone> = {
  active: 'success',
  expired: 'warning',
  revoked: 'danger'
}

interface SnapshotMutation {
  (kind: string, action: () => Promise<MobileAccessSnapshot>, successMessage: string): Promise<boolean>
}

function interfaceKey(name: string, address: string): string {
  return `${name}|${address}`
}

function capabilityLabel(capabilities: MobileCapabilityView[], id: string): string {
  return capabilities.find((item) => item.id === id)?.label ?? id
}

function MobileBlockHeader({
  icon: Icon,
  title,
  description,
  aside
}: {
  icon: LucideIcon
  title: string
  description: string
  aside?: ReactNode
}) {
  return (
    <div className="ft-mobile-block-head">
      <div className="ft-mobile-block-title">
        <span className="ft-mobile-block-icon" aria-hidden="true">
          <Icon className="ts-icon" />
        </span>
        <div>
          <h4>{title}</h4>
          <p className="ft-hint">{description}</p>
        </div>
      </div>
      {aside ? <div className="ft-mobile-block-aside">{aside}</div> : null}
    </div>
  )
}

function CapabilityPicker({
  capabilities,
  selected,
  onChange,
  disabled,
  idPrefix,
  legend
}: {
  capabilities: MobileCapabilityView[]
  selected: string[]
  onChange: (next: string[]) => void
  disabled: boolean
  idPrefix: string
  legend: string
}) {
  const grantable = capabilities.filter((item) => item.grantable)
  const inherent = capabilities.filter((item) => !item.grantable)
  const toggle = (id: string, checked: boolean) => {
    onChange(checked ? [...selected.filter((item) => item !== id), id] : selected.filter((item) => item !== id))
  }
  return (
    <fieldset className="ft-mobile-perms" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="ft-mobile-permintro">
        <p className="ft-hint">
          固有能力自动授予且不可移除：{inherent.map((item) => item.label).join('、')}。业务能力默认全部关闭，只有勾选的才会授予。
        </p>
        <span className="ft-mobile-permselected" aria-live="polite">
          已选 {selected.length} 项
        </span>
      </div>
      {(['read', 'write', 'sensitive_read'] as const).map((category) => {
        const items = grantable.filter((item) => item.category === category)
        if (items.length === 0) return null
        return (
          <div className="ft-mobile-permgroup" key={category}>
            <div className="ft-mobile-permcat">
              <span>{CATEGORY_LABEL[category]}</span>
              <span className="ft-mobile-permcount">{items.length}</span>
            </div>
            <div className="ft-mobile-permlist">
              {items.map((item) => (
                <label className="ft-mobile-perm" key={item.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={(event) => toggle(item.id, event.target.checked)}
                    disabled={disabled}
                    data-testid={`${idPrefix}-${item.id}`}
                  />
                  <span className="ft-mobile-permcopy">
                    <span className="ft-mobile-permlabel">{item.label}</span>
                    <code className="ft-mobile-permid">{item.id}</code>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )
      })}
    </fieldset>
  )
}

function DevicePermissionsEditor({
  device,
  capabilities,
  disabled,
  saving,
  onSave
}: {
  device: MobileDeviceView
  capabilities: MobileCapabilityView[]
  disabled: boolean
  saving: boolean
  onSave: (permissions: string[]) => void
}) {
  const grantableIds = capabilities.filter((item) => item.grantable).map((item) => item.id)
  const initial = device.permissions.filter((permission) => grantableIds.includes(permission))
  const [selected, setSelected] = useState<string[]>(initial)
  return (
    <div className="ft-mobile-device-editbody">
      <CapabilityPicker
        capabilities={capabilities}
        selected={selected}
        onChange={setSelected}
        disabled={disabled || saving}
        idPrefix={`mobile-device-perm-${device.id}`}
        legend="调整该设备可用的业务能力"
      />
      <div className="ft-btnrow ft-mobile-editactions">
        <button
          type="button"
          className="ts-btn ts-btn--primary ts-btn--sm"
          disabled={disabled || saving}
          onClick={() => onSave(selected)}
          data-testid={`mobile-device-permissions-save-${device.id}`}
        >
          <Check className="ts-icon" aria-hidden="true" />
          {saving ? '保存中…' : '保存权限'}
        </button>
        <span className="ft-hint">保存后立即生效；现有实时连接会断开并要求手机重新认证刷新。</span>
      </div>
    </div>
  )
}

/**
 * 桌面设置中的移动端访问控制面（M1-05）。
 * 默认关闭；显式选择私有 IPv4 网卡并开启后才显示二维码。界面轮询主进程快照，
 * 仅展示安全字段，不会拿到设备 Token、Token 哈希、轮询秘密或挑战秘密明文。
 */
export function MobileAccessSettings() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['mobile', 'access'],
    queryFn: () => window.flowtask.mobile.getStatus({}),
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
    staleTime: 0
  })
  const snapshot = query.data
  const running = snapshot?.gateway.running === true
  const [selectedInterface, setSelectedInterface] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [pendingDrafts, setPendingDrafts] = useState<Record<string, string[]>>({})
  const [revokeTarget, setRevokeTarget] = useState<MobileDeviceView | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MobileDeviceView | null>(null)
  const [rotateOpen, setRotateOpen] = useState(false)

  const currentInterfaceKey =
    snapshot?.gateway.interfaceName && snapshot.gateway.address
      ? interfaceKey(snapshot.gateway.interfaceName, snapshot.gateway.address)
      : ''

  useEffect(() => {
    if (!snapshot || running) return
    const interfaces = snapshot.interfaces
    if (interfaces.length === 0) {
      if (selectedInterface !== '') setSelectedInterface('')
      return
    }
    if (!interfaces.some((item) => interfaceKey(item.name, item.address) === selectedInterface)) {
      setSelectedInterface(interfaceKey(interfaces[0]!.name, interfaces[0]!.address))
    }
  }, [snapshot, running, selectedInterface])

  const qrSrc = useMemo(() => {
    const svg = snapshot?.challenge?.qrSvg
    return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : ''
  }, [snapshot?.challenge?.qrSvg])

  const updateSnapshot = (next: MobileAccessSnapshot) => {
    queryClient.setQueryData(['mobile', 'access'], next)
  }

  const mutate: SnapshotMutation = async (kind, action, successMessage) => {
    if (busy) return false
    setBusy(kind)
    try {
      const next = await action()
      updateSnapshot(next)
      toast.success(successMessage)
      return true
    } catch (error) {
      toast.error(errorMessage(error))
      await query.refetch()
      return false
    } finally {
      setBusy(null)
    }
  }

  const selected = snapshot?.interfaces.find(
    (item) => interfaceKey(item.name, item.address) === selectedInterface
  )
  const challenge = running ? snapshot?.challenge ?? null : null
  const remainingMs = challenge ? Date.parse(challenge.expiresAt) - Date.parse(snapshot!.generatedAt) : 0
  const expired = !challenge || remainingMs <= 0
  const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const countdown = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`
  const selectValue = running
    ? currentInterfaceKey || selectedInterface
    : selectedInterface

  const toggleAccess = (enabled: boolean) => {
    if (busy) return
    if (enabled) {
      if (!selected) {
        toast.error('未发现可用的私有 IPv4 局域网网卡，请检查网络连接后刷新')
        return
      }
      void mutate(
        'enable',
        () => window.flowtask.mobile.enable({ interfaceName: selected.name, address: selected.address }),
        '移动端访问已开启'
      )
      return
    }
    void mutate('disable', () => window.flowtask.mobile.disable({}), '移动端访问已关闭，监听已停止并断开连接')
  }

  const setPendingDraft = (requestId: string, permissions: string[]) => {
    setPendingDrafts((previous) => ({ ...previous, [requestId]: permissions }))
  }

  const clearPendingDraft = (requestId: string) => {
    setPendingDrafts((previous) => {
      const next = { ...previous }
      delete next[requestId]
      return next
    })
  }

  const headerBadge = !snapshot ? null : snapshot.gatewayError ? (
    <CanvasBadge tone="danger">需要处理</CanvasBadge>
  ) : running ? (
    <CanvasBadge tone="success">运行中</CanvasBadge>
  ) : (
    <CanvasBadge>默认关闭</CanvasBadge>
  )

  const addressSummary =
    running && snapshot?.gateway.address && snapshot.gateway.port !== null
      ? `${snapshot.gateway.address}:${snapshot.gateway.port}`
      : '—'

  return (
    <section className="ft-card ft-settings-section ft-mobile-settings" id="mobile-access">
      <SettingsPanelHeader
        icon={Smartphone}
        title="移动端访问"
        description="让同一局域网内的 Android 手机通过 HTTPS 访问 FlowTask；默认关闭，仅在你主动开启并选定私有 IPv4 网卡后才会监听。"
        badge={headerBadge}
      />
      <div className="ft-cardbody ft-mobile-body">
        {query.isLoading ? (
          <div className="ft-mobile-loading" role="status">
            <span className="ft-mobile-loading-spinner" aria-hidden="true" />
            <span>正在读取移动端访问状态…</span>
          </div>
        ) : null}
        {query.isError ? (
          <div className="ft-mobile-error" role="alert" data-testid="mobile-status-error">
            <span className="ft-mobile-error-copy">
              <CircleAlert className="ts-icon" aria-hidden="true" />
              <span>读取移动端访问状态失败：{errorMessage(query.error)}</span>
            </span>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => void query.refetch()}
            >
              重试
            </button>
          </div>
        ) : null}
        {snapshot ? (
          <>
            {snapshot.gatewayError ? (
              <div className="ft-mobile-error" role="alert" data-testid="mobile-gateway-error">
                <span className="ft-mobile-error-copy">
                  <CircleAlert className="ts-icon" aria-hidden="true" />
                  <span>{snapshot.gatewayError.message}</span>
                </span>
              </div>
            ) : null}

            <div
              className="ft-mobile-hero ft-mobile-connection"
              data-state={running ? 'running' : 'stopped'}
            >
              <div className="ft-mobile-hero-top">
                <div className="ft-mobile-hero-copy">
                  <span className="ft-mobile-hero-icon" aria-hidden="true">
                    {running ? <Wifi className="ts-icon" /> : <WifiOff className="ts-icon" />}
                  </span>
                  <div>
                    <span className="ft-mobile-overline">局域网直连</span>
                    <h4>{running ? '移动端访问正在运行' : '移动端访问已关闭'}</h4>
                    <p className="ft-hint" id="mobile-access-hint" data-testid="mobile-access-hint">
                      {running
                        ? `正在仅监听 ${snapshot.gateway.address}:${snapshot.gateway.port}；关闭开关会立即停止监听并关闭全部实时连接。`
                        : snapshot.interfaces.length === 0
                          ? '未发现可用的私有 IPv4 局域网网卡。请连接局域网后刷新本页。'
                          : '默认关闭；开启后手机需扫描下方二维码并经你在桌面批准后才能配对。'}
                    </p>
                  </div>
                </div>
                <label className="ft-mobile-power">
                  <span className="ft-mobile-power-copy">
                    <strong>{running ? '已开启' : '已关闭'}</strong>
                    <span>访问开关</span>
                  </span>
                  <span className="ft-mobile-switch">
                    <input
                      className="ft-toggle"
                      type="checkbox"
                      role="switch"
                      aria-label="启用移动端访问"
                      aria-describedby="mobile-access-hint"
                      data-testid="mobile-access-switch"
                      checked={running}
                      disabled={Boolean(busy) || query.isLoading || (!running && snapshot.interfaces.length === 0)}
                      onChange={(event) => toggleAccess(event.target.checked)}
                    />
                  </span>
                </label>
              </div>

              <dl
                className="ft-mobile-metrics"
                data-testid="mobile-status-summary"
                role="group"
                aria-label="移动端访问状态概览"
              >
                <div className="ft-mobile-metric">
                  <dt>网关状态</dt>
                  <dd>
                    <span
                      className={cn('ft-dot', running ? 'ft-dot--green' : 'ft-dot--red')}
                      aria-hidden="true"
                    />
                    {running ? '运行中' : '未开启'}
                  </dd>
                </div>
                <div className="ft-mobile-metric">
                  <dt>当前地址</dt>
                  <dd className="ft-mono">{addressSummary}</dd>
                </div>
                <div className="ft-mobile-metric">
                  <dt>已配对设备</dt>
                  <dd>{snapshot.devices.length} 台</dd>
                </div>
                <div className="ft-mobile-metric">
                  <dt>待审批</dt>
                  <dd>{snapshot.pendingRequests.length} 个</dd>
                </div>
              </dl>

              <div className="ft-mobile-network">
                <div className="ft-mobile-network-head">
                  <span className="ft-mobile-network-icon" aria-hidden="true">
                    <Network className="ts-icon" />
                  </span>
                  <div>
                    <strong>网络接口</strong>
                    <span>仅显示可用的私有 IPv4 局域网网卡</span>
                  </div>
                </div>
                <div className="ft-mobile-interface-row">
                  <label className="ft-field ft-mobile-interface-field" htmlFor="mobile-interface-select">
                    <span className="ft-label">局域网网卡</span>
                    <select
                      id="mobile-interface-select"
                      className="ts-select"
                      value={selectValue}
                      disabled={running || Boolean(busy) || snapshot.interfaces.length === 0}
                      onChange={(event) => setSelectedInterface(event.target.value)}
                      data-testid="mobile-interface-select"
                    >
                      {snapshot.interfaces.length === 0 ? (
                        <option value="">未发现私有 IPv4 网卡</option>
                      ) : null}
                      {running &&
                      currentInterfaceKey &&
                      !snapshot.interfaces.some(
                        (item) => interfaceKey(item.name, item.address) === currentInterfaceKey
                      ) ? (
                        <option value={currentInterfaceKey}>
                          {snapshot.gateway.interfaceName} · {snapshot.gateway.address}
                        </option>
                      ) : null}
                      {snapshot.interfaces.map((item) => (
                        <option key={interfaceKey(item.name, item.address)} value={interfaceKey(item.name, item.address)}>
                          {item.name} · {item.address}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!running ? (
                    <button
                      type="button"
                      className="ts-btn ts-btn--secondary ts-btn--sm ft-mobile-rescan"
                      onClick={() => void query.refetch()}
                      disabled={Boolean(busy) || query.isFetching}
                    >
                      <RefreshCw className="ts-icon" />
                      刷新网卡
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="ft-mobile-guardrails" aria-label="移动端访问安全约束">
                <span>
                  <ShieldCheck className="ts-icon" aria-hidden="true" />
                  仅监听所选私有 IPv4
                </span>
                <span>
                  <LockKeyhole className="ts-icon" aria-hidden="true" />
                  不监听 0.0.0.0、回环或公网地址
                </span>
                <span>
                  <Radio className="ts-icon" aria-hidden="true" />
                  不启用 UPnP 或端口转发
                </span>
              </div>
            </div>

            {running ? (
              <div className="ft-mobile-block ft-mobile-pairing" data-testid="mobile-pairing-block">
                <MobileBlockHeader
                  icon={QrCode}
                  title="扫描二维码配对"
                  description="在手机 FlowTask 中扫描此二维码并将请求提交到桌面审批；二维码只包含地址、端口、服务器 ID、一次性挑战与 CA 指纹，不含设备 Token。"
                  aside={
                    <button
                      type="button"
                      className="ts-btn ts-btn--secondary ts-btn--sm"
                      onClick={() =>
                        void mutate(
                          'refresh-challenge',
                          () => window.flowtask.mobile.refreshChallenge({}),
                          '已生成新的配对二维码'
                        )
                      }
                      disabled={Boolean(busy)}
                      data-testid="mobile-qr-refresh"
                    >
                      <RefreshCw className="ts-icon" />
                      刷新二维码
                    </button>
                  }
                />
                {challenge ? (
                  <div className="ft-mobile-qrlayout">
                    <div className="ft-mobile-qrpanel">
                      <div
                        className={cn(
                          'ft-mobile-qrbox',
                          expired && 'ft-mobile-qrbox--expired'
                        )}
                      >
                        {expired ? (
                          <div className="ft-mobile-qrexpired" data-testid="mobile-qr-expired">
                            <WifiOff className="ts-icon" aria-hidden="true" />
                            <strong>二维码已过期</strong>
                            <span>请点击“刷新二维码”生成新的一次性挑战。</span>
                          </div>
                        ) : (
                          <img
                            className="ft-mobile-qrimg"
                            src={qrSrc}
                            alt="移动端配对二维码"
                            data-testid="mobile-qr-image"
                          />
                        )}
                      </div>
                      <div
                        className={cn(
                          'ft-mobile-qrcaption',
                          expired && 'ft-mobile-qrcaption--expired'
                        )}
                      >
                        <ScanLine className="ts-icon" aria-hidden="true" />
                        <span>{expired ? '二维码已失效，请刷新' : '使用手机 FlowTask 扫码'}</span>
                      </div>
                    </div>
                    <div className="ft-mobile-qrinfo">
                      <div className="ft-mobile-qrsummary">
                        <div className="ft-mobile-qrfact">
                          <span>监听地址</span>
                          <strong className="ft-mono">
                            https://{challenge.host}:{challenge.port}
                          </strong>
                        </div>
                        <div className="ft-mobile-qrfact">
                          <span>有效期</span>
                          <strong className="ft-mobile-qrexpiry">
                            <CanvasBadge tone={expired ? 'warning' : 'success'}>
                              {expired ? '已过期' : `剩余 ${countdown}`}
                            </CanvasBadge>{' '}
                            <span className="ft-small ft-muted">至 {formatDateTime(challenge.expiresAt)}</span>
                          </strong>
                        </div>
                      </div>
                      <div className="ft-mobile-qrsecurity">
                        <div className="ft-mobile-qrsecurityrow">
                          <span>CA 指纹</span>
                          <strong className="ft-mobile-fingerprint">
                            <code className="ft-mono">{challenge.caFingerprint}</code>
                            <button
                              type="button"
                              className="ts-icon-btn"
                              aria-label="复制 CA 指纹"
                              onClick={() => {
                                void copyText(challenge.caFingerprint).then((ok) => {
                                  if (ok) toast.success('CA 指纹已复制')
                                  else toast.error('复制失败，请重试')
                                })
                              }}
                            >
                              <Copy className="ts-icon" />
                            </button>
                          </strong>
                        </div>
                        <div className="ft-mobile-qrsecurityrow">
                          <span>服务器 ID</span>
                          <strong className="ft-mono ft-small">{challenge.serverId}</strong>
                        </div>
                      </div>
                      <ol className="ft-mobile-steps">
                        <li>确保手机与这台电脑连接在同一局域网，且系统网络未被设为公用/隔离。</li>
                        <li>打开手机 FlowTask，选择扫码配对并核对主机地址与 CA 指纹。</li>
                        <li>手机提交请求后，在本页“等待审批”中选择权限并批准；手机领取 Token 后即可连接。</li>
                      </ol>
                    </div>
                  </div>
                ) : (
                  <div className="ft-mobile-empty">
                    <span className="ft-mobile-empty-icon" aria-hidden="true">
                      <QrCode className="ts-icon" />
                    </span>
                    <div>
                      <strong>尚未生成二维码</strong>
                      <p className="ft-hint">请点击“刷新二维码”生成一次性配对挑战。</p>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {running ? (
              <div
                className="ft-mobile-block ft-mobile-requests"
                data-pending={snapshot.pendingRequests.length > 0 ? 'true' : 'false'}
              >
                <MobileBlockHeader
                  icon={UserCheck}
                  title="等待审批的配对请求"
                  description="只有你在这里明确批准后，手机才能领取一次设备 Token；拒绝或过期不会签发凭证。"
                  aside={
                    <CanvasBadge tone={snapshot.pendingRequests.length > 0 ? 'warning' : 'neutral'}>
                      {snapshot.pendingRequests.length} 个待审批
                    </CanvasBadge>
                  }
                />
                {snapshot.pendingRequests.length === 0 ? (
                  <div className="ft-mobile-empty ft-mobile-empty--compact">
                    <span className="ft-mobile-empty-icon" aria-hidden="true">
                      <Inbox className="ts-icon" />
                    </span>
                    <div>
                      <strong>暂无待审批请求</strong>
                      <p className="ft-hint" data-testid="mobile-pending-empty">
                        目前没有等待审批的配对请求。
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="ft-mobile-requestlist">
                    {snapshot.pendingRequests.map((request) => {
                      const draft = pendingDrafts[request.requestId] ?? []
                      return (
                        <article
                          className="ft-mobile-request"
                          key={request.requestId}
                          data-testid="mobile-pending-request"
                        >
                          <div className="ft-mobile-device-head">
                            <div className="ft-mobile-device-identity">
                              <span className="ft-mobile-device-avatar" aria-hidden="true">
                                <Smartphone className="ts-icon" />
                              </span>
                              <div>
                                <strong>{request.device.name}</strong>
                                <div className="ft-mobile-meta">
                                  Android · 应用版本 {request.device.appVersion}
                                </div>
                              </div>
                            </div>
                            <CanvasBadge tone="warning">等待桌面批准</CanvasBadge>
                          </div>
                          <div className="ft-mobile-meta ft-mobile-request-time">
                            <Clock3 className="ts-icon" aria-hidden="true" />
                            <span>
                              请求时间 {formatDateTime(request.requestedAt)} · 有效至{' '}
                              {formatDateTime(request.expiresAt)}
                            </span>
                          </div>
                          <CapabilityPicker
                            capabilities={snapshot.capabilities}
                            selected={draft}
                            onChange={(next) => setPendingDraft(request.requestId, next)}
                            disabled={Boolean(busy)}
                            idPrefix={`mobile-approve-${request.requestId}`}
                            legend="选择授予该设备的能力"
                          />
                          <div className="ft-btnrow ft-mobile-request-actions">
                            <button
                              type="button"
                              className="ts-btn ts-btn--primary ts-btn--sm"
                              disabled={Boolean(busy)}
                              data-testid={`mobile-approve-${request.requestId}`}
                              onClick={() => {
                                void mutate(
                                  `approve-${request.requestId}`,
                                  () =>
                                    window.flowtask.mobile.approveRequest({
                                      requestId: request.requestId,
                                      permissions: draft
                                    }),
                                  '已批准配对请求，等待手机领取凭证'
                                ).then((ok) => {
                                  if (ok) clearPendingDraft(request.requestId)
                                })
                              }}
                            >
                              <Check className="ts-icon" aria-hidden="true" />
                              批准
                            </button>
                            <button
                              type="button"
                              className="ts-btn ts-btn--secondary ts-btn--sm"
                              disabled={Boolean(busy)}
                              data-testid={`mobile-reject-${request.requestId}`}
                              onClick={() => {
                                void mutate(
                                  `reject-${request.requestId}`,
                                  () => window.flowtask.mobile.rejectRequest({ requestId: request.requestId }),
                                  '已拒绝配对请求，不会签发 Token'
                                ).then((ok) => {
                                  if (ok) clearPendingDraft(request.requestId)
                                })
                              }}
                            >
                              <X className="ts-icon" aria-hidden="true" />
                              拒绝
                            </button>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : null}

            <div className="ft-mobile-block ft-mobile-devices">
              <MobileBlockHeader
                icon={TabletSmartphone}
                title="已配对设备"
                description="每台设备独立授权；撤销立即生效并关闭现有连接。已撤销或已过期的设备可删除本机记录，活动设备必须先撤销访问。"
                aside={<CanvasBadge>{snapshot.devices.length} 台设备</CanvasBadge>}
              />
              {snapshot.devices.length === 0 ? (
                <div className="ft-mobile-empty ft-mobile-empty--compact">
                  <span className="ft-mobile-empty-icon" aria-hidden="true">
                    <TabletSmartphone className="ts-icon" />
                  </span>
                  <div>
                    <strong>还没有已配对设备</strong>
                    <p className="ft-hint" data-testid="mobile-devices-empty">
                      还没有已配对设备。启用移动端访问并完成一次扫码审批后，设备会出现在这里。
                    </p>
                  </div>
                </div>
              ) : (
                <div className="ft-mobile-devicelist">
                  {snapshot.devices.map((device) => (
                    <article
                      className="ft-mobile-device"
                      key={device.id}
                      data-status={device.status}
                      data-testid={`mobile-device-${device.id}`}
                    >
                      <div className="ft-mobile-device-head">
                        <div className="ft-mobile-device-identity">
                          <span className="ft-mobile-device-avatar" aria-hidden="true">
                            <Smartphone className="ts-icon" />
                          </span>
                          <div>
                            <strong>{device.name}</strong>
                            <div className="ft-mobile-meta">
                              Android · 应用版本 {device.appVersion}
                            </div>
                          </div>
                        </div>
                        <CanvasBadge tone={DEVICE_STATUS_TONE[device.status]}>
                          {DEVICE_STATUS_LABEL[device.status]}
                        </CanvasBadge>
                      </div>
                      <dl className="ft-mobile-facts">
                        <div>
                          <dt>授权时间</dt>
                          <dd>{formatDateTime(device.createdAt)}</dd>
                        </div>
                        <div>
                          <dt>有效期至</dt>
                          <dd>{formatDateTime(device.expiresAt)}</dd>
                        </div>
                        {device.revokedAt ? (
                          <div>
                            <dt>撤销时间</dt>
                            <dd>{formatDateTime(device.revokedAt)}</dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>实时连接</dt>
                          <dd>{device.connections > 0 ? `${device.connections} 个通道` : '无实时连接'}</dd>
                        </div>
                      </dl>
                      <div className="ft-mobile-permsection">
                        <div className="ft-mobile-permsection-head">
                          <span>已授予权限</span>
                          <span className="ft-mobile-permcount">{device.permissions.length} 项</span>
                        </div>
                        <div className="ft-mobile-permchips" aria-label="已授予权限">
                          {device.permissions.map((permission) => {
                            const capability = snapshot.capabilities.find((item) => item.id === permission)
                            return (
                              <span
                                className={cn(
                                  'ft-mobile-chip',
                                  capability && !capability.grantable && 'ft-mobile-chip--inherent'
                                )}
                                key={permission}
                                title={permission}
                              >
                                {capabilityLabel(snapshot.capabilities, permission)}
                              </span>
                            )
                          })}
                        </div>
                      </div>
                      {device.status !== 'revoked' ? (
                        <div className="ft-mobile-device-footer">
                          <details className="ft-mobile-device-edit">
                            <summary
                              className="ts-btn ts-btn--secondary ts-btn--sm"
                              data-testid={`mobile-device-edit-${device.id}`}
                            >
                              <Settings2 className="ts-icon" aria-hidden="true" />
                              调整权限
                              <ChevronDown
                                className="ts-icon ft-mobile-summary-chevron"
                                aria-hidden="true"
                              />
                            </summary>
                            <DevicePermissionsEditor
                              key={`${device.id}:${device.permissions.join(',')}`}
                              device={device}
                              capabilities={snapshot.capabilities}
                              disabled={Boolean(busy)}
                              saving={busy === `permissions-${device.id}`}
                              onSave={(permissions) => {
                                void mutate(
                                  `permissions-${device.id}`,
                                  () =>
                                    window.flowtask.mobile.updatePermissions({
                                      deviceId: device.id,
                                      permissions
                                    }),
                                  '设备权限已更新，立即生效'
                                )
                              }}
                            />
                          </details>
                          <div className="ft-btnrow ft-mobile-deviceactions">
                            <button
                              type="button"
                              className="ts-btn ts-btn--secondary ts-btn--sm"
                              disabled={Boolean(busy) || device.status !== 'active' || device.connections === 0}
                              title={device.connections === 0 ? '当前没有可断开的实时连接' : undefined}
                              data-testid={`mobile-device-disconnect-${device.id}`}
                              onClick={() => {
                                void mutate(
                                  `disconnect-${device.id}`,
                                  () => window.flowtask.mobile.disconnectDevice({ deviceId: device.id }),
                                  '已断开该设备的实时连接'
                                )
                              }}
                            >
                              <Wifi className="ts-icon" />
                              断开连接
                            </button>
                            <button
                              type="button"
                              className="ts-btn ts-btn--danger ts-btn--sm"
                              disabled={Boolean(busy)}
                              data-testid={`mobile-device-revoke-${device.id}`}
                              onClick={() => setRevokeTarget(device)}
                            >
                              撤销访问
                            </button>
                            <button
                              type="button"
                              className="ts-btn ts-btn--danger ts-btn--sm"
                              disabled={Boolean(busy) || device.status === 'active'}
                              title={
                                device.status === 'active'
                                  ? '请先撤销访问，再删除设备记录'
                                  : undefined
                              }
                              data-testid={`mobile-device-delete-${device.id}`}
                              onClick={() => setDeleteTarget(device)}
                            >
                              <Trash2 className="ts-icon" aria-hidden="true" />
                              删除记录
                            </button>
                          </div>
                          {device.status === 'active' ? (
                            <p className="ft-mobile-delete-note">
                              需先撤销访问，才能删除设备记录
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="ft-mobile-device-footer ft-mobile-device-footer--history">
                          <div className="ft-btnrow ft-mobile-deviceactions">
                            <button
                              type="button"
                              className="ts-btn ts-btn--danger ts-btn--sm"
                              disabled={Boolean(busy)}
                              data-testid={`mobile-device-delete-${device.id}`}
                              onClick={() => setDeleteTarget(device)}
                            >
                              <Trash2 className="ts-icon" aria-hidden="true" />
                              删除记录
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>

            <div className="ft-mobile-block ft-mobile-identity">
              <MobileBlockHeader
                icon={ShieldAlert}
                title="连接安全身份"
                description="重置安全身份会轮换本地 CA 与服务器 ID，并撤销全部已配对设备；所有手机都必须重新扫码配对。此操作不可恢复。"
                aside={
                  <>
                    <CanvasBadge tone="danger">不可恢复</CanvasBadge>
                    <button
                      type="button"
                      className="ts-btn ts-btn--danger ts-btn--sm"
                      disabled={Boolean(busy)}
                      onClick={() => setRotateOpen(true)}
                      data-testid="mobile-rotate-identity"
                    >
                      <ShieldCheck className="ts-icon" />
                      重置安全身份
                    </button>
                  </>
                }
              />
            </div>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="删除移动设备记录"
        description={
          deleteTarget ? (
            <span>
              删除 <strong>{deleteTarget.name}</strong>{' '}
              的本机记录后，该设备将从列表中移除，旧凭证立即失效，原手机需要重新扫码配对。此操作不会远程擦除手机数据，也不会删除已有审计或日志。确认删除？
            </span>
          ) : null
        }
        confirmLabel={
          deleteTarget && busy === `delete-${deleteTarget.id}` ? '删除中…' : '确认删除'
        }
        destructive
        disabled={Boolean(busy)}
        onConfirm={() => {
          if (!deleteTarget) return
          const target = deleteTarget
          void mutate(
            `delete-${target.id}`,
            () => window.flowtask.mobile.deleteDeviceRecord({ deviceId: target.id }),
            '设备记录已删除，原手机需重新扫码配对'
          ).then((ok) => {
            if (ok) setDeleteTarget(null)
          })
        }}
      />
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null)
        }}
        title="撤销移动设备访问"
        description={
          revokeTarget ? (
            <span>
              撤销 <strong>{revokeTarget.name}</strong>{' '}
              的访问后，其设备 Token 立即失效并关闭现有连接，需要重新扫码并经桌面批准才能再次使用。确认继续？
            </span>
          ) : null
        }
        confirmLabel={revokeTarget && busy === `revoke-${revokeTarget.id}` ? '撤销中…' : '确认撤销'}
        destructive
        disabled={Boolean(busy)}
        onConfirm={() => {
          if (!revokeTarget) return
          const target = revokeTarget
          void mutate(
            `revoke-${target.id}`,
            () => window.flowtask.mobile.revokeDevice({ deviceId: target.id }),
            '设备访问已撤销，现有连接已关闭'
          ).then((ok) => {
            if (ok) setRevokeTarget(null)
          })
        }}
      />
      <ConfirmDialog
        open={rotateOpen}
        onOpenChange={setRotateOpen}
        title="重置移动访问安全身份"
        description="将立即关闭移动端监听、撤销全部已配对设备，并生成新的本地 CA 与服务器 ID。所有手机都需要重新扫描新二维码；此操作不可恢复，确认继续？"
        confirmLabel={busy === 'rotate-identity' ? '重置中…' : '确认重置'}
        destructive
        disabled={Boolean(busy)}
        onConfirm={() => {
          void mutate(
            'rotate-identity',
            () => window.flowtask.mobile.rotateSecurityIdentity({}),
            '安全身份已重置，全部设备已撤销，请用新二维码重新配对'
          ).then((ok) => {
            if (ok) setRotateOpen(false)
          })
        }}
      />
    </section>
  )
}
