import { describe, expect, it } from 'vitest'
import { parseBackendTestFaults } from '../backend-test-faults'

describe('后端启动故障注入解析', () => {
  it('保留不同代各自的退出与延迟配置', () => {
    const parsed = parseBackendTestFaults(
      JSON.stringify([
        { generation: 1, exitAfterMs: 150, exitCode: 17 },
        { generation: 2, delayCoreMs: 30_000 }
      ])
    )
    expect(parsed).toEqual([
      { generation: 1, exitAfterMs: 150, exitCode: 17 },
      { generation: 2, delayCoreMs: 30_000 }
    ])
  })

  it('非法或越界配置整体忽略，避免测试环境意外产生不稳定启动', () => {
    expect(parseBackendTestFaults('not-json')).toBeUndefined()
    expect(parseBackendTestFaults(JSON.stringify([{ generation: 0, delayCoreMs: 1 }]))).toBeUndefined()
    expect(
      parseBackendTestFaults(JSON.stringify([{ generation: 1, delayCoreMs: 1_000_000 }]))
    ).toBeUndefined()
  })
})
