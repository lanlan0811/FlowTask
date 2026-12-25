import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('窗口隐藏时卸载壁纸，重新显示后恢复', async () => {
  const context = await launchApp()
  try {
    const { page } = context
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'light' }))
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(1, { timeout: 20_000 })

    await context.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.hide()
    })
    // Electron 隐藏窗口不会改变 document.visibilityState，主进程会通过
    // IPC_WINDOW_VISIBILITY_CHANNEL 通知渲染层卸载壁纸。
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0, { timeout: 20_000 })

    await context.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.show()
    })
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(1, { timeout: 20_000 })
  } finally {
    await context.close()
  }
})

test('低内存档位缩短查询缓存寿命并暴露迟滞阈值', async () => {
  const context = await launchApp({ env: { FLOWTASK_LOW_MEMORY_TIER: '1' } })
  try {
    const { page } = context
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const client = (
            window as unknown as {
              __flowtaskQueryClient?: {
                getDefaultOptions: () => { queries?: { gcTime?: number } }
              }
            }
          ).__flowtaskQueryClient
          return client?.getDefaultOptions().queries?.gcTime
        })
      )
      .toBe(120_000)
    const status = await page.evaluate(() => window.flowtask.memory.status({}))
    expect(status.lowMemoryTier).toBe(true)
    expect(status.lowThresholdBytes).toBeLessThan(status.thresholdBytes)
    expect(typeof status.hysteresisArmed).toBe('boolean')
  } finally {
    await context.close()
  }
})
