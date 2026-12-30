// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type {
  MobileAccessSnapshot,
  MobileCapabilityView,
  MobileDeviceView,
  MobilePendingRequestView
} from '@flowtask/contracts'
import { MobileAccessSettings } from './MobileAccessSettings'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const START = '2026-12-28T00:00:00.000Z'
const DEVICE_ID = 'a0000000-0000-4000-8000-000000000401'
const DEVICE_B_ID = 'b0000000-0000-4000-8000-000000000402'
const DEVICE_C_ID = 'c0000000-0000-4000-8000-000000000403'
const REQUEST_ID = 'd0000000-0000-4000-8000-000000000404'
const REQUEST_B_ID = 'd0000000-0000-4000-8000-000000000405'
const INHERENT = ['device:read', 'device:revoke-self']

const CAPABILITIES: MobileCapabilityView[] = [
  { id: 'device:read', category: 'inherent', grantable: false, label: '读取当前设备与连接信息' },
  { id: 'device:revoke-self', category: 'inherent', grantable: false, label: '撤销当前设备访问' },
  { id: 'dashboard:read', category: 'read', grantable: true, label: '读取首页与关注项' },
  { id: 'activity:read', category: 'read', grantable: true, label: '读取动态历史' },
  { id: 'tasks:read', category: 'read', grantable: true, label: '读取任务列表与详情' },
  { id: 'tasks:create', category: 'write', grantable: true, label: '创建任务' },
  { id: 'tasks:update', category: 'write', grantable: true, label: '更新任务' },
  { id: 'tasks:progress', category: 'write', grantable: true, label: '上报任务进度' },
  { id: 'issues:read', category: 'read', grantable: true, label: '读取问题列表与详情' },
  { id: 'issues:create', category: 'write', grantable: true, label: '创建问题' },
  { id: 'evidence:read', category: 'sensitive_read', grantable: true, label: '读取证据与 Git 提交' },
  { id: 'evidence:create', category: 'write', grantable: true, label: '创建文本或链接证据' },
  { id: 'runs:read', category: 'sensitive_read', grantable: true, label: '读取运行与认知会话记录' },
  { id: 'gates:read', category: 'sensitive_read', grantable: true, label: '读取交付门禁只读信息' },
  { id: 'audit:read', category: 'sensitive_read', grantable: true, label: '读取审计摘要历史' }
]

function makeSnapshot(options: {
  gateway?: Partial<MobileAccessSnapshot['gateway']>
  challenge?: MobileAccessSnapshot['challenge']
  pendingRequests?: MobilePendingRequestView[]
  devices?: MobileDeviceView[]
  generatedAt?: string
  gatewayError?: MobileAccessSnapshot['gatewayError']
  interfaces?: MobileAccessSnapshot['interfaces']
} = {}): MobileAccessSnapshot {
  return {
    gateway: {
      enabled: false,
      running: false,
      phase: 'stopped',
      interfaceName: null,
      address: null,
      port: null,
      lastErrorCode: null,
      startedAt: null,
      ...options.gateway
    },
    gatewayError: options.gatewayError ?? null,
    interfaces: options.interfaces ?? [
      { name: 'Ethernet', address: '192.168.50.10', netmask: '255.255.255.0', cidr: '192.168.50.10/24' },
      { name: 'WLAN 2', address: '192.168.1.20', netmask: '255.255.255.0', cidr: '192.168.1.20/24' }
    ],
    challenge: options.challenge ?? null,
    pendingRequests: options.pendingRequests ?? [],
    devices: options.devices ?? [],
    capabilities: CAPABILITIES,
    serverName: 'FlowTask · Test',
    desktopVersion: '2.6.6',
    generatedAt: options.generatedAt ?? START
  }
}

function runningSnapshot(overrides: Parameters<typeof makeSnapshot>[0] = {}): MobileAccessSnapshot {
  return makeSnapshot({
    ...overrides,
    gateway: {
      enabled: true,
      running: true,
      phase: 'running',
      interfaceName: 'WLAN 2',
      address: '192.168.1.20',
      port: 47443,
      lastErrorCode: null,
      startedAt: START,
      ...overrides.gateway
    },
    challenge:
      overrides.challenge === undefined
        ? {
            expiresAt: new Date(Date.parse(START) + 120_000).toISOString(),
            host: '192.168.1.20',
            port: 47443,
            serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
            caFingerprint: `sha256:${'a'.repeat(64)}`,
            qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
          }
        : overrides.challenge
  })
}

