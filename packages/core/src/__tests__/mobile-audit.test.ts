import { afterEach, describe, expect, it } from 'vitest'
import { AuditLogSchema, type WriteContext } from '@flowtask/contracts'
import type { MobileAuditInput } from '../services/mobile'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const DEVICE_ID = '90000000-0000-4000-8000-000000000401'
const DEVICE_NAME = 'Vivo Y37'

describe('Core 移动可信审计入口', () => {
  it('由 Core 构造 source=mobile、设备操作者与 deviceId，审计无秘密且可被日志查询', () => {
    const { core } = setup()
    const recorded = core.mobile.recordAudit({
      actor: { deviceId: DEVICE_ID, deviceName: DEVICE_NAME },
      action: 'device.revoke',
      entityType: 'device',
      entityId: DEVICE_ID,
      summary: '设备主动撤销访问'
    })
    expect(recorded).toMatchObject({
      action: 'device.revoke',
      entityType: 'device',
      entityId: DEVICE_ID,
      source: 'mobile',
      actor: DEVICE_NAME,
      deviceId: DEVICE_ID,
      before: null,
      after: null,
      summary: '设备主动撤销访问',
      rollbackable: false
    })
    expect(AuditLogSchema.parse(recorded)).toEqual(recorded)

    const page = core.logs.audit({ source: 'mobile' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toEqual(recorded)
    const row = core.sqlite
      .prepare('SELECT source, actor, device_id, before, after FROM audit_logs WHERE id = ?')
      .get(recorded.id) as {
      source: string
      actor: string
      device_id: string | null
      before: string | null
      after: string | null
    }
    expect(row).toEqual({
      source: 'mobile',
      actor: DEVICE_NAME,
      device_id: DEVICE_ID,
      before: null,
      after: null
    })

    const desktopTask = core.tasks.create({ title: '桌面任务' }, ui('desktop-user'))
    const desktopAudit = core.logs
      .audit({ action: 'task.create' })
      .items.find((item) => item.entityId === desktopTask.id)
    expect(desktopAudit).toMatchObject({ source: 'ui', actor: 'desktop-user', deviceId: null })
    expect(AuditLogSchema.parse(desktopAudit)).toBeTruthy()
  })

  it('可信移动 WriteContext 写入的业务审计持久化稳定设备 ID，且不能由客户端额外字段伪造', () => {
    const { core } = setup()
    const wc = core.mobile.createWriteContext({ deviceId: DEVICE_ID, deviceName: DEVICE_NAME })
    expect(wc).toEqual({ source: 'mobile', actor: DEVICE_NAME, deviceId: DEVICE_ID })
    const task = core.tasks.create({ title: '移动端创建的任务' }, wc)
    const audit = core.logs.audit({ source: 'mobile', action: 'task.create' }).items[0]
    expect(audit).toMatchObject({
      entityType: 'task',
      entityId: task.id,
      source: 'mobile',
      actor: DEVICE_NAME,
      deviceId: DEVICE_ID
    })
    expect(task.title).toBe('移动端创建的任务')

    const record = (input: unknown) =>
      core.mobile.recordAudit(input as MobileAuditInput)
    expect(
      errorCode(() =>
        record({
          actor: { deviceId: DEVICE_ID, deviceName: DEVICE_NAME },
          action: 'device.revoke',
          entityType: 'device',
          entityId: DEVICE_ID,
          summary: '尝试伪造来源',
          source: 'ui'
        })
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        record({
          actor: { deviceId: DEVICE_ID, deviceName: DEVICE_NAME, actor: 'user', source: 'ui' },
          action: 'device.revoke',
          entityType: 'device',
          entityId: DEVICE_ID,
          summary: '尝试伪造操作者'
        })
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        record({
          actor: { deviceId: 'not-a-device-id', deviceName: DEVICE_NAME },
          action: 'device.revoke',
          entityType: 'device',
          entityId: DEVICE_ID,
          summary: '无效设备 ID'
        })
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        record({
          actor: { deviceId: DEVICE_ID, deviceName: DEVICE_NAME },
          action: 'device.revoke',
          entityType: 'device',
          entityId: DEVICE_ID,
          summary: '非法\n摘要'
        })
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.mobile.createWriteContext({
          deviceId: DEVICE_ID,
          deviceName: DEVICE_NAME,
          source: 'ui'
        } as never)
      )
    ).toBe('VALIDATION_FAILED')
    expect(core.logs.audit({ source: 'mobile' }).items).toHaveLength(1)
  })

  it('直接伪造 source=mobile 或给非移动来源附加 deviceId 会被拒绝且事务回滚', () => {
    const { core } = setup()
    const taskCount = core.tasks.list().items.length
    const auditCount = core.logs.audit().items.length
    const missingDevice: WriteContext = { source: 'mobile', actor: '客户端伪造者' }
    expect(errorCode(() => core.tasks.create({ title: '不应保存一' }, missingDevice))).toBe('FORBIDDEN')
    const invalidDevice: WriteContext = {
      source: 'mobile',
      actor: DEVICE_NAME,
      deviceId: 'not-a-uuid'
    }
    expect(errorCode(() => core.tasks.create({ title: '不应保存二' }, invalidDevice))).toBe('FORBIDDEN')
    const foreignDevice: WriteContext = {
      source: 'rest',
      actor: 'rest-client',
      deviceId: DEVICE_ID
    }
    expect(errorCode(() => core.tasks.create({ title: '不应保存三' }, foreignDevice))).toBe('FORBIDDEN')
    expect(core.tasks.list().items).toHaveLength(taskCount)
    expect(core.logs.audit().items).toHaveLength(auditCount)
    expect(
      core.sqlite
        .prepare("SELECT COUNT(*) AS count FROM tasks WHERE title IN ('不应保存一', '不应保存二', '不应保存三')")
        .get()
    ).toEqual({ count: 0 })
  })

  it('移动来源仍不能执行仅桌面界面允许的人工验收', () => {
    const { core } = setup()
    const task = core.tasks.create(
      {
        title: '含人工复核标准的任务',
        acceptanceCriteria: [{ content: '必须由桌面用户人工确认', requireManualReview: true }]
      },
      ui('desktop-user')
    )
    const criterion = core.tasks.detail(task.id).criteria[0]!
    const mobileWc = core.mobile.createWriteContext({ deviceId: DEVICE_ID, deviceName: DEVICE_NAME })
    expect(
      errorCode(() =>
        core.acceptance.submit(
          {
            taskId: task.id,
            passed: true,
            mode: 'user_manual',
            criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
          },
          mobileWc
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(
      errorCode(() =>
        core.acceptance.submit(
          {
            taskId: task.id,
            passed: true,
            mode: 'ai_self',
            criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
          },
          mobileWc
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
  })
})
