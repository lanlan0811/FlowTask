/* global window, document, getComputedStyle, DOMMatrixReadOnly */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Transformer } from '@napi-rs/image'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.4/startup')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const require = createRequire(import.meta.url)
const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.cjs'))
const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']
const threshold = 4.5

function parseColor(input) {
  const text = input.trim()
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const value = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1]
    return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16))
  }
  const rgb = text.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  const srgb = text.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i)
  if (srgb) return [srgb[1], srgb[2], srgb[3]].map((value) => Math.round(Number(value) * 255))
  throw new Error(`无法解析颜色: ${input}`)
}

function luminance([r, g, b]) {
  const values = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2]
}

function contrast(foreground, background) {
  const a = luminance(parseColor(foreground))
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function medianColor(pixels, width, height, x, y, w, h) {
  const colors = []
  const yEnd = Math.min(height, Math.floor(y + h))
  const xEnd = Math.min(width, Math.floor(x + w))
  for (let yy = Math.max(0, Math.ceil(y)); yy < yEnd; yy += 2) {
    for (let xx = Math.max(0, Math.ceil(x)); xx < xEnd; xx += 2) {
      const index = (yy * width + xx) * 3
      colors.push([pixels[index], pixels[index + 1], pixels[index + 2]])
    }
  }
  if (colors.length === 0) return null
  colors.sort((a, b) => luminance(a) - luminance(b))
  return colors[Math.floor(colors.length / 2)]
}

function seedDataDir(theme, palette, glassEnabled) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-startup-data-'))
  const core = createCore({ dataDir })
  try {
    core.settings.updatePreferences(
      { theme, colorPalette: palette, glassEnabled, glassBlurPx: 16 },
      { source: 'ui', actor: 'v264-startup-audit' }
    )
  } finally {
    core.close()
  }
  return dataDir
}

function startupMetrics() {
  const visible = (element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      rect.width >= 1 &&
      rect.height >= 1
    )
  }
  const controls = [
    ...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"]')
  ].filter(visible)
  const frameElement = document.querySelector('.ft-startup__frame')
  const frame = frameElement?.getBoundingClientRect()
  const backdropCount = [...document.querySelectorAll('*')].filter((element) => {
    const style = getComputedStyle(element)
    const filter = style.backdropFilter || style.webkitBackdropFilter || 'none'
    return filter !== 'none'
  }).length
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    docHorizontalOverflow: Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      document.body.scrollWidth - window.innerWidth
    ),
    frame: frame
      ? {
          left: Math.round(frame.left),
          top: Math.round(frame.top),
          right: Math.round(frame.right),
          bottom: Math.round(frame.bottom),
          width: Math.round(frame.width),
          height: Math.round(frame.height)
        }
      : null,
    frameInsideViewport: frame
      ? frame.left >= -1 &&
        frame.top >= -1 &&
        frame.right <= window.innerWidth + 1 &&
        frame.bottom <= window.innerHeight + 1
      : false,
    frameLayoutWidth: frameElement?.offsetWidth ?? null,
    frameLayoutHeight: frameElement?.offsetHeight ?? null,
    offscreenControls: controls.filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left < -1 || rect.right > window.innerWidth + 1
    }).length,
    backdropCount,
    liquidLayer: document.querySelectorAll('.ft-liquid-layer').length,
    glassPlate: document.querySelectorAll('.ft-glass-plate').length,
    theme: document.documentElement.dataset.theme,
    palette: document.documentElement.dataset.palette,
    glass: document.documentElement.dataset.glass,
    phase: document.querySelector('[data-testid="backend-gate"]')?.getAttribute('data-phase')
  }
}

const candidates = [
  ['品牌标题', '.ft-startup__brandline strong', '.ft-startup__brand'],
  ['品牌副标', '.ft-startup__brandline small', '.ft-startup__brand'],
  ['主标语', '.ft-startup__pitch p', '.ft-startup__brand'],
  ['品牌标签', '.ft-startup__eyebrow', '.ft-startup__brand'],
  ['主标题', '.ft-startup__title h1', '.ft-startup__panel'],
  ['阶段标题', '.ft-startup__phase', '.ft-startup__panel'],
  ['阶段详情', '.ft-startup__detail', '.ft-startup__panel'],
  ['步骤标题', '.ft-startup__stepcopy strong', '.ft-startup__step'],
  ['步骤说明', '.ft-startup__stepcopy small', '.ft-startup__step'],
  ['步骤状态', '.ft-startup__stepstate', '.ft-startup__step'],
  ['底部提示', '.ft-startup__hint', '.ft-startup__panel']
]