function pendingRequest(id = REQUEST_ID, name = 'Vivo Y37'): MobilePendingRequestView {
  return {
    requestId: id,
    device: { name, platform: 'android', appVersion: '1.0.0' },
    requestedAt: START,
    expiresAt: new Date(Date.parse(START) + 120_000).toISOString()
  }
}

function device(overrides: Partial<MobileDeviceView> = {}): MobileDeviceView {
  return {
    id: DEVICE_ID,
    name: 'Vivo Y37',
    platform: 'android',
    appVersion: '1.0.0',
    permissions: [...INHERENT, 'tasks:read', 'tasks:update'],
    createdAt: START,
    expiresAt: new Date(Date.parse(START) + 90 * 24 * 60 * 60 * 1000).toISOString(),
    revokedAt: null,
    lastSeenAt: null,
    status: 'active',
    connections: 0,
    ...overrides
  }
}

function installApi(initial: MobileAccessSnapshot) {
  const state = { current: initial }
  const getStatus = vi.fn(async () => state.current)
  const enable = vi.fn(async () => state.current)
  const disable = vi.fn(async () => state.current)
  const refreshChallenge = vi.fn(async () => state.current)
  const approveRequest = vi.fn(async () => state.current)
  const rejectRequest = vi.fn(async () => state.current)
  const updatePermissions = vi.fn(async () => state.current)
  const revokeDevice = vi.fn(async () => state.current)
  const deleteDeviceRecord = vi.fn(async (_input: { deviceId: string }) => state.current)
  const disconnectDevice = vi.fn(async () => state.current)
  const rotateSecurityIdentity = vi.fn(async () => state.current)
  window.flowtask = {
    mobile: {
      getStatus,
      enable,
      disable,
      refreshChallenge,
      approveRequest,
      rejectRequest,
      updatePermissions,
      revokeDevice,
      deleteDeviceRecord,
      disconnectDevice,
      rotateSecurityIdentity
    },
    clipboard: { writeText: vi.fn(async () => undefined) }
  } as unknown as typeof window.flowtask
  return {
    state,
    getStatus,
    enable,
    disable,
    refreshChallenge,
    approveRequest,
    rejectRequest,
    updatePermissions,
    revokeDevice,
    deleteDeviceRecord,
    disconnectDevice,
    rotateSecurityIdentity
  }
}

