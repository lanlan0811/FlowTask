/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.1/island')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-island-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-island-userdata-'))

const app = await electron.launch({
  args: [`--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
  cwd: root,
  env: {
    ...process.env,
    FLOWTASK_DATA_DIR: dataDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  }
})

function styleOf(selector) {
  const element = document.querySelector(selector)
  if (!element) return null
  const style = getComputedStyle(element)
  const rect = element.getBoundingClientRect()
  return {
    backgroundImage: style.backgroundImage,
    backgroundColor: style.backgroundColor,
    boxShadow: style.boxShadow,
    borderColor: style.borderColor,
    color: style.color,
    transitionProperty: style.transitionProperty,
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
}

try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.ft-app')), { timeout: 60_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920))
  await page.waitForTimeout(500)

  const seed = await page.evaluate(async () => {
    const task = await window.flowtask.tasks.create({ title: '孤岛隔离主界面基线' })
    const storm = await window.flowtask.brainstorm.create({
      title: '孤岛隔离回归风暴',
      seedIdea: '用于计算样式回归'
    })
    return { taskId: task.id, stormId: storm.brainstorm.id }
  })
  await page.waitForTimeout(400)
  const mainBefore = await page.evaluate(() => {
    const el = document.querySelector('.ft-app .ft-card')
    if (!el) return null
    return {
      backgroundImage: getComputedStyle(el).backgroundImage,
      boxShadow: getComputedStyle(el).boxShadow
    }
  })
  await page.evaluate((stormId) => {
    window.location.hash = `#/brainstorms/${stormId}`
  }, seed.stormId)
  await page.waitForFunction(
    () => Boolean(document.querySelector('.ft-appearance-island .ts-btn--secondary')),
    { timeout: 30_000 }
  )
  await page.waitForTimeout(500)

  const light = await page.evaluate(styleOf, '.ft-appearance-island .ts-btn--secondary')
  const ghost = await page.evaluate(styleOf, '.ft-appearance-island .ts-btn--ghost')
  const primary = await page.evaluate(styleOf, '.ft-appearance-island .ts-btn--primary')
  const counts = await page.evaluate(() => ({
    secondary: document.querySelectorAll('.ft-appearance-island .ts-btn--secondary').length,
    ghost: document.querySelectorAll('.ft-appearance-island .ts-btn--ghost').length,
    primary: document.querySelectorAll('.ft-appearance-island .ts-btn--primary').length,
    inputs: document.querySelectorAll('.ft-appearance-island .ts-input').length
  }))
  const inputProbe = await page.evaluate(() => {
    const island = document.querySelector('.ft-appearance-island')
    const probe = document.createElement('input')
    probe.className = 'ts-input'
    probe.setAttribute('data-island-probe', 'true')
    probe.value = 'probe'
    island?.appendChild(probe)
    const style = probe ? getComputedStyle(probe) : null
    const result = style
      ? { backgroundImage: style.backgroundImage, boxShadow: style.boxShadow, backgroundColor: style.backgroundColor }
      : null
    probe.remove()
    return result
  })

  await page.screenshot({ path: path.join(out, 'island-light.png') })

  // 深色下再测一遍：液态增强的规则不得因主题不同而回流到孤岛。
  await page.evaluate(async () => {
    await window.flowtask.settings.updatePreferences({ theme: 'dark', colorPalette: 'violet' })
  })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', { timeout: 10_000 })
  await page.waitForTimeout(300)
  const darkSecondary = await page.evaluate(styleOf, '.ft-appearance-island .ts-btn--secondary')
  const darkGhost = await page.evaluate(styleOf, '.ft-appearance-island .ts-btn--ghost')
  await page.screenshot({ path: path.join(out, 'island-dark.png') })

  // 空/错误状态使用岛内 .ft-card（v2.6.0 泄漏时的真实命中点）。
  await page.evaluate(() => {
    window.location.hash = '#/brainstorms/00000000-0000-4000-8000-000000000000'
  })
  await page.waitForFunction(
    () => Boolean(document.querySelector('.ft-appearance-island .ft-card')),
    { timeout: 15_000 }
  )
  await page.waitForTimeout(300)
  const errorCard = await page.evaluate(styleOf, '.ft-appearance-island .ft-card')
  await page.screenshot({ path: path.join(out, 'island-error-card-dark.png') })

  const failures = []
  const noLiquid = (name, style) => {
    if (!style) {
      failures.push(`${name}-missing`)
      return
    }
    if (style.backgroundImage !== 'none') failures.push(`${name}-background-image`)
    if (name !== 'card' && style.boxShadow !== 'none') failures.push(`${name}-box-shadow`)
    if (name !== 'card' && style.transitionProperty.includes('transform')) failures.push(`${name}-transition`)
  }
  noLiquid('secondary', light)
  noLiquid('ghost', ghost)
  noLiquid('primary', primary)
  noLiquid('dark-secondary', darkSecondary)
  noLiquid('dark-ghost', darkGhost)
  if (!errorCard) failures.push('error-card-missing')
  else {
    if (errorCard.backgroundImage !== 'none') failures.push('error-card-background-image')
    if (errorCard.boxShadow.includes('inset')) failures.push('error-card-liquid-shadow')
  }
  if (inputProbe?.backgroundImage !== 'none') failures.push('input-probe-background-image')
  if (!mainBefore || !mainBefore.backgroundImage.includes('linear-gradient')) {
    failures.push('main-liquid-regressed')
  }
  if (counts.secondary === 0 || counts.ghost === 0) failures.push('island-controls-missing')

  const report = {
    capturedAt: new Date().toISOString(),
    expected: 'island controls keep their pre-liquid solid style; main app card keeps liquid gradient',
    counts,
    mainBefore,
    light: { secondary: light, ghost, primary },
    dark: { secondary: darkSecondary, ghost: darkGhost },
    errorCard,
    inputProbe,
    failures
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (failures.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
