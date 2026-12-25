import { describe, expect, it } from 'vitest'
import { importWithRetry } from '../../renderer/src/lib/lazy-route'

describe('路由懒加载重试', () => {
  it('首次导入失败后重试并成功', async () => {
    let attempts = 0
    const value = await importWithRetry(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('chunk load failed')
      return 'loaded'
    }, 0)
    expect(value).toBe('loaded')
    expect(attempts).toBe(2)
  })

  it('两次都失败时抛出首次错误', async () => {
    let attempts = 0
    await expect(
      importWithRetry(async () => {
        attempts += 1
        throw new Error(attempts === 1 ? 'first' : 'second')
      }, 0)
    ).rejects.toThrow('first')
    expect(attempts).toBe(2)
  })
})