function mount() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MobileAccessSettings />
    </QueryClientProvider>
  )
  return queryClient
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('MobileAccessSettings 桌面移动端访问界面', () => {
  it('默认关闭且说明仅绑定私有 IPv4；选择网卡后开启才请求 enable 并显示本地二维码', async () => {
    const off = makeSnapshot()
    const running = runningSnapshot({ gateway: { interfaceName: 'WLAN 2', address: '192.168.1.20' } })
    const api = installApi(off)
    api.enable.mockImplementation(async () => {
      api.state.current = running
      return running
    })
    const user = userEvent.setup()
    mount()
    const toggle = await screen.findByTestId('mobile-access-switch')
    expect((toggle as HTMLInputElement).checked).toBe(false)
    expect(screen.getByTestId('mobile-access-hint').textContent).toContain('默认关闭')
    expect(screen.queryByTestId('mobile-qr-image')).toBeNull()
    expect(screen.queryByTestId('mobile-pending-empty')).toBeNull()
    expect(screen.getByTestId('mobile-devices-empty')).toBeTruthy()
    const select = screen.getByTestId('mobile-interface-select') as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe('Ethernet|192.168.50.10'))
    await user.selectOptions(select, 'WLAN 2|192.168.1.20')
    expect(select.value).toBe('WLAN 2|192.168.1.20')
    await user.click(toggle)
    await waitFor(() =>
      expect(api.enable).toHaveBeenCalledWith({
        interfaceName: 'WLAN 2',
        address: '192.168.1.20'
      })
    )
    const qr = await screen.findByTestId('mobile-qr-image')
    expect(qr.getAttribute('alt')).toBe('移动端配对二维码')
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
    expect(qr.getAttribute('src')).not.toContain('token')
    expect((screen.getByTestId('mobile-access-switch') as HTMLInputElement).checked).toBe(true)
    expect(screen.getByTestId('mobile-access-hint').textContent).toContain(
      '正在仅监听 192.168.1.20:47443'
    )
    expect(screen.getByTestId('mobile-pending-empty')).toBeTruthy()
    expect(screen.getByTestId('mobile-interface-select')).toHaveProperty('disabled', true)
    const hint = screen.getByTestId('mobile-access-hint').textContent ?? ''
    expect(hint).not.toContain('challengeSecret')
    expect(screen.getAllByText(/CA 指纹/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(`sha256:${'a'.repeat(64)}`)).toBeTruthy()
  })

  it('开启后关闭开关：立即调用 disable 并清除二维码与待审批区域', async () => {
    const running = runningSnapshot({ pendingRequests: [pendingRequest()] })
    const off = makeSnapshot()
    const api = installApi(running)
    api.disable.mockImplementation(async () => {
      api.state.current = off
      return off
    })
    const user = userEvent.setup()
    mount()
    await screen.findByTestId('mobile-qr-image')
    expect(screen.getByTestId('mobile-pending-request')).toBeTruthy()
    await user.click(screen.getByTestId('mobile-access-switch'))
    await waitFor(() => expect(api.disable).toHaveBeenCalledWith({}))
    await waitFor(() => expect(screen.queryByTestId('mobile-qr-image')).toBeNull())
    expect(screen.queryByTestId('mobile-pending-request')).toBeNull()
    expect((screen.getByTestId('mobile-access-switch') as HTMLInputElement).checked).toBe(false)
  })

  it('状态概览集中展示网关、地址、设备与待审批数量，并保留开关的可访问说明', async () => {
    const initial = runningSnapshot({
      devices: [device({ id: DEVICE_ID }), device({ id: DEVICE_B_ID, name: '备用手机' })],
      pendingRequests: [pendingRequest()]
    })
    installApi(initial)
    mount()
    const summary = await screen.findByTestId('mobile-status-summary')
    expect(summary.textContent).toContain('网关状态运行中')
    expect(summary.textContent).toContain('当前地址192.168.1.20:47443')
    expect(summary.textContent).toContain('已配对设备2 台')
    expect(summary.textContent).toContain('待审批1 个')
    const toggle = screen.getByRole('switch', { name: '启用移动端访问' })
    expect(toggle.getAttribute('aria-describedby')).toBe('mobile-access-hint')
    expect(screen.getByTestId('mobile-access-hint').textContent).toContain('正在仅监听')
    expect(screen.getByRole('group', { name: '移动端访问状态概览' })).toBeTruthy()
  })

  it('二维码过期后显示刷新提示，刷新会生成新二维码；无网卡时禁用开关', async () => {
    const expired = runningSnapshot({
      generatedAt: new Date(Date.parse(START) + 130_000).toISOString(),
      challenge: {
        expiresAt: new Date(Date.parse(START) + 120_000).toISOString(),
        host: '192.168.1.20',
        port: 47443,
        serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
        caFingerprint: `sha256:${'a'.repeat(64)}`,
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
      }
    })
    const fresh = runningSnapshot({
      generatedAt: new Date(Date.parse(START) + 140_000).toISOString(),
      challenge: {
        expiresAt: new Date(Date.parse(START) + 260_000).toISOString(),
        host: '192.168.1.20',
        port: 47443,
        serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
        caFingerprint: `sha256:${'a'.repeat(64)}`,
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"></svg>'
      }
    })
    const api = installApi(expired)
    api.refreshChallenge.mockImplementation(async () => {
      api.state.current = fresh
      return fresh
    })
    const user = userEvent.setup()
    mount()
    await screen.findByTestId('mobile-qr-expired')
    expect(screen.queryByTestId('mobile-qr-image')).toBeNull()
    await user.click(screen.getByTestId('mobile-qr-refresh'))
    await waitFor(() => expect(api.refreshChallenge).toHaveBeenCalledWith({}))
    await screen.findByTestId('mobile-qr-image')
    expect(screen.queryByTestId('mobile-qr-expired')).toBeNull()

    cleanup()
    const noInterfaces = installApi(makeSnapshot({ interfaces: [] }))
    mount()
    const toggle = await screen.findByTestId('mobile-access-switch')
    expect((toggle as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByTestId('mobile-interface-select').textContent).toContain('未发现私有 IPv4 网卡')
    expect(screen.getByTestId('mobile-access-hint').textContent).toContain('未发现可用')
    expect(noInterfaces.enable).not.toHaveBeenCalled()
  })

  it('待审批请求只展示设备信息与权限勾选：默认不授予业务权限，确认后仅提交所选能力；拒绝不签发', async () => {
    const first = pendingRequest(REQUEST_ID, 'Vivo Y37')
    const second = pendingRequest(REQUEST_B_ID, 'Pixel 9')
    const initial = runningSnapshot({ pendingRequests: [first, second] })
    const afterFirst = runningSnapshot({ pendingRequests: [second] })
    const afterSecond = runningSnapshot({ pendingRequests: [] })
    const api = installApi(initial)
    api.approveRequest
      .mockImplementationOnce(async () => {
        api.state.current = afterFirst
        return afterFirst
      })
      .mockImplementationOnce(async () => {
        api.state.current = afterSecond
        return afterSecond
      })
    const user = userEvent.setup()
    mount()
    await screen.findByTestId(`mobile-approve-${REQUEST_ID}`)
    expect(screen.getAllByTestId('mobile-pending-request')).toHaveLength(2)
    expect(screen.getByText('Pixel 9')).toBeTruthy()
    expect(screen.getAllByText(/Android · 应用版本 1\.0\.0/)).toHaveLength(2)
    expect(screen.getByTestId(`mobile-approve-${REQUEST_ID}`)).toBeTruthy()
    expect(screen.getAllByText(/固有能力自动授予且不可移除/)).toHaveLength(2)

    await user.click(screen.getByTestId(`mobile-approve-${REQUEST_ID}`))
    await waitFor(() =>
      expect(api.approveRequest).toHaveBeenNthCalledWith(1, {
        requestId: REQUEST_ID,
        permissions: []
      })
    )
    await waitFor(() => expect(screen.queryByTestId(`mobile-approve-${REQUEST_ID}`)).toBeNull())

    await user.click(screen.getByTestId(`mobile-approve-${REQUEST_B_ID}-tasks:read`))
    await user.click(screen.getByTestId(`mobile-approve-${REQUEST_B_ID}-evidence:read`))
    await user.click(screen.getByTestId(`mobile-approve-${REQUEST_B_ID}`))
    await waitFor(() =>
      expect(api.approveRequest).toHaveBeenNthCalledWith(2, {
        requestId: REQUEST_B_ID,
        permissions: ['tasks:read', 'evidence:read']
      })
    )
    await waitFor(() => expect(screen.queryByTestId('mobile-pending-request')).toBeNull())

    cleanup()
    const rejectInitial = runningSnapshot({ pendingRequests: [pendingRequest(REQUEST_ID, 'Reject Me')] })
    const rejectApi = installApi(rejectInitial)
    const rejectAfter = runningSnapshot({ pendingRequests: [] })
    rejectApi.rejectRequest.mockImplementation(async () => {
      rejectApi.state.current = rejectAfter
      return rejectAfter
    })
    mount()
    await screen.findByTestId(`mobile-reject-${REQUEST_ID}`)
    await user.click(screen.getByTestId(`mobile-reject-${REQUEST_ID}`))
    await waitFor(() =>
      expect(rejectApi.rejectRequest).toHaveBeenCalledWith({ requestId: REQUEST_ID })
    )
    await waitFor(() => expect(screen.queryByTestId('mobile-pending-request')).toBeNull()
    )
    expect(rejectApi.approveRequest).not.toHaveBeenCalled()
  })

  it('设备列表展示权限/到期/状态，可断开、调整权限并确认撤销；已撤销设备不再提供操作', async () => {
    const active = device({ id: DEVICE_ID, name: 'Vivo Y37', connections: 2 })
    const expired = device({
      id: DEVICE_B_ID,
      name: '旧手机',
      status: 'expired',
      connections: 0,
      permissions: [...INHERENT, 'tasks:read']
    })
    const revoked = device({
      id: DEVICE_C_ID,
      name: '已撤销手机',
      status: 'revoked',
      connections: 0,
      revokedAt: START,
      permissions: [...INHERENT]
    })
    const initial = makeSnapshot({ devices: [active, expired, revoked] })
    const api = installApi(initial)
    const afterDisconnect = makeSnapshot({
      devices: [active, expired, revoked].map((item) =>
        item.id === DEVICE_ID ? { ...item, connections: 0 } : item
      )
    })
    const afterPermissions = makeSnapshot({
      devices: [active, expired, revoked].map((item) =>
        item.id === DEVICE_ID
          ? { ...item, permissions: [...INHERENT, 'tasks:read', 'evidence:read'], connections: 0 }
          : item
      )
    })
    const afterRevoke = makeSnapshot({
      devices: [
        active,
        { ...expired, status: 'revoked', revokedAt: START },
        revoked
      ]
    })
    api.disconnectDevice.mockImplementation(async () => {
      api.state.current = afterDisconnect
      return afterDisconnect
    })
    api.updatePermissions.mockImplementation(async () => {
      api.state.current = afterPermissions
      return afterPermissions
    })
    api.revokeDevice.mockImplementation(async () => {
      api.state.current = afterRevoke
      return afterRevoke
    })
    const user = userEvent.setup()
    mount()
    await screen.findByTestId(`mobile-device-${DEVICE_ID}`)
    expect(screen.getByText('Vivo Y37')).toBeTruthy()
    expect(screen.getAllByText('已授权').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('已过期')).toBeTruthy()
    expect(screen.getByText('已撤销')).toBeTruthy()
    expect(screen.getByText('2 个通道')).toBeTruthy()
    expect(screen.getAllByText('读取任务列表与详情').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByTestId(`mobile-device-revoke-${DEVICE_C_ID}`)).toBeNull()
    expect(screen.queryByTestId(`mobile-device-edit-${DEVICE_C_ID}`)).toBeNull()
    expect(screen.queryByTestId(`mobile-device-disconnect-${DEVICE_C_ID}`)).toBeNull()
    const disconnectButton = screen.getByTestId(`mobile-device-disconnect-${DEVICE_ID}`)
    expect((disconnectButton as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByTestId(`mobile-device-disconnect-${DEVICE_B_ID}`) as HTMLButtonElement).disabled).toBe(true)

    await user.click(disconnectButton)
    await waitFor(() => expect(api.disconnectDevice).toHaveBeenCalledWith({ deviceId: DEVICE_ID }))
    await waitFor(() =>
      expect((screen.getByTestId(`mobile-device-disconnect-${DEVICE_ID}`) as HTMLButtonElement).disabled).toBe(true)
    )

    await user.click(screen.getByTestId(`mobile-device-edit-${DEVICE_ID}`))
    const tasksUpdate = screen.getByTestId(`mobile-device-perm-${DEVICE_ID}-tasks:update`) as HTMLInputElement
    const tasksRead = screen.getByTestId(`mobile-device-perm-${DEVICE_ID}-tasks:read`) as HTMLInputElement
    const evidenceRead = screen.getByTestId(`mobile-device-perm-${DEVICE_ID}-evidence:read`) as HTMLInputElement
    expect(tasksRead.checked).toBe(true)
    expect(tasksUpdate.checked).toBe(true)
    expect(evidenceRead.checked).toBe(false)
    await user.click(tasksUpdate)
    await user.click(evidenceRead)
    await user.click(screen.getByTestId(`mobile-device-permissions-save-${DEVICE_ID}`))
    await waitFor(() =>
      expect(api.updatePermissions).toHaveBeenCalledWith({
        deviceId: DEVICE_ID,
        permissions: ['tasks:read', 'evidence:read']
      })
    )

    await user.click(screen.getByTestId(`mobile-device-revoke-${DEVICE_B_ID}`))
    const confirm = await screen.findByRole('button', { name: '确认撤销' })
    expect(screen.getByRole('alertdialog').textContent).toContain('旧手机')
    await user.click(confirm)
    await waitFor(() => expect(api.revokeDevice).toHaveBeenCalledWith({ deviceId: DEVICE_B_ID }))
    await waitFor(() => expect(screen.queryByTestId(`mobile-device-revoke-${DEVICE_B_ID}`)).toBeNull())
  })

  it('活动设备需先撤销，已撤销或过期记录可确认删除；取消失效、失败保留原记录', async () => {
    const active = device({ id: DEVICE_ID, name: 'Vivo Y37', status: 'active' })
    const expired = device({
      id: DEVICE_B_ID,
      name: '旧手机',
      status: 'expired',
      expiresAt: START
    })
    const revoked = device({
      id: DEVICE_C_ID,
      name: '备用手机',
      status: 'revoked',
      revokedAt: START
    })
    const api = installApi(runningSnapshot({ devices: [active, expired, revoked] }))
    api.deleteDeviceRecord.mockImplementation(async ({ deviceId }) => {
      api.state.current = {
        ...api.state.current,
        devices: api.state.current.devices.filter((item) => item.id !== deviceId)
      }
      return api.state.current
    })
    const user = userEvent.setup()
    mount()
    await screen.findByTestId(`mobile-device-delete-${DEVICE_ID}`)
    expect(
      (screen.getByTestId(`mobile-device-delete-${DEVICE_ID}`) as HTMLButtonElement).disabled
    ).toBe(true)
    expect(screen.getByText('需先撤销访问，才能删除设备记录')).toBeTruthy()
    expect(
      (screen.getByTestId(`mobile-device-delete-${DEVICE_B_ID}`) as HTMLButtonElement).disabled
    ).toBe(false)
    expect(
      (screen.getByTestId(`mobile-device-delete-${DEVICE_C_ID}`) as HTMLButtonElement).disabled
    ).toBe(false)

    await user.click(screen.getByTestId(`mobile-device-delete-${DEVICE_C_ID}`))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('备用手机')
    expect(dialog.textContent).toContain('不会远程擦除手机数据')
    expect(dialog.textContent).toContain('不会删除已有审计或日志')
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(api.deleteDeviceRecord).not.toHaveBeenCalled()
    expect(screen.getByTestId(`mobile-device-${DEVICE_C_ID}`)).toBeTruthy()

    await user.click(screen.getByTestId(`mobile-device-delete-${DEVICE_C_ID}`))
    await user.click(await screen.findByRole('button', { name: '确认删除' }))
    await waitFor(() =>
      expect(api.deleteDeviceRecord).toHaveBeenCalledWith({ deviceId: DEVICE_C_ID })
    )
    await waitFor(() => expect(screen.queryByTestId(`mobile-device-${DEVICE_C_ID}`)).toBeNull())
    expect(screen.getByTestId('mobile-status-summary').textContent).toContain('已配对设备2 台')

    api.deleteDeviceRecord.mockRejectedValueOnce(new Error('设备安全状态异常，已拒绝继续操作'))
    await user.click(screen.getByTestId(`mobile-device-delete-${DEVICE_B_ID}`))
    await user.click(await screen.findByRole('button', { name: '确认删除' }))
    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('设备安全状态异常，已拒绝继续操作')
    )
    await waitFor(() => expect(screen.getByTestId(`mobile-device-${DEVICE_B_ID}`)).toBeTruthy())
  })

  it('开启失败、状态读取失败给出安全反馈；重置安全身份需要确认并调用轮换接口', async () => {
    const off = makeSnapshot()
    const api = installApi(off)
    api.enable.mockRejectedValue(new Error('所选网卡不存在或地址已变化，请重新选择'))
    const user = userEvent.setup()
    mount()
    await screen.findByTestId('mobile-access-switch')
    await user.click(screen.getByTestId('mobile-access-switch'))
    await waitFor(() =>
      expect(api.enable).toHaveBeenCalledWith({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    )
    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('所选网卡不存在或地址已变化，请重新选择')
    )
    await waitFor(() =>
      expect((screen.getByTestId('mobile-access-switch') as HTMLInputElement).checked).toBe(false)
    )

    cleanup()
    const failed = makeSnapshot({
      gatewayError: { code: 'NETWORK_CHANGED', message: '网卡地址已变化，移动端访问已关闭；请重新选择网卡并启用' }
    })
    installApi(failed)
    mount()
    await screen.findByTestId('mobile-gateway-error')
    expect(screen.getByTestId('mobile-gateway-error').textContent).toContain('网卡地址已变化')

    cleanup()
    const rotatedOff = makeSnapshot({ devices: [device({ status: 'revoked', revokedAt: START })] })
    const rotateApi = installApi(makeSnapshot({ devices: [device()] }))
    rotateApi.rotateSecurityIdentity.mockImplementation(async () => {
      rotateApi.state.current = rotatedOff
      return rotatedOff
    })
    mount()
    await screen.findByTestId('mobile-rotate-identity')
    await user.click(screen.getByTestId('mobile-rotate-identity'))
    expect((await screen.findByRole('alertdialog')).textContent).toContain('撤销全部已配对设备')
    await user.click(screen.getByRole('button', { name: '确认重置' }))
    await waitFor(() => expect(rotateApi.rotateSecurityIdentity).toHaveBeenCalledWith({}))
    await screen.findByText('已撤销')

    cleanup()
    const brokenApi = installApi(makeSnapshot())
    brokenApi.getStatus.mockRejectedValue(new Error('设备安全状态文件损坏或被篡改'))
    mount()
    const errorPanel = await screen.findByTestId('mobile-status-error')
    expect(errorPanel.textContent).toContain('设备安全状态文件损坏或被篡改')
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })
})
