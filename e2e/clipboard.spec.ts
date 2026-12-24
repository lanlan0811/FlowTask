import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('桌面剪贴板：设置令牌与 MCP 配置复制均通过主进程写入', async () => {
  const context = await launchApp()
  const previousClipboard = await context.app.evaluate(({ clipboard }) => clipboard.readText())
  try {
    const { page } = context
    await page.evaluate(() => {
      window.location.hash = '#/settings'
    })
    await expect(page.getByRole('heading', { name: '设置', exact: true }).first()).toBeVisible()
    await page.getByRole('tab', { name: 'API 令牌' }).click()
    await page.getByRole('button', { name: '复制令牌', exact: true }).click()
    await expect(page.getByText('令牌已复制', { exact: true })).toBeVisible()
    expect(await context.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(context.token)

    await page.evaluate(() => {
      window.location.hash = '#/mcp'
    })
    await expect(
      page.getByRole('heading', { name: 'MCP 配置', exact: true }).first()
    ).toBeVisible()
    const config = await page.locator('.ft-code').first().innerText()
    await page.getByRole('button', { name: '复制配置', exact: true }).first().click()
    await expect(page.getByText('stdio 配置已复制', { exact: true })).toBeVisible()
    expect((await context.app.evaluate(({ clipboard }) => clipboard.readText())).trim()).toBe(
      config.trim()
    )
    await expect(page.getByText('复制失败，请重试', { exact: true })).toHaveCount(0)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.app
      .evaluate(
        ({ clipboard }, previous) => {
          if (previous) clipboard.writeText(previous)
          else clipboard.clear()
        },
        previousClipboard
      )
      .catch(() => undefined)
    await context.close()
  }
})
