/* global document, HTMLInputElement */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { _electron as electron } from '@playwright/test'

const exe = path.resolve('apps/desktop/release/win-unpacked', '简程 FlowTask.exe')
if (!fs.existsSync(exe)) throw new Error(`找不到打包态可执行文件：${exe}`)
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-pkg-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-pkg-userdata-'))
const out = path.resolve('.dsh/evidence/v2.6.0/packaged-autostart.json')
fs.mkdirSync(path.dirname(out), { recursive: true })
const report = { exe, checks: [] }
let current = null

function runKeyLines() {
  try {
    return execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'],
      { encoding: 'utf8', windowsHide: true }
    )
      .split(/\r?\n/)
      .filter((line) => /flowtask|简程/i.test(line))
  } catch {
    return []
  }
}

function launch(extraArgs = []) {
  return electron.launch({
    executablePath: exe,
    args: ['--disable-gpu', ...extraArgs, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
}

function loginState(app) {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getLoginItemSettings({
      path: process.execPath,
      args: ['--flowtask-autostart']
    })
  )
}

async function openAutoStartSettings(page) {
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
  await page.getByTestId('nav-settings').click()
  await page.getByRole('tab', { name: '通知与托盘' }).click()
  return page.getByTestId('autostart-switch')
}

try {
  current = await launch()
  const firstPage = await current.firstWindow({ timeout: 60_000 })
  const toggle = await openAutoStartSettings(firstPage)
  await toggle.waitFor({ state: 'visible' })
  if (await toggle.isChecked()) throw new Error('全新数据目录中开机自启动默认应为关闭')
  report.checks.push('fresh-default-off')
  await toggle.click()
  await firstPage.waitForFunction(
    () => {
      const input = document.querySelector('[data-testid="autostart-switch"]')
      return input instanceof HTMLInputElement && input.checked === true
    },
    undefined,
    { timeout: 15_000 }
  )
  const enabled = await loginState(current)
  report.enabledLoginItem = enabled
  report.enabledRunKey = runKeyLines()
  if (!enabled.openAtLogin) throw new Error('安装版开启后系统登录项未生效')
  report.checks.push('real-windows-login-item-enabled')
  await current.close()
  current = null

  current = await launch(['--flowtask-autostart'])
  const hiddenPage = await current.firstWindow({ timeout: 60_000 })
  await hiddenPage.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
  const visible = () =>
    current.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) => window.isVisible())
    )
  if (await visible()) throw new Error('带开机参数启动时不应显示主窗口')
  report.checks.push('autostart-launch-hidden')
  await current.evaluate(({ app }) => {
    app.emit('second-instance', {}, [], process.cwd())
  })
  await hiddenPage.waitForTimeout(500)
  if (!(await visible())) throw new Error('第二实例没有唤出唯一的主窗口')
  report.checks.push('second-instance-shows-window')
  const toggleAfterRestart = await openAutoStartSettings(hiddenPage)
  await toggleAfterRestart.waitFor({ state: 'visible' })
  if (!(await toggleAfterRestart.isChecked())) throw new Error('重启后开机自启动开关没有保持开启')
  await toggleAfterRestart.click()
  await hiddenPage.waitForFunction(
    () => {
      const input = document.querySelector('[data-testid="autostart-switch"]')
      return input instanceof HTMLInputElement && input.checked === false
    },
    undefined,
    { timeout: 15_000 }
  )
  const disabled = await loginState(current)
  report.disabledLoginItem = disabled
  report.disabledRunKey = runKeyLines()
  if (disabled.openAtLogin) throw new Error('关闭后系统登录项仍然存在')
  report.checks.push('real-windows-login-item-disabled')
  await current.close()
  current = null
  report.ok = true
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} finally {
  if (current) {
    await current
      .evaluate(({ app }) => {
        app.setLoginItemSettings({
          openAtLogin: false,
          path: process.execPath,
          args: ['--flowtask-autostart']
        })
      })
      .catch(() => undefined)
    await current.close().catch(() => undefined)
  }
  for (const dir of [dataDir, userDataDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