function readStartup() {
  const parseTranslate = (element) => {
    if (!element) return { translateY: 0, scaleX: 1, scaleY: 1, matrix: null }
    const style = getComputedStyle(element)
    try {
      const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? 'matrix(1,0,0,1,0,0)' : style.transform)
      return { translateY: matrix.m42, scaleX: matrix.m11, scaleY: matrix.m22, matrix: style.transform }
    } catch {
      return { translateY: 0, scaleX: 1, scaleY: 1, matrix: style.transform }
    }
  }
  const frame = document.querySelector('[data-testid="startup-frame"]')
  const gate = document.querySelector('[data-testid="backend-gate"]')
  const liquid = document.querySelector('.ft-liquid-layer')
  const rootStyle = document.documentElement
  let liquidMatrix = null
  if (liquid) {
    const transform = getComputedStyle(liquid).transform
    try {
      const matrix = new DOMMatrixReadOnly(transform === 'none' ? 'matrix(1,0,0,1,0,0)' : transform)
      liquidMatrix = { tx: matrix.m41, ty: matrix.m42, scaleX: matrix.m11, scaleY: matrix.m22, raw: transform }
    } catch {
      liquidMatrix = { raw: transform }
    }
  }
  const stepElements = [...document.querySelectorAll('.ft-startup__step')]
  const steps = stepElements.map((element) => {
    const style = getComputedStyle(element)
    return {
      ...parseTranslate(element),
      borderColor: style.borderColor,
      backgroundColor: style.backgroundColor,
      boxShadow: style.boxShadow,
      pointerEvents: style.pointerEvents
    }
  })
  const brandline = document.querySelector('.ft-startup__brandline')
  const brandlineStyle = brandline ? getComputedStyle(brandline) : null
  const facts = [...document.querySelectorAll('.ft-startup__facts > span')].map((element) => {
    const style = getComputedStyle(element)
    return {
      ...parseTranslate(element),
      borderColor: style.borderColor,
      boxShadow: style.boxShadow
    }
  })
  return {
    interactiveClass: gate?.classList.contains('ft-backend-gate--interactive') ?? false,
    pointerActive: frame?.getAttribute('data-pointer-active') ?? null,
    rx: frame?.style.getPropertyValue('--ft-startup-rx') ?? '',
    ry: frame?.style.getPropertyValue('--ft-startup-ry') ?? '',
    frameTransform: frame ? getComputedStyle(frame).transform : null,
    frameWidth: frame?.offsetWidth ?? null,
    frameHeight: frame?.offsetHeight ?? null,
    parallaxX: rootStyle.style.getPropertyValue('--ft-startup-parallax-x'),
    parallaxY: rootStyle.style.getPropertyValue('--ft-startup-parallax-y'),
    rootPointer: rootStyle.dataset.startupPointer ?? null,
    liquidTransform: liquid ? getComputedStyle(liquid).transform : null,
    liquidMatrix,
    steps,
    brandline: {
      ...parseTranslate(brandline),
      backgroundColor: brandlineStyle?.backgroundColor ?? null,
      boxShadow: brandlineStyle?.boxShadow ?? null,
      pointerEvents: brandlineStyle?.pointerEvents ?? null
    },
    facts,
    docOverflow: document.documentElement.scrollWidth - window.innerWidth
  }
}

const waitTilt = (page, active = true) =>
  page.waitForFunction(
    (expected) => {
      const frame = document.querySelector('[data-testid="startup-frame"]')
      const root = document.documentElement
      const activePointer = frame?.getAttribute('data-pointer-active') === 'true'
      const rootActive = root.dataset.startupPointer === 'active'
      if (!expected) return !activePointer && !rootActive
      const rx = Number.parseFloat(frame?.style.getPropertyValue('--ft-startup-rx') ?? '0')
      const ry = Number.parseFloat(frame?.style.getPropertyValue('--ft-startup-ry') ?? '0')
      return activePointer && rootActive && Math.hypot(rx, ry) > 0.1
    },
    active,
    { timeout: 10000 }
  )

