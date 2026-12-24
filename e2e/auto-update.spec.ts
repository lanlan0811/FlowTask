import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

const UPDATE_VERSION = '9.9.9'
const INSTALLER_NAME = `FlowTask-${UPDATE_VERSION}-x64.exe`
const CHECKSUM_NAME = `${INSTALLER_NAME}.sha256`
const INSTALLER_BYTES = Buffer.from(`MZ-flowtask-e2e-updater-${UPDATE_VERSION}-`.repeat(256))
const INSTALLER_SHA256 = createHash('sha256').update(INSTALLER_BYTES).digest('hex')
const CHECKSUM_CONTENT = `${INSTALLER_SHA256}  ${INSTALLER_NAME}\n`
const RELEASE_NOTES = [
  `# 简程 FlowTask v${UPDATE_VERSION}`,
  '',
  '## 本次更新',
  '',
  '- 自动更新 E2E 完整更新日志开头标记',
  '',
  '> 更新日志来自该版本 Release 的完整内容',
  '',
  '```text',
  'release-body-tail-marker',
  '```',
  '',
  '<script>window.__updaterXss = "script"</script>',
  '',
  '<img src="x" onerror="window.__updaterXss = \'img\'">'
].join('\n')

interface MockUpdater {
  apiBase: string
  requests: string[]
  close: () => Promise<void>
}

async function startMockUpdater(options: {
  githubStatus: number
  gitcodeStatus: number
  gitcodeVersion?: string
}): Promise<MockUpdater> {
  const requests: string[] = []
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(`${request.method ?? 'GET'} ${url.pathname}`)
    if (url.pathname === '/github/releases') {
      response.statusCode = options.githubStatus
      response.setHeader('content-type', 'application/json')
      response.end(
        options.githubStatus === 200
          ? JSON.stringify([])
          : JSON.stringify({ message: 'GitHub unavailable for e2e' })
      )
      return
    }
    if (url.pathname === '/gitcode/releases') {
      if (options.gitcodeStatus !== 200) {
        response.statusCode = options.gitcodeStatus
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ message: 'GitCode unavailable for e2e' }))
        return
      }
      const version = options.gitcodeVersion ?? UPDATE_VERSION
      const installerName = `FlowTask-${version}-x64.exe`
      const installerUrl = `${apiBase}/lan0811/flowtask/releases/download/v${version}/${installerName}`
      const payload = [
        {
          tag_name: `v${version}`,
          target_commitish: 'main',
          prerelease: false,
          release_status: 'latest',
          name: `简程 FlowTask v${version}`,
          body: RELEASE_NOTES,
          created_at: '2026-12-20T00:00:00Z',
          assets: [
            {
              browser_download_url: `${apiBase}/lan0811/flowtask/archive/refs/heads/v${version}.zip`,
              name: `v${version}.zip`,
              type: 'source'
            },
            {
              browser_download_url: installerUrl,
              name: installerName,
              type: 'attach',
              id: 1,
              size: INSTALLER_BYTES.length,
              digest: `sha256:${INSTALLER_SHA256}`
            },
            {
              browser_download_url: `${installerUrl}.sha256`,
              name: `${installerName}.sha256`,
              type: 'attach',
              id: 2,
              size: Buffer.byteLength(CHECKSUM_CONTENT),
              digest: `sha256:${createHash('sha256').update(CHECKSUM_CONTENT).digest('hex')}`
            }
          ]
        }
      ]
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify(payload))
      return
    }
    if (url.pathname === `/lan0811/flowtask/releases/download/v${UPDATE_VERSION}/${CHECKSUM_NAME}`) {
      response.setHeader('content-type', 'text/plain')
      response.end(CHECKSUM_CONTENT)
      return
    }
    if (url.pathname === `/lan0811/flowtask/releases/download/v${UPDATE_VERSION}/${INSTALLER_NAME}`) {
      response.setHeader('content-type', 'application/octet-stream')
      response.setHeader('content-length', String(INSTALLER_BYTES.length))
      response.end(INSTALLER_BYTES)
      return
    }
    response.statusCode = 404
    response.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('模拟更新源启动失败')
  const apiBase = `http://127.0.0.1:${address.port}`
  return {
    apiBase,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
  }
}

