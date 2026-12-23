import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './app-context'

async function openDshPluginPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/dsh-plugin'
  })
  await expect(page.getByRole('heading', { name: 'DSH 插件', exact: true }).first()).toBeVisible({
    timeout: 60_000
  })
}

test('DSH 一键安装：无复制目录，安装中与成功后状态正确', async () => {
  const context = await launchApp({ env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: 'missing' } })
  try {
    const { page } = context
    await openDshPluginPage(page)
    await expect(page.getByTestId('dsh-desktop-version')).toHaveText('DSH 0.3.0-rc.4')
    await expect(page.getByTestId('dsh-plugin-path')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '复制目录', exact: true })).toHaveCount(0)
    const install = page.getByTestId('dsh-install-button')
    await expect(install).toHaveText('一键安装到 DSH')
    await install.click()
    await expect(install).toBeDisabled()
    await expect(install).toContainText('正在安装到 DSH')
    await expect(page.getByTestId('dsh-install-success')).toBeVisible()
    await expect(page.getByTestId('dsh-install-success')).toHaveText('已安装并启用')
    await expect(page.getByTestId('dsh-install-button')).toHaveCount(0)
    await expect(page.getByTestId('dsh-generate-code')).toBeEnabled()
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})

test('DSH 一键安装：旧版更新与损坏修复复用安装路径', async () => {
  for (const [mode, label] of [
    ['outdated', '一键更新到'],
    ['broken', '修复安装']
  ] as const) {
    const context = await launchApp({ env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: mode } })
    try {
      const { page } = context
      await openDshPluginPage(page)
      if (mode === 'outdated') {
        await expect(page.getByTestId('dsh-install-state')).toContainText('当前 DSH 记录的是 0.0.1')
      }
      const install = page.getByTestId('dsh-install-button')
      await expect(install).toContainText(label)
      await install.click()
      await expect(page.getByTestId('dsh-install-success')).toBeVisible()
      expect(context.consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  }
})

test('DSH 插件页：已安装、禁用与不兼容状态不提供重复或强制安装', async () => {
  for (const [mode, text] of [
    ['current', '已安装并启用'],
    ['disabled', '未在 DSH 中启用'],
    ['incompatible', '不满足插件要求']
  ] as const) {
    const context = await launchApp({ env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: mode } })
    try {
      const { page } = context
      await openDshPluginPage(page)
      await expect(page.getByTestId('dsh-install-state')).toContainText(text)
      await expect(page.getByTestId('dsh-install-button')).toHaveCount(0)
      expect(context.consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  }
})

test('DSH 插件页：无法唯一确定目标时不猜测并保留重新检测', async () => {
  for (const [mode, text] of [
    ['not-found', '未检测到可用的 DSH Desktop'],
    ['ambiguous', '检测到多个 DSH Desktop 目标'],
    ['uninitialized', '请先启动一次 DSH Desktop'],
    ['unsupported', '不受支持'],
    ['error', '暂时无法读取 DSH Desktop 状态']
  ] as const) {
    const context = await launchApp({ env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: mode } })
    try {
      const { page } = context
      await openDshPluginPage(page)
      await expect(page.getByTestId('dsh-install-state')).toContainText(text)
      await expect(page.getByTestId('dsh-install-button')).toHaveCount(0)
      await expect(page.getByTestId('dsh-desktop-refresh')).toBeEnabled()
      expect(context.consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  }
})

test('DSH 一键安装：失败显示原因，可重试成功并清除错误', async () => {
  const context = await launchApp({ env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: 'failure-once' } })
  try {
    const { page } = context
    await openDshPluginPage(page)
    const install = page.getByTestId('dsh-install-button')
    await install.click()
    await expect(page.getByTestId('dsh-install-error')).toContainText(
      'DSH 正在处理其他插件操作'
    )
    await expect(install).toBeEnabled()
    await install.click()
    await expect(page.getByTestId('dsh-install-success')).toBeVisible()
    await expect(page.getByTestId('dsh-install-error')).toHaveCount(0)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