const waitStepHover = async (page, selector, index, expectedTranslate) => {
  try {
    await page.waitForFunction(
      ({ selector, index, expectedTranslate }) => {
        const element = document.querySelectorAll(selector)[index]
        if (!element) return false
        const transform = getComputedStyle(element).transform
        try {
          const matrix = new DOMMatrixReadOnly(transform === 'none' ? 'matrix(1,0,0,1,0,0)' : transform)
          return expectedTranslate
            ? matrix.m42 <= -1 && matrix.m11 === 1 && matrix.m22 === 1
            : Math.abs(matrix.m42) < 0.05
        } catch {
          return false
        }
      },
      { selector, index, expectedTranslate },
      { timeout: 12000 }
    )
    return true
  } catch {
    return false
  }
}

// 软件渲染下玻璃过渡可能跨多帧完成；等待主框、光层与卡片都实际回到静止态。
const waitRest = (page) =>
  page.waitForFunction(
    () => {
      const frame = document.querySelector('[data-testid="startup-frame"]')
      const liquid = document.querySelector('.ft-liquid-layer')
      const frameTransform = frame ? getComputedStyle(frame).transform : 'none'
      const liquidTransform = liquid ? getComputedStyle(liquid).transform : 'none'
      return (
        frameTransform === 'none' &&
        liquidTransform === 'none' &&
        [...document.querySelectorAll('.ft-startup__step, .ft-startup__brandline, .ft-startup__facts > span')].every(
          (element) => getComputedStyle(element).transform === 'none'
        )
      )
    },
    undefined,
    { timeout: 8000 }
  )

const failures = []
const results = []
let index = 0
const onlyStates = process.env.FLOWTASK_AUDIT_STATES
  ? new Set(process.env.FLOWTASK_AUDIT_STATES.split(',').map((value) => value.trim()).filter(Boolean))
  : null

