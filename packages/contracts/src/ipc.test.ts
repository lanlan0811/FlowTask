import { describe, expect, it } from 'vitest'
import {
  ClipboardWriteTextInputSchema,
  IPC_DOMAINS,
  IPC_METHOD_INPUT_SCHEMAS
} from './ipc'
import {
  MobileApproveRequestInputSchema,
  MobileDeviceIdInputSchema,
  MobileEnableInputSchema
} from './mobile'

describe('桌面剪贴板 IPC 契约', () => {
  it('仅暴露写入方法且接受普通文本', () => {
    expect(IPC_DOMAINS.clipboard).toEqual(['writeText'])
    expect(IPC_METHOD_INPUT_SCHEMAS['clipboard.writeText']).toBe(ClipboardWriteTextInputSchema)
    expect(ClipboardWriteTextInputSchema.parse({ text: 'one-time-code' })).toEqual({
      text: 'one-time-code'
    })
  })

  it('拒绝空值、超长文本和额外字段', () => {
    expect(ClipboardWriteTextInputSchema.safeParse({ text: '' }).success).toBe(false)
    expect(
      ClipboardWriteTextInputSchema.safeParse({ text: 'x'.repeat(256 * 1024 + 1) }).success
    ).toBe(false)
    expect(
      ClipboardWriteTextInputSchema.safeParse({ text: 'ok', command: 'not-allowed' }).success
    ).toBe(false)
  })
})

describe('DSH 安装 IPC 契约', () => {
  it('两个 DSH 安装入口只接受空对象且不开放路径或刷新参数', () => {
    expect(IPC_DOMAINS.dsh).toEqual([
      'info',
      'desktopStatus',
      'installPlugin',
      'desktopPlugins',
      'installDesktopPlugin',
      'createPairing',
      'revokeClient'
    ])
    for (const method of ['dsh.desktopStatus', 'dsh.installPlugin'] as const) {
      const schema = IPC_METHOD_INPUT_SCHEMAS[method]
      expect(schema.safeParse({}).success).toBe(true)
      expect(schema.safeParse({ path: 'C:\\arbitrary' }).success).toBe(false)
      expect(schema.safeParse({ refresh: true }).success).toBe(false)
    }
  })
})

describe('桌面外观 IPC 契约', () => {
  it('目录与导入入口不接收路径，删除只接收不透明 ID', () => {
    expect(IPC_DOMAINS.appearance).toEqual([
      'bootstrap',
      'catalog',
      'importWallpaper',
      'deleteWallpaper'
    ])
    expect(IPC_METHOD_INPUT_SCHEMAS['appearance.bootstrap'].safeParse({}).success).toBe(true)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['appearance.bootstrap'].safeParse({ path: 'C:/wall.png' }).success
    ).toBe(false)
    expect(IPC_METHOD_INPUT_SCHEMAS['appearance.catalog'].safeParse({}).success).toBe(true)
    expect(IPC_METHOD_INPUT_SCHEMAS['appearance.importWallpaper'].safeParse({}).success).toBe(true)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['appearance.catalog'].safeParse({ path: 'C:/wall.png' }).success
    ).toBe(false)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['appearance.importWallpaper'].safeParse({ url: 'file:///x' }).success
    ).toBe(false)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['appearance.deleteWallpaper'].safeParse({
        wallpaperId: 'i_1234567890'
      }).success
    ).toBe(true)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['appearance.deleteWallpaper'].safeParse({
        wallpaperId: '../wallpaper'
      }).success
    ).toBe(false)
  })
})

describe('技能文档 IPC 契约', () => {
  it('只暴露 get 与 downloadZip，两个入口都只接受空对象，不能传文件路径', () => {
    expect(IPC_DOMAINS.skillDocs).toEqual(['get', 'downloadZip'])
    for (const method of ['skillDocs.get', 'skillDocs.downloadZip'] as const) {
      const schema = IPC_METHOD_INPUT_SCHEMAS[method]
      expect(schema.safeParse({}).success).toBe(true)
      expect(schema.safeParse(undefined).success).toBe(false)
      expect(schema.safeParse({ path: 'C:\\Users\\private-user\\flowtask-skill.zip' }).success).toBe(
        false
      )
      expect(schema.safeParse({ destination: '../outside' }).success).toBe(false)
      expect(schema.safeParse({ content: 'renderer supplied content' }).success).toBe(false)
    }
  })
})

describe('桌面移动访问 IPC 契约', () => {
  it('只暴露移动访问控制方法，输入 schema 拒绝未知字段、非法 ID 与越界权限列表', () => {
    expect(IPC_DOMAINS.mobile).toEqual([
      'getStatus',
      'enable',
      'disable',
      'refreshChallenge',
      'approveRequest',
      'rejectRequest',
      'updatePermissions',
      'revokeDevice',
      'deleteDeviceRecord',
      'disconnectDevice',
      'rotateSecurityIdentity'
    ])
    expect(IPC_METHOD_INPUT_SCHEMAS['mobile.getStatus'].safeParse({}).success).toBe(true)
    expect(IPC_METHOD_INPUT_SCHEMAS['mobile.disable'].safeParse({}).success).toBe(true)
    expect(IPC_METHOD_INPUT_SCHEMAS['mobile.rotateSecurityIdentity'].safeParse({}).success).toBe(true)
    expect(
      IPC_METHOD_INPUT_SCHEMAS['mobile.getStatus'].safeParse({ deviceId: 'x' }).success
    ).toBe(false)
    expect(
      MobileEnableInputSchema.safeParse({
        interfaceName: 'WLAN 2',
        address: '192.168.1.20'
      }).success
    ).toBe(true)
    expect(MobileEnableInputSchema.safeParse({ interfaceName: '   ' }).success).toBe(false)
    expect(
      MobileEnableInputSchema.safeParse({
        interfaceName: 'WLAN 2',
        host: '0.0.0.0'
      }).success
    ).toBe(false)
    expect(
      MobileApproveRequestInputSchema.safeParse({
        requestId: 'd0000000-0000-4000-8000-000000000404',
        permissions: ['tasks:read']
      }).success
    ).toBe(true)
    expect(
      MobileApproveRequestInputSchema.safeParse({
        requestId: 'd0000000-0000-4000-8000-000000000404',
        permissions: ['tasks:read'],
        deviceName: 'forged'
      }).success
    ).toBe(false)
    expect(
      MobileApproveRequestInputSchema.safeParse({
        requestId: 'not-a-uuid',
        permissions: []
      }).success
    ).toBe(false)
    expect(
      MobileApproveRequestInputSchema.safeParse({
        requestId: 'd0000000-0000-4000-8000-000000000404',
        permissions: Array.from({ length: 16 }, () => 'tasks:read')
      }).success
    ).toBe(false)
    expect(
      MobileDeviceIdInputSchema.safeParse({ deviceId: 'a0000000-0000-4000-8000-000000000401' })
        .success
    ).toBe(true)
    expect(MobileDeviceIdInputSchema.safeParse({ deviceId: '../devices.json' }).success).toBe(false)
  })
})
