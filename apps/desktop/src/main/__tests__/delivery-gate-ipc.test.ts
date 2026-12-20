import { describe, expect, it } from 'vitest'
import { IPC_DOMAINS, IPC_METHOD_INPUT_SCHEMAS } from '@flowtask/contracts'

describe('交付门禁 IPC 白名单与输入边界', () => {
  it('只暴露声明的 deliveryGate 方法与严格输入 Schema', () => {
    expect(IPC_DOMAINS.deliveryGate).toEqual([
      'overview',
      'history',
      'run',
      'request',
      'savePolicy',
      'removePolicy',
      'start',
      'cancel',
      'retry',
      'manualReview',
      'executionLog',
      'pickWorkspace',
      'pickExecutable'
    ])
    for (const method of IPC_DOMAINS.deliveryGate) {
      expect(IPC_METHOD_INPUT_SCHEMAS[`deliveryGate.${method}` as keyof typeof IPC_METHOD_INPUT_SCHEMAS]).toBeTruthy()
    }
    expect(IPC_METHOD_INPUT_SCHEMAS['deliveryGate.executionLog']).toBeTruthy()
  })

  it('非法 ID、额外文件路径、越权策略字段与缺失人工说明均无法通过 Schema', () => {
    const executionLog = IPC_METHOD_INPUT_SCHEMAS['deliveryGate.executionLog']
    expect(executionLog.safeParse({ executionId: '../../secret.txt' }).success).toBe(false)
    expect(
      executionLog.safeParse({
        executionId: '11111111-1111-4111-8111-111111111111',
        path: 'C:\\secret.txt'
      }).success
    ).toBe(false)

    const policy = IPC_METHOD_INPUT_SCHEMAS['deliveryGate.savePolicy']
    expect(
      policy.safeParse({
        rootTaskId: '11111111-1111-4111-8111-111111111111',
        profile: 'development',
        requiredChecks: ['task_tree'],
        workspaceRoot: 'C:\\work',
        source: 'mcp'
      }).success
    ).toBe(false)

    const manual = IPC_METHOD_INPUT_SCHEMAS['deliveryGate.manualReview']
    expect(
      manual.safeParse({
        runId: '11111111-1111-4111-8111-111111111111',
        snapshotHash: 'a'.repeat(64),
        decision: 'approved',
        note: ''
      }).success
    ).toBe(false)
  })
})