for (const theme of ['light', 'dark']) {
  for (const palette of palettes) {
    for (const glassEnabled of [true, false]) {
      const suffix = `${theme}-${palette}-${glassEnabled ? 'glass' : 'noglass'}`
      if (onlyStates && !onlyStates.has(suffix)) continue
      index += 1
      const representative = suffix === 'light-ocean-glass' || suffix === 'dark-graphite-noglass'
      const dataDir = seedDataDir(theme, palette, glassEnabled)
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-startup-user-'))
      let app
      try {
        app = await electron.launch({
          args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
          cwd: root,
          env: {
            ...process.env,
            FLOWTASK_DATA_DIR: dataDir,
            ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
            FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([{ generation: 1, delayCoreMs: 90000 }])
          }
        })
        const page = await app.firstWindow({ timeout: 60_000 })
        await page.getByTestId('startup-frame').waitFor({ timeout: 30_000 })
        await page.waitForFunction(
          ({ theme, palette, glassEnabled }) => {
            const html = document.documentElement
            return (
              html.dataset.theme === theme &&
              html.dataset.palette === palette &&
              html.dataset.glass === (glassEnabled ? 'on' : 'off')
            )
          },
          { theme, palette, glassEnabled },
          { timeout: 15_000 }
        )
        await app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0]?.focus()
          BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 705)
        })
        await page.waitForFunction(() => window.innerWidth === 1366 && window.innerHeight === 705)
        // 系统光标可能恰好停在窗口内，先移出主框并等待回到静止态，采集无倾斜基线。
        await page.mouse.move(10, 10)
        await waitTilt(page, false)
        await waitRest(page).catch(() => undefined)
        await page.waitForTimeout(180)

        const shot = await page.screenshot()
        fs.writeFileSync(path.join(out, `startup-${suffix}.png`), shot)
        const metrics = await page.evaluate(startupMetrics)
        const before = await page.evaluate(readStartup)

        const meta = await new Transformer(shot).metadata()
        const pixels = await new Transformer(shot).rawPixels()
        const ratio = await page.evaluate(() => window.devicePixelRatio)
        const samples = []
        for (const [name, selector, surfaceSelector] of candidates) {
          const info = await page.evaluate(
            ({ selector, surfaceSelector }) => {
              const element = document.querySelector(selector)
              if (!element) return null
              const style = getComputedStyle(element)
              const surface = element.closest(surfaceSelector) ?? element
              const rect = surface.getBoundingClientRect()
              return {
                color: style.color,
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
              }
            },
            { selector, surfaceSelector }
          )
          if (!info) continue
          const background = medianColor(
            pixels,
            meta.width,
            meta.height,
            info.rect.x * ratio + 2,
            info.rect.y * ratio + 2,
            info.rect.width * ratio - 4,
            info.rect.height * ratio - 4
          )
          if (!background) continue
          const value = contrast(info.color, background)
          samples.push({ name, color: info.color, background, ratio: value })
          if (value < threshold) failures.push({ kind: 'contrast', state: suffix, name, value })
        }

        const issues = []
        if (!before.interactiveClass) issues.push('等待态未启用交互类')
        if (before.pointerActive !== null || before.rootPointer !== null) issues.push('初始状态存在残留倾斜变量')
        if (before.frameWidth !== metrics.frameLayoutWidth || before.frameHeight !== metrics.frameLayoutHeight) {
          issues.push('正常状态布局尺寸采集不一致')
        }
        if (metrics.liquidLayer !== 1) issues.push(`液态层数量异常：${metrics.liquidLayer}`)
        if (metrics.glassPlate !== (glassEnabled ? 1 : 0)) issues.push('玻璃背板与偏好不一致')
        if (metrics.backdropCount !== (glassEnabled ? 1 : 0)) {
          issues.push(`backdrop-filter 数量异常：${metrics.backdropCount}`)
        }
        if (!metrics.frameInsideViewport) issues.push('启动主框超出视口')
        if (metrics.docHorizontalOverflow > 1) issues.push(`启动页横向溢出：${metrics.docHorizontalOverflow}`)
        if (metrics.offscreenControls > 0) issues.push('存在越界操作按钮')

        const frame = page.getByTestId('startup-frame')
        const box = await frame.boundingBox()
        if (!box) throw new Error('启动页主框不可见')

        // 最大倾斜：靠近右上角（归一化约 0.84/-0.84），目标是把合成倾角限制在 1.5°。
        // 软件渲染或桌面焦点偶发抖动时重试一次真实指针移动，避免把窗口失焦误判为倾角功能失败。
        let tilted = await page.evaluate(readStartup)
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await page.mouse.move(
              box.x + box.width * 0.92 - attempt * 2,
              box.y + box.height * 0.08 + attempt * 2
            )
            await waitTilt(page, true)
            // 软件渲染下背景光层的 220ms 过渡也可能延后；等到真实位移方向与补偿缩放生效。
            await page.waitForFunction(
              () => {
                const liquid = document.querySelector('.ft-liquid-layer')
                if (!liquid) return false
                const transform = getComputedStyle(liquid).transform
                if (transform === 'none') return false
                try {
                  const matrix = new DOMMatrixReadOnly(transform)
                  return matrix.m41 < -2 && matrix.m42 > 1.5 && matrix.m11 >= 1.014
                } catch {
                  return false
                }
              },
              undefined,
              { timeout: 10000 }
            )
            await page.waitForTimeout(80)
            tilted = await page.evaluate(readStartup)
            if (
              tilted.pointerActive === 'true' &&
              tilted.rootPointer === 'active' &&
              Math.hypot(Number.parseFloat(tilted.rx) || 0, Number.parseFloat(tilted.ry) || 0) > 0.5
            ) {
              break
            }
          } catch {
            tilted = await page.evaluate(readStartup)
          }
        }
        if (representative) {
          await page.screenshot({ path: path.join(out, `startup-tilt-${suffix}.png`) })
        }
        const rx = Number.parseFloat(tilted.rx) || 0
        const ry = Number.parseFloat(tilted.ry) || 0
        const magnitude = Math.hypot(rx, ry)
        if (!(magnitude > 0.5 && magnitude <= 1.5 + 0.002)) issues.push(`倾角不在范围内：${magnitude}`)
        if (!(ry > 0 && rx > 0)) issues.push(`倾角未随光标方向变化：rx=${rx}, ry=${ry}`)
        if (!(Number.parseFloat(tilted.parallaxX) < 0) || !(Number.parseFloat(tilted.parallaxY) > 0)) {
          issues.push(`背景光层未反向位移：x=${tilted.parallaxX}, y=${tilted.parallaxY}`)
        }
        if (!tilted.liquidMatrix || tilted.liquidMatrix.tx >= 0 || tilted.liquidMatrix.ty <= 0) {
          issues.push(`背景光层变换方向异常：${JSON.stringify(tilted.liquidMatrix)}`)
        }
        if (!tilted.liquidMatrix || tilted.liquidMatrix.scaleX < 1.01) {
          issues.push('背景光层未做边缘补偿缩放')
        }
        if (tilted.frameWidth !== metrics.frameLayoutWidth || tilted.frameHeight !== metrics.frameLayoutHeight) {
          issues.push('倾斜改变了主框布局尺寸')
        }
        if (tilted.docOverflow > 1) issues.push('倾斜造成横向溢出')
        if (!tilted.interactiveClass) issues.push('倾斜后交互类丢失')

        // 步骤卡片悬浮：等待真实过渡完成，并确认只有当前卡片上浮且描边/底色发生变化。
        const step = page.locator('.ft-startup__step').first()
        let stepBox = await step.boundingBox()
        await page.mouse.move(stepBox.x + stepBox.width / 2, stepBox.y + stepBox.height / 2)
        await waitStepHover(page, '.ft-startup__step', 0, true)
        await page.waitForTimeout(80)
        const hoveredStep = await page.evaluate(readStartup)
        if (representative) {
          await page.screenshot({ path: path.join(out, `startup-step-hover-${suffix}.png`) })
        }
        if (hoveredStep.steps[0].translateY > -1) issues.push(`步骤卡片未上浮：${hoveredStep.steps[0].translateY}`)
        if (hoveredStep.steps.some((item, i) => i > 0 && Math.abs(item.translateY) > 0.05)) {
          issues.push('悬浮一个步骤时影响了其他步骤')
        }
        if (hoveredStep.steps[0].scaleX !== 1 || hoveredStep.steps[0].scaleY !== 1) {
          issues.push('步骤悬浮缩放或变形了文字所在卡片')
        }
        if (
          hoveredStep.steps[0].borderColor === before.steps[0].borderColor ||
          hoveredStep.steps[0].backgroundColor === before.steps[0].backgroundColor ||
          hoveredStep.steps[0].boxShadow === before.steps[0].boxShadow
        ) {
          issues.push('步骤悬浮没有加强描边、底色或阴影')
        }
        if (hoveredStep.steps[0].pointerEvents === 'none') issues.push('步骤悬浮拦截了指针事件')
        if (hoveredStep.pointerActive !== 'true') issues.push('步骤悬浮时丢失景深状态')

        // 品牌区与底部标签仅在代表状态执行完整过渡检查。
        if (representative) {
          const brandline = page.locator('.ft-startup__brandline')
          const brandBox = await brandline.boundingBox()
          await page.mouse.move(brandBox.x + brandBox.width / 2, brandBox.y + brandBox.height / 2)
          await waitStepHover(page, '.ft-startup__brandline', 0, true)
          await page.waitForTimeout(100)
          const hoveredBrand = await page.evaluate(readStartup)
          await page.screenshot({ path: path.join(out, `startup-brand-hover-${suffix}.png`) })
          if (hoveredBrand.brandline.translateY > -1) issues.push('品牌区未上浮')
          if (hoveredBrand.brandline.scaleX !== 1 || hoveredBrand.brandline.scaleY !== 1) {
            issues.push('品牌区悬浮缩放')
          }
          if (hoveredBrand.brandline.boxShadow === before.brandline.boxShadow) {
            issues.push('品牌区悬浮未加强高光')
          }
          if (hoveredBrand.steps.some((item) => Math.abs(item.translateY) > 0.05)) {
            issues.push('品牌区悬浮影响了步骤卡片')
          }

          const fact = page.locator('.ft-startup__facts > span').first()
          const factBox = await fact.boundingBox()
          await page.mouse.move(factBox.x + factBox.width / 2, factBox.y + factBox.height / 2)
          await waitStepHover(page, '.ft-startup__facts > span', 0, true)
          await page.waitForTimeout(100)
          const hoveredFact = await page.evaluate(readStartup)
          await page.screenshot({ path: path.join(out, `startup-facts-hover-${suffix}.png`) })
          if (hoveredFact.facts[0].translateY > -1) issues.push('底部标签未上浮')
          if (hoveredFact.facts[0].scaleX !== 1 || hoveredFact.facts[0].scaleY !== 1) {
            issues.push('底部标签悬浮缩放')
          }
          if (hoveredFact.facts[0].boxShadow === before.facts[0].boxShadow) {
            issues.push('底部标签悬浮未加强高光')
          }
          if (hoveredFact.facts.slice(1).some((item) => Math.abs(item.translateY) > 0.05)) {
            issues.push('悬浮一个底部标签时影响了其他标签')
          }
          if (hoveredFact.steps.some((item) => Math.abs(item.translateY) > 0.05)) {
            issues.push('底部标签悬浮影响了步骤卡片')
          }
        }

        // 指针离开主框后立即回正；随后验证失焦回正与空闲无持续 rAF。
        await page.mouse.move(10, 10)
        await waitTilt(page, false)
        await waitRest(page)
        const reset = await page.evaluate(readStartup)
        if (reset.pointerActive !== null || reset.rootPointer !== null) issues.push('离开主框后未回正')
        if (reset.rx !== '' || reset.ry !== '') issues.push('离开主框后仍残留倾角变量')
        if (reset.frameTransform !== 'none') issues.push(`离开主框后主框仍有变换：${reset.frameTransform}`)
        if (reset.liquidMatrix && (Math.abs(reset.liquidMatrix.tx) > 0.05 || Math.abs(reset.liquidMatrix.ty) > 0.05)) {
          issues.push('离开主框后背景光层未回正')
        }
        if (reset.steps.some((item) => Math.abs(item.translateY) > 0.05)) issues.push('离开后步骤仍悬浮')

        await page.evaluate(() => {
          const original = window.requestAnimationFrame.bind(window)
          window.__v264RafCount = 0
          window.requestAnimationFrame = (callback) => {
            window.__v264RafCount += 1
            return original(callback)
          }
        })
        await page.waitForTimeout(650)
        const idleRafCount = await page.evaluate(() => window.__v264RafCount ?? -1)
        if (idleRafCount !== 0) issues.push(`空闲时仍有持续 rAF：${idleRafCount}`)

        await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.35)
        await waitTilt(page, true).catch(() => undefined)
        await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        await waitTilt(page, false)
        await waitRest(page)
        const blurred = await page.evaluate(readStartup)
        if (blurred.pointerActive !== null || blurred.rootPointer !== null) issues.push('失焦后未回正')
        if (blurred.rx !== '' || blurred.ry !== '') issues.push('失焦后仍残留倾角变量')

        // 减少动态效果：不倾斜、不上浮；聚焦样式由静态 CSS 保留。
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.waitForTimeout(120)
        stepBox = await step.boundingBox()
        await page.mouse.move(stepBox.x + stepBox.width / 2, stepBox.y + stepBox.height / 2)
        await page.waitForTimeout(350)
        const reduced = await page.evaluate(readStartup)
        const reducedSpinner = await page.evaluate(
          () => getComputedStyle(document.querySelector('.ft-startup__stepicon .animate-spin')).animationName
        )
        if (reduced.pointerActive !== null || reduced.rootPointer !== null) {
          issues.push('减少动态效果时仍启用倾斜')
        }
        if (reduced.frameTransform !== 'none') issues.push('减少动态效果时主框仍有变换')
        if (reduced.steps.some((item) => Math.abs(item.translateY) > 0.05)) {
          issues.push('减少动态效果时步骤仍上浮')
        }
        if (reducedSpinner !== 'none') issues.push(`减少动态效果时旋转图标仍在动画：${reducedSpinner}`)

        if (issues.length > 0) failures.push({ kind: 'startup', state: suffix, issues })
        results.push({
          state: { theme, palette, glassEnabled, suffix },
          screenshot: `startup-${suffix}.png`,
          metrics,
          minContrast: samples.reduce((min, item) => Math.min(min, item.ratio), 99),
          samples,
          before,
          tilted: {
            ...tilted,
            magnitude,
            offsetWidth: tilted.frameWidth,
            offsetHeight: tilted.frameHeight
          },
          hoveredStep,
          reset,
          blurred,
          reduced,
          reducedSpinner,
          idleRafCount,
          issues
        })
        process.stdout.write(
          `${index}/24 ${suffix} issues=${issues.length} minContrast=${results.at(-1).minContrast.toFixed(3)} ${issues.length ? issues.join(' | ') : ''}\n`
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        failures.push({ kind: 'error', state: suffix, message })
        process.stdout.write(`${index}/24 ${suffix} audit-error ${message}\n`)
      } finally {
        await app?.close().catch(() => undefined)
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
      }
    }
  }
}

