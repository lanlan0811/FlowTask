import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { _electron as electron, expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './app-context'

async function removeFileEventually(filePath: string): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      fs.rmSync(filePath, { force: true })
      return
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
  throw lastError
}

function autostartFlag(filePath: string): boolean | null {
  try {
    return (JSON.parse(fs.readFileSync(filePath, 'utf8')) as { enabled?: boolean }).enabled === true
  } catch {
    return null
  }
}

function launchSecondInstance(
  dataDir: string,
  userDataDir: string,
  extraEnv: Record<string, string>
): Promise<number | null> {
  const executable = path.join(
    process.cwd(),
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
  )
  return new Promise((resolve, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      ...extraEnv
    }
    // 测试运行器可能继承 ELECTRON_RUN_AS_NODE，真正的第二实例必须按 Electron 启动，
    // 否则 electron.exe 会把 --user-data-dir 当 Node 参数报错退出。
    delete childEnv.ELECTRON_RUN_AS_NODE
    const child = spawn(
      executable,
      [
        '--disable-gpu',
        `--user-data-dir=${userDataDir}`,
        path.join(process.cwd(), 'apps', 'desktop')
      ],
      {
        cwd: process.cwd(),
        env: childEnv,
        stdio: 'ignore',
        windowsHide: true
      }
    )
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('第二个 Electron 实例未在 30 秒内退出'))
    }, 30_000)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

