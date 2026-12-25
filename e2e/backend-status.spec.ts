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

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

test('一次退出后的慢恢复不会被单个调用等待超时误判为全局失败', async () => {
  const root = process.cwd()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-slow-recovery-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-slow-recovery-userdata-'))
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([
        { generation: 1, exitAfterMs: 150, exitCode: 17 },
        { generation: 2, delayCoreMs: 30_000 }
      ])
    }
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.getByTestId('backend-gate').waitFor({ timeout: 30_000 })
    // waitForFunction 的页面谓词必须同步；异步谓词返回的 Promise 永远为真。
    // 在 Node 侧轮询真实的异步 status 调用，才能等到指定的那一次恢复状态。
    await expect
      .poll(
        async () => {
          const status = await page.evaluate(() => window.flowtask.backend.status({}))
          return status.attempt === 1 && status.phase === 'starting-core'
        },
        { timeout: 20_000 }
      )
      .toBe(true)

    // This request reaches its own 20-second wait limit during the slow
    // recovery. It must fail only itself, not rewrite the shared backend state.
    const callResult = await page.evaluate(async () => {
      try {
        await window.flowtask.tasks.list({})
        return 'ok'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })
    const afterWaitTimeout = await page.evaluate(() => window.flowtask.backend.status({}))
    const runtimeLogPath = path.join(dataDir, 'logs', 'backend-runtime.log')
    const runtimeLog = fs.existsSync(runtimeLogPath) ? fs.readFileSync(runtimeLogPath, 'utf8') : ''
    const diagnostics = `callResult=${callResult}\nstatus=${JSON.stringify(afterWaitTimeout)}\n${runtimeLog}`
    expect(callResult, diagnostics).toContain('启动超时')
    expect(afterWaitTimeout.phase).not.toBe('failed')
    expect(afterWaitTimeout.phase).not.toBe('blocked')
    expect(afterWaitTimeout.attempt).toBe(1)
    expect(afterWaitTimeout.lastError).toBeNull()
    await expect(page.getByTestId('backend-gate')).not.toHaveAttribute('data-phase', 'failed')

    await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
    const ready = await page.evaluate(() => window.flowtask.backend.status({}))
    expect(ready).toMatchObject({ phase: 'ready', generation: 2 })
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('旧后台不响应关闭时并发重试只安全回收一次并只创建一个新后台', async () => {
  const root = process.cwd()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-retry-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-retry-userdata-'))
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([
        { generation: 1, delayCoreMs: 60_000, ignoreShutdownMs: 60_000 }
      ])
    }
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.getByTestId('backend-gate').waitFor({ timeout: 30_000 })
    await expect
      .poll(
        async () => {
          const status = await page.evaluate(() => window.flowtask.backend.status({}))
          return status.phase === 'starting-core' && typeof status.pid === 'number'
        },
        { timeout: 20_000 }
      )
      .toBe(true)
    const oldStatus = await page.evaluate(() => window.flowtask.backend.status({}))
    expect(oldStatus.generation).toBe(1)
    expect(oldStatus.pid).not.toBeNull()
    expect(processIsAlive(oldStatus.pid!)).toBe(true)

    const statuses = await page.evaluate(async () => {
      return await Promise.all([
        window.flowtask.backend.retry({}),
        window.flowtask.backend.retry({})
      ])
    })
    expect(statuses[0].generation).toBe(2)
    expect(statuses[1].generation).toBe(2)
    expect(statuses[0].phase).not.toBe('blocked')

    await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
    const ready = await page.evaluate(() => window.flowtask.backend.status({}))
    expect(ready).toMatchObject({ phase: 'ready', generation: 2 })
    expect(ready.pid).not.toBe(oldStatus.pid)
    expect(processIsAlive(oldStatus.pid!)).toBe(false)

    const logPath = path.join(dataDir, 'logs', 'backend-runtime.log')
    const entries = fs
      .readFileSync(logPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as { event?: string; generation?: number })
    const spawns = entries.filter((entry) => entry.event === 'backend.spawn')
    expect(spawns.filter((entry) => entry.generation === 2)).toHaveLength(1)
    expect(spawns.some((entry) => (entry.generation ?? 0) > 2)).toBe(false)
    expect(
      entries.some((entry) => entry.event === 'backend.force_kill' && entry.generation === 1)
    ).toBe(true)
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
