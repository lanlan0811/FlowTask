import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('后台状态 API 就绪，单实例心跳属于当前主进程', async () => {
  const context = await launchApp()
  try {
    const page = context.page
    await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
    await expect(page.getByTestId('backend-gate')).toHaveCount(0)
    const status = await page.evaluate(() => window.flowtask.backend.status({}))
    expect(status.phase).toBe('ready')
    expect(status.attempt).toBe(0)
    expect(status.maxAttempts).toBeGreaterThan(0)
    expect(status.lastError).toBeNull()

    const heartbeat = JSON.parse(
      fs.readFileSync(path.join(context.dataDir, 'instance-heartbeat.json'), 'utf8')
    ) as { pid: number; updatedAt: number }
    const mainPid = await context.app.evaluate(() => process.pid)
    expect(heartbeat.pid).toBe(mainPid)
    expect(Date.now() - heartbeat.updatedAt).toBeLessThan(10_000)
  } finally {
    await context.close()
  }
})

test('后台初始化失败显示统一错误与重试，修复数据库后可恢复', async () => {
  const root = process.cwd()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-bad-db-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-bad-db-userdata-'))
  fs.writeFileSync(path.join(dataDir, 'flowtask-v2.db'), 'not a sqlite database')
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page
      .getByTestId('backend-gate')
      .waitFor({ timeout: 30_000 })
    await expect(page.getByTestId('backend-gate')).toHaveAttribute('data-phase', 'failed')
    await expect(page.getByTestId('backend-gate-detail')).toContainText('后台初始化失败')
    await expect(page.getByTestId('backend-gate-retry')).toBeVisible()

    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(path.join(dataDir, `flowtask-v2.db${suffix}`), { force: true })
    }
    await page.getByTestId('backend-gate-retry').click()
    await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
    await page.getByTestId('task-tree').getByText('还没有任务').waitFor()
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
