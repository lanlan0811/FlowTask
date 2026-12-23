import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

async function waitForFile(filePath: string, timeoutMs = 15_000): Promise<void> {
  const started = Date.now()
  while (!fs.existsSync(filePath)) {
    if (Date.now() - started > timeoutMs) throw new Error(`等待文件超时：${filePath}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

test('接入与配置：DSH 插件安装页、一次性配对与立即撤销', async () => {
  const context = await launchApp()
  const previousClipboard = await context.app.evaluate(({ clipboard }) => clipboard.readText())
  try {
    const { page } = context
    await page.evaluate(() => {
      window.location.hash = '#/dsh-plugin'
    })
    await expect(page.getByRole('heading', { name: 'DSH 插件', exact: true }).first()).toBeVisible()
    await expect(page.getByTestId('nav-dsh-plugin')).toBeVisible()
    await expect(page.getByTestId('dsh-plugin-path')).toContainText('dsh-brainstorm-plugin')
    const pluginDirectory = (await page.getByTestId('dsh-plugin-path').innerText()).trim()
    expect(fs.existsSync(path.join(pluginDirectory, 'package.json'))).toBe(true)

    const discoveryPath = path.join(context.dataDir, 'canvas-bridge.json')
    await waitForFile(discoveryPath)
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf8')) as {
      port: number
      protocolVersion: number
    }
    const bridgeBase = `http://127.0.0.1:${discovery.port}`

    await page.getByTestId('dsh-generate-code').click()
    const code = (await page.getByTestId('dsh-pairing-code').innerText()).trim()
    expect(code.length).toBeGreaterThan(10)
    await expect(page.getByTestId('dsh-pairing-code')).not.toHaveText('已过期')
    await page.getByRole('button', { name: '复制配对码', exact: true }).click()
    await expect(page.getByText('配对码已复制', { exact: true })).toBeVisible()
    expect(await context.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(code)
    await expect(page.getByText('复制失败，请重试', { exact: true })).toHaveCount(0)

    const pair = await fetch(`${bridgeBase}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'E2E DSH 客户端' })
    })
    expect(pair.status).toBe(200)
    const pairPayload = (await pair.json()) as {
      ok: true
      data: { credential: string; clientId: string }
    }
    expect(pairPayload.ok).toBe(true)

    const clientRow = page.getByTestId('dsh-client-row').filter({ hasText: 'E2E DSH 客户端' })
    await expect(clientRow).toBeVisible({ timeout: 10_000 })
    await expect(clientRow).toContainText('尚未连接')

    page.once('dialog', (dialog) => void dialog.accept())
    await clientRow.getByTestId('dsh-revoke-client').click()
    await expect(page.getByTestId('dsh-no-clients')).toBeVisible({ timeout: 10_000 })

    const revoked = await fetch(`${bridgeBase}/v1/query`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${pairPayload.data.credential}`
      },
      body: JSON.stringify({ type: 'brainstorm.list', input: {} })
    })
    expect(revoked.status).toBe(401)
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
