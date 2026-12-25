import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('journey 5：后台恢复、单实例与开机自启动', async () => {
  const normal = await launchApp()
  try {
    await test.step('后台就绪与当前主进程心跳', async () => {
      const page = normal.page
      await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      await expect(page.getByTestId('backend-gate')).toHaveCount(0)
      const status = await page.evaluate(() => window.flowtask.backend.status({}))
      expect(status.phase).toBe('ready')
      expect(status.attempt).toBe(0)
      expect(status.lastError).toBeNull()
      const heartbeat = JSON.parse(
        fs.readFileSync(path.join(normal.dataDir, 'instance-heartbeat.json'), 'utf8')
      ) as { pid: number; updatedAt: number }
      const mainPid = await normal.app.evaluate(() => process.pid)
      expect(heartbeat.pid).toBe(mainPid)
      expect(Date.now() - heartbeat.updatedAt).toBeLessThan(10_000)
    })
  } finally {
    await normal.close()
  }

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
    await test.step('后台初始化失败后修复数据库并重试恢复', async () => {
      const page = await app.firstWindow({ timeout: 60_000 })
      await page.getByTestId('backend-gate').waitFor({ timeout: 30_000 })
      await expect(page.getByTestId('backend-gate')).toHaveAttribute('data-phase', 'failed')
      await expect(page.getByTestId('backend-gate-detail')).toContainText('后台初始化失败')
      await expect(page.getByTestId('backend-gate-retry')).toBeVisible()

      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(path.join(dataDir, `flowtask-v2.db${suffix}`), { force: true })
      }
      await page.getByTestId('backend-gate-retry').click()
      await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      await page.getByTestId('task-tree').getByText('还没有任务').waitFor()
    })
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