test('自动更新：双源网络探测、完整更新日志弹窗、下载校验与启动安装向导', async () => {
  const mock = await startMockUpdater({ githubStatus: 503, gitcodeStatus: 200 })
  const installMarker = path.join(
    os.tmpdir(),
    `flowtask-e2e-update-install-${process.pid}-${Date.now()}.txt`
  )
  const context = await launchApp({
    env: {
      FLOWTASK_UPDATER_GITHUB_API: `${mock.apiBase}/github/releases?per_page=100`,
      FLOWTASK_UPDATER_GITCODE_API: `${mock.apiBase}/gitcode/releases?per_page=100&direction=desc`,
      FLOWTASK_UPDATER_TEST_INSTALL_MARKER: installMarker
    }
  })
  const { page } = context
  try {
    await page.getByTestId('nav-settings').click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await page.getByRole('tab', { name: '自动更新' }).click()

    // 偏好持久化：关闭/开启自动检查、切换更新源，兼容旧字段
    const autoCheck = page.getByTestId('update-auto-check')
    await expect(autoCheck).toHaveAttribute('data-state', 'checked')
    await autoCheck.click()
    await expect(page.getByText('偏好已更新').first()).toBeVisible()
    const readConfig = () =>
      JSON.parse(fs.readFileSync(path.join(context.dataDir, 'config.json'), 'utf8')) as {
        preferences: Record<string, unknown>
      }
    expect(readConfig().preferences.autoCheckUpdates).toBe(false)
    await autoCheck.click()
    await expect.poll(() => readConfig().preferences.autoCheckUpdates).toBe(true)

    await page.getByTestId('update-source-select').click()
    await page.getByRole('option', { name: 'GitHub（境外源）' }).click()
    await expect.poll(() => readConfig().preferences.updateSource).toBe('github')
    await page.getByTestId('update-source-select').click()
    await page.getByRole('option', { name: '自动检测（推荐）' }).click()
    await expect.poll(() => readConfig().preferences.updateSource).toBe('auto')

    // 手动检查更新：GitHub 不可达，GitCode 可达且提供更高版本
    await page.getByTestId('update-check-button').click()
    await expect(page.getByTestId('update-dialog')).toBeVisible()
    await expect(page.getByTestId('update-version')).toHaveText(`v${UPDATE_VERSION}`)

    // 更新日志是该版本 Release 完整内容，并且会被清理危险 HTML
    const notes = page.getByTestId('update-notes')
    await expect(notes.getByRole('heading', { name: `简程 FlowTask v${UPDATE_VERSION}` })).toBeVisible()
    await expect(notes.getByText('自动更新 E2E 完整更新日志开头标记')).toBeVisible()
    await expect(notes.getByText('更新日志来自该版本 Release 的完整内容')).toBeVisible()
    await expect(notes.getByText('release-body-tail-marker')).toBeVisible()
    expect(await notes.locator('script').count()).toBe(0)
    expect(
      await page.evaluate(
        () => (window as unknown as { __updaterXss?: string }).__updaterXss ?? null
      )
    ).toBeNull()

    // 稍后提醒关闭弹窗，设置页展示网络探测结果并可重新打开更新弹窗
    await page.getByTestId('update-later-button').click()
    await expect(page.getByTestId('update-dialog')).toHaveCount(0)
    const probes = page.getByTestId('updater-probes')
    await expect(probes.getByText('GitHub：不可用')).toBeVisible()
    await expect(probes.getByText(/GitCode：可用 \d+ ms/)).toBeVisible()
    await expect(page.getByTestId('updater-status')).toContainText(`发现新版本 v${UPDATE_VERSION}`)
    await page.getByTestId('updater-open-dialog').click()
    await expect(page.getByTestId('update-dialog')).toBeVisible()

    // 下载并校验 SHA-256
    await page.getByTestId('update-download-button').click()
    await expect(page.getByTestId('update-verified')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('update-install-button')).toBeVisible()
    await expect(page.getByTestId('update-error')).toHaveCount(0)

    // 退出并安装：E2E 通过环境变量拦截真实安装器启动，只记录启动路径
    await page.getByTestId('update-install-button').click()
    await expect.poll(() => fs.existsSync(installMarker), { timeout: 15_000 }).toBe(true)
    const expectedInstallerPath = path.join(
      context.userDataDir,
      'updates',
      INSTALLER_NAME
    )
    expect(fs.readFileSync(installMarker, 'utf8')).toBe(expectedInstallerPath)
    expect(fs.readFileSync(expectedInstallerPath)).toEqual(INSTALLER_BYTES)
    await expect(page.getByTestId('update-installing')).toBeVisible()
    expect(mock.requests).toContain('GET /github/releases')
    expect(mock.requests).toContain('GET /gitcode/releases')
    expect(mock.requests).toContain(
      `GET /lan0811/flowtask/releases/download/v${UPDATE_VERSION}/${INSTALLER_NAME}`
    )
    expect(context.consoleErrors).toEqual([])
  } finally {
    fs.rmSync(installMarker, { force: true })
    await context.close()
    await mock.close()
  }
})
