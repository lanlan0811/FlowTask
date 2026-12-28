import { describe, expect, it } from 'vitest'
import type { FlowTaskCore } from '@flowtask/core'
import { createMobileCoreClient } from '../mobile-core-adapter'
import {
  MobileCoreTimeoutError,
  MobileCoreUnavailableError
} from '../mobile-gateway/core-client'

const ACTOR = { deviceId: 'device-1', deviceName: '测试设备' }
const KEY = 'adapter-test-key-0001'

describe('主进程移动 Core 适配器', () => {
  it('仅暴露白名单 23 个 mobile 方法并原样传递可信身份、权限与幂等键', async () => {
    const calls: Array<{ method: string; args: unknown[] }> = []
    const mobile = new Proxy(
      {},
      {
        get(_target, property) {
          if (typeof property !== 'string' || property === 'then') return undefined
          return async (...args: unknown[]) => {
            calls.push({ method: property, args })
            return `result:${property}`
          }
        }
      }
    ) as unknown as FlowTaskCore['mobile']
    const client = createMobileCoreClient({ mobile })
    const invocations: Array<[string, () => Promise<unknown>]> = [
      ['createTask', () => client.createTask(ACTOR, { title: '测试任务' }, KEY)],
      ['updateTask', () => client.updateTask(ACTOR, 'task-1', { expectedRevision: 1, title: '更新' })],
      [
        'reportTaskProgress',
        () =>
          client.reportTaskProgress(
            ACTOR,
            'task-1',
            { expectedRevision: 2, percent: 20, note: '进度' },
            KEY
          )
      ],
      [
        'createIssue',
        () =>
          client.createIssue(
            ACTOR,
            { taskId: 'task-1', expectedTaskRevision: 3, title: '问题' },
            KEY
          )
      ],
      [
        'createEvidence',
        () =>
          client.createEvidence(
            ACTOR,
            'task-1',
            { expectedTaskRevision: 3, kind: 'note', title: '证据', content: '内容' },
            KEY
          )
      ],
      ['getDashboard', () => client.getDashboard(['dashboard:read'])],
      ['getAttention', () => client.getAttention(['dashboard:read'], { limit: 20 })],
      ['getActivities', () => client.getActivities(['activity:read'], { limit: 20 })],
      ['listTasks', () => client.listTasks(['tasks:read'], { limit: 20 })],
      ['getTaskTree', () => client.getTaskTree(['tasks:read'], { maxDepth: 3 })],
      ['getTaskDetail', () => client.getTaskDetail(['tasks:read'], 'task-1')],
      ['listIssues', () => client.listIssues(['issues:read'], { limit: 20 })],
      ['getIssueDetail', () => client.getIssueDetail(['issues:read'], 'issue-1')],
      ['listEvidence', () => client.listEvidence(['evidence:read'], 'task-1', { limit: 20 })],
      ['listGitCommits', () => client.listGitCommits(['evidence:read'], 'task-1', { limit: 50 })],
      ['listCognitiveSessions', () => client.listCognitiveSessions(['runs:read'], { limit: 20 })],
      [
        'getCognitiveSessionDetail',
        () => client.getCognitiveSessionDetail(['runs:read'], 'session-1')
      ],
      [
        'listCognitiveCycles',
        () => client.listCognitiveCycles(['runs:read'], 'session-1', { limit: 20 })
      ],
      ['getTaskDeliveryGate', () => client.getTaskDeliveryGate(['gates:read'], 'task-1')],
      [
        'listDeliveryGateRuns',
        () => client.listDeliveryGateRuns(['gates:read'], 'task-1', { limit: 20 })
      ],
      ['getDeliveryGateRunDetail', () => client.getDeliveryGateRunDetail(['gates:read'], 'run-1')],
      ['listAudit', () => client.listAudit(['audit:read'], { limit: 20 })],
      ['getAuditDetail', () => client.getAuditDetail(['audit:read'], 'audit-1')]
    ]

    for (const [method, invoke] of invocations) {
      await expect(invoke()).resolves.toBe(`result:${method}`)
    }
    expect(calls.map((call) => call.method)).toEqual(invocations.map(([method]) => method))
    expect(calls).toHaveLength(23)
    expect(calls[0]).toEqual({ method: 'createTask', args: [ACTOR, { title: '测试任务' }, KEY] })
    expect(calls[1]).toEqual({
      method: 'updateTask',
      args: [ACTOR, 'task-1', { expectedRevision: 1, title: '更新' }]
    })
    expect(calls.find((call) => call.method === 'getDashboard')?.args).toEqual([
      ['dashboard:read']
    ])
    expect(calls.find((call) => call.method === 'createEvidence')?.args).toEqual([
      ACTOR,
      'task-1',
      { expectedTaskRevision: 3, kind: 'note', title: '证据', content: '内容' },
      KEY
    ])
    expect(Object.keys(client)).toHaveLength(23)
  })

  it('把后台 RPC 超时与未运行转为受控错误，业务错误和其他内部错误保持原样', async () => {
    const timeout = { code: 'INTERNAL_ERROR', message: '操作等待后台响应超时，请稍后重试' }
    const unavailable = { code: 'INTERNAL_ERROR', message: 'FlowTask 后台服务未运行，请稍后重试' }
    const conflict = { code: 'REVISION_CONFLICT', message: '内部修订冲突', details: { currentRevision: 4 } }
    const otherInternal = { code: 'INTERNAL_ERROR', message: '内核发生未归类故障' }

    const clientFor = (failure: unknown) =>
      createMobileCoreClient({
        mobile: {
          getDashboard: () => {
            throw failure
          }
        } as unknown as FlowTaskCore['mobile']
      })

    await expect(clientFor(timeout).getDashboard([])).rejects.toBeInstanceOf(
      MobileCoreTimeoutError
    )
    await expect(clientFor(unavailable).getDashboard([])).rejects.toBeInstanceOf(
      MobileCoreUnavailableError
    )
    await expect(clientFor(conflict).getDashboard([])).rejects.toBe(conflict)
    await expect(clientFor(otherInternal).getDashboard([])).rejects.toBe(otherInternal)
  })
})