test('journey 5：后台恢复、默认关闭的开机自启动与静默托盘启动', async () => {
  const autostartFile = path.join(
    os.tmpdir(),
    `flowtask-e2e-autostart-${process.pid}-${Date.now()}.json`
  )
  const mobileSecurityDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'flowtask-e2e-mobile-security-')
  )
  const revokedDeviceId = 'a0000000-0000-4000-8000-000000000476'
  fs.writeFileSync(
    path.join(mobileSecurityDir, 'devices.json'),
    JSON.stringify({
      version: 1,
      devices: [
        {
          id: revokedDeviceId,
          name: '已撤销测试手机',
          platform: 'android',
          appVersion: '1.0.0',
          permissions: ['device:read', 'device:revoke-self'],
          tokenHash: createHash('sha256').update('e2e-revoked-token').digest('hex'),
          createdAt: '2026-12-28T00:00:00.000Z',
          expiresAt: '2027-03-28T00:00:00.000Z',
          revokedAt: '2026-12-29T00:00:00.000Z',
          lastSeenAt: null
        }
      ]
    })
  )
  const autoEnv = {
    FLOWTASK_AUTOSTART_TEST_FILE: autostartFile,
    FLOWTASK_MOBILE_SECURITY_DIR: mobileSecurityDir
  }
  let first: AppContext | null = null
  let second: AppContext | null = null
  let third: AppContext | null = null
  let dataDir = ''
  let userDataDir = ''
  try {
    first = await launchApp({ keepData: true, env: autoEnv })
    dataDir = first.dataDir
    userDataDir = first.userDataDir
    await test.step('后台就绪、心跳与开机自启动默认关闭', async () => {
      const page = first!.page
      await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      await expect(page.getByTestId('backend-gate')).toHaveCount(0)
      const status = await page.evaluate(() => window.flowtask.backend.status({}))
      expect(status.phase).toBe('ready')
      expect(status.attempt).toBe(0)
      expect(status.lastError).toBeNull()
      const heartbeat = JSON.parse(
        fs.readFileSync(path.join(dataDir, 'instance-heartbeat.json'), 'utf8')
      ) as { pid: number; updatedAt: number }
      const mainPid = await first!.app.evaluate(() => process.pid)
      expect(heartbeat.pid).toBe(mainPid)
      expect(Date.now() - heartbeat.updatedAt).toBeLessThan(10_000)

      await page.getByTestId('nav-settings').click()
      await page.getByRole('tab', { name: '通知与托盘' }).click()
      const toggle = page.getByTestId('autostart-switch')
      await expect(toggle).not.toBeChecked()
      await expect(page.getByTestId('autostart-hint')).toContainText('默认关闭')
      await toggle.click()
      await expect(toggle).toBeChecked()
      await expect
        .poll(() => autostartFlag(autostartFile), { timeout: 15_000 })
        .toBe(true)
      expect(
        JSON.parse(fs.readFileSync(path.join(userDataDir, 'autostart.json'), 'utf8'))
      ).toEqual({ enabled: true })
      await expect(page.getByTestId('autostart-hint')).toContainText('托盘静默启动')

      await page.getByRole('tab', { name: '移动端访问' }).click()
      const mobileSwitch = page.getByTestId('mobile-access-switch')
      await expect(mobileSwitch).not.toBeChecked()
      await expect(page.getByTestId('mobile-access-hint')).toContainText('默认关闭')
      await expect(page.getByTestId('mobile-qr-image')).toHaveCount(0)
      await expect(page.getByTestId('mobile-status-error')).toHaveCount(0)
      const mobileStatus = await page.evaluate(() => window.flowtask.mobile.getStatus({}))
      expect(mobileStatus.gateway.enabled).toBe(false)
      expect(mobileStatus.gateway.running).toBe(false)
      expect(mobileStatus.challenge).toBeNull()
      expect(mobileStatus.pendingRequests).toEqual([])

      await expect(page.getByTestId(`mobile-device-${revokedDeviceId}`)).toBeVisible()
      await page.getByTestId(`mobile-device-delete-${revokedDeviceId}`).click()
      const dialog = await page.getByRole('alertdialog').textContent()
      expect(dialog).toContain('已撤销测试手机')
      expect(dialog).toContain('不会远程擦除手机数据')
      await page.getByRole('button', { name: '确认删除' }).click()
      await expect(page.getByTestId(`mobile-device-${revokedDeviceId}`)).toHaveCount(0)
      await expect(page.getByTestId('mobile-devices-empty')).toBeVisible()
      await expect
        .poll(
          () =>
            (
              JSON.parse(
                fs.readFileSync(path.join(mobileSecurityDir, 'devices.json'), 'utf8')
              ) as { devices: Array<{ id: string }> }
            ).devices
        )
        .toEqual([])
    })
    await first.close()
    first = null

    second = await launchApp({
      dataDir,
      userDataDir,
      keepData: true,
      env: autoEnv,
      extraArgs: ['--flowtask-autostart']
    })
    await test.step('开机参数启动时不显示窗口，第二次启动唤出唯一窗口', async () => {
      const page = second!.page
      await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      const visible = () =>
        second!.app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((window) => window.isVisible())
        )
      await expect.poll(visible).toBe(false)
      const secondInstanceCode = await launchSecondInstance(dataDir, userDataDir, autoEnv)
      expect(secondInstanceCode).toBe(0)
      await expect.poll(visible, { timeout: 15_000 }).toBe(true)
      await expect
        .poll(() =>
          second!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
        )
        .toBe(1)
      await page.getByTestId('nav-settings').click()
      await page.getByRole('tab', { name: '通知与托盘' }).click()
      const toggle = page.getByTestId('autostart-switch')
      await expect(toggle).toBeChecked()
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      await expect
        .poll(() => autostartFlag(autostartFile), { timeout: 15_000 })
        .toBe(false)
      expect(
        JSON.parse(fs.readFileSync(path.join(userDataDir, 'autostart.json'), 'utf8'))
      ).toEqual({ enabled: false })
    })
    await second.close()
    second = null

    third = await launchApp({
      dataDir,
      userDataDir,
      env: autoEnv,
      extraArgs: ['--flowtask-autostart']
    })
    await test.step('关闭后即使带自启动参数也正常显示窗口', async () => {
      await third!.page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      const visible = await third!.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((window) => window.isVisible())
      )
      expect(visible).toBe(true)
      await third!.page.getByTestId('nav-settings').click()
      await third!.page.getByRole('tab', { name: '通知与托盘' }).click()
      await expect(third!.page.getByTestId('autostart-switch')).not.toBeChecked()
      expect(autostartFlag(autostartFile)).toBe(false)
    })
  } finally {
    if (third) await third.close().catch(() => undefined)
    if (second) await second.close().catch(() => undefined)
    if (first) await first.close().catch(() => undefined)
    if (!third && dataDir) fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    if (!third && userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(autostartFile, { force: true })
    fs.rmSync(mobileSecurityDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }

  const root = process.cwd()
  const badDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-bad-db-data-'))
  const badUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-bad-db-userdata-'))
  fs.writeFileSync(path.join(badDataDir, 'flowtask-v2.db'), 'not a sqlite database')
  const app = await electron.launch({
    args: [
      '--disable-gpu',
      `--user-data-dir=${badUserDataDir}`,
      path.join(root, 'apps', 'desktop')
    ],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: badDataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
  try {
    await test.step('后台初始化失败后修复数据库并重试恢复', async () => {
      const page = await app.firstWindow({ timeout: 60_000 })
      await page.getByTestId('backend-gate').waitFor({ timeout: 60_000 })
      await expect(page.getByTestId('backend-gate')).toHaveAttribute('data-phase', 'failed', {
        timeout: 60_000
      })
      await expect(page.getByTestId('backend-gate-detail')).toContainText('后台初始化失败')
      await expect(page.getByTestId('backend-gate-retry')).toBeVisible()

      for (const suffix of ['', '-wal', '-shm']) {
        // Windows 下失败的后台进程可能短暂保留 DB 句柄，等它释放后再重试。
        await removeFileEventually(path.join(badDataDir, `flowtask-v2.db${suffix}`))
      }
      await page.getByTestId('backend-gate-retry').click()
      await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
      await page.getByTestId('task-tree').getByText('还没有任务').waitFor()
    })
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(badDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(badUserDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
