import { describe, expect, it } from 'vitest'
import { DEFAULT_COGNITIVE_POLICY } from '@flowtask/contracts'
import { describeCognitivePolicy } from './cognitive-policy'

describe('认知策略默认文案', () => {
  it('从共享默认策略生成，界面不硬编码重试次数', () => {
    expect(DEFAULT_COGNITIVE_POLICY.maxRetriesPerTask).toBe(5)
    expect(describeCognitivePolicy()).toBe(
      '每任务最多重试 5 次，退避基数 60 秒，停滞阈值 15 分钟，最多 1000 个认知周期。'
    )
  })

  it('传入自定义策略时按实际数值生成文案', () => {
    expect(
      describeCognitivePolicy({
        ...DEFAULT_COGNITIVE_POLICY,
        maxRetriesPerTask: 2,
        retryBaseDelayMs: 30_000,
        stallThresholdMs: 120_000,
        maxCyclesPerSession: 7
      })
    ).toBe('每任务最多重试 2 次，退避基数 30 秒，停滞阈值 2 分钟，最多 7 个认知周期。')
  })
})
