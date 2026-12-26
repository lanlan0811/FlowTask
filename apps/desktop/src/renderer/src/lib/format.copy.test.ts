// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './format'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('桌面复制错误回退', () => {
  it('优先经 preload 的主进程剪贴板写入，并返回真实结果', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    window.flowtask = {
      clipboard: { writeText }
    } as unknown as typeof window.flowtask
    await expect(copyText('令牌值')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith({ text: '令牌值' })
  })

  it('主进程剪贴板失败返回 false 且空文本不触碰剪贴板', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    window.flowtask = {
      clipboard: { writeText }
    } as unknown as typeof window.flowtask
    await expect(copyText('令牌值')).resolves.toBe(false)
    await expect(copyText('')).resolves.toBe(false)
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it('无 preload 桥时回退到 navigator.clipboard', async () => {
    window.flowtask = {} as unknown as typeof window.flowtask
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    await expect(copyText('回退文本')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('回退文本')
  })
})