// 损坏数据库失败态：错误信息与重试按钮稳定，不响应倾斜/悬浮。
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-startup-failed-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-startup-failed-user-'))
  fs.writeFileSync(path.join(dataDir, 'flowtask-v2.db'), 'not a sqlite database')
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.getByTestId('backend-gate').waitFor({ timeout: 60_000 })
    await page.waitForFunction(
      () => document.querySelector('[data-testid="backend-gate"]')?.getAttribute('data-phase') === 'failed',
      undefined,
      { timeout: 60_000 }
    )
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.focus()
      BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 705)
    })
    await page.waitForTimeout(220)
    const metrics = await page.evaluate(startupMetrics)
    const before = await page.evaluate(readStartup)
    const frame = page.getByTestId('startup-frame')
    const box = await frame.boundingBox()
    const step = page.locator('.ft-startup__step').first()
    const stepBox = await step.boundingBox()
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.25)
    await page.waitForTimeout(300)
    const afterMove = await page.evaluate(readStartup)
    await page.mouse.move(stepBox.x + stepBox.width / 2, stepBox.y + stepBox.height / 2)
    await page.waitForTimeout(300)
    const afterStepHover = await page.evaluate(readStartup)
    await page.screenshot({ path: path.join(out, 'startup-failed.png') })
    const issues = []
    if (before.interactiveClass) issues.push('失败态仍启用交互类')
    if (afterMove.pointerActive !== null || afterMove.rootPointer !== null) issues.push('失败态移动鼠标仍触发倾斜')
    if (afterMove.rx !== '' || afterMove.ry !== '') issues.push('失败态仍写入倾斜变量')
    if (afterStepHover.steps.some((item) => Math.abs(item.translateY) > 0.05)) {
      issues.push('失败态步骤仍可悬浮上浮')
    }
    if (!(await page.getByTestId('backend-gate-retry').isVisible())) issues.push('失败态重试按钮不可见')
    if (issues.length > 0) failures.push({ kind: 'failure-state', issues })
    results.push({
      state: { theme: 'light', palette: 'ocean', glassEnabled: true, suffix: 'failed' },
      screenshot: 'startup-failed.png',
      metrics,
      before,
      afterMove,
      afterStepHover,
      retryVisible: await page.getByTestId('backend-gate-retry').isVisible(),
      issues
    })
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}

const report = {
  capturedAt: new Date().toISOString(),
  threshold,
  statesRun: index,
  failures: failures.length,
  failed: failures.slice(0, 100),
  minContrast: results.reduce((min, item) => Math.min(min, item.minContrast ?? 99), 99),
  results
}
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(
  `${JSON.stringify(
    {
      statesRun: report.statesRun,
      failures: report.failures,
      minContrast: report.minContrast,
      failed: report.failed.slice(0, 8)
    },
    null,
    2
  )}\n`
)
if (failures.length > 0) process.exitCode = 1
