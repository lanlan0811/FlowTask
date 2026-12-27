/* global window, document, getComputedStyle, requestAnimationFrame */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.4', 'ui')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })

const require = createRequire(import.meta.url)
const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.cjs'))
const wc = { source: 'ui', actor: 'v264-ui-audit' }
const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']
const threshold = 4.5
const failures = []
const results = []

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  } catch {
    // 临时目录由系统回收；报告与截图已经另存。
  }
}

function seedUi(theme, palette, glassEnabled) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-ui-data-'))
  const core = createCore({ dataDir })
  let selectedId
  let otherId
  try {
    core.settings.updatePreferences(
      { theme, colorPalette: palette, glassEnabled, glassBlurPx: 16 },
      wc
    )
    const rootTask = core.tasks.create(
      {
        title: '发布 FlowTask v2.6.4：MCP 工作区绑定、门禁稳态与界面交互升级',
        priority: 'urgent',
        acceptanceCriteria: [{ content: '完成 v2.6.4 交付' }]
      },
      wc
    )
    const selected = core.tasks.create(
      {
        parentId: rootTask.id,
        title: '02 通知日志统一记录：契约、0012 迁移、Core/Main 接入',
        priority: 'urgent',
        acceptanceCriteria: [{ content: '完成日志统一' }]
      },
      wc
    )
    selectedId = selected.id
    core.tasks.update({ taskId: selected.id, status: 'in_progress' }, wc)
    core.tasks.reportProgress({ taskId: selected.id, percent: 56, note: '正在核对通知来源与界面呈现' }, wc)
    const other = core.tasks.create(
      {
        parentId: rootTask.id,
        title: '03 设置页 UI 布局优化',
        acceptanceCriteria: [{ content: '完成设置布局' }]
      },
      wc
    )
    otherId = other.id
  } finally {
    core.close()
  }
  return { dataDir, selectedId, otherId }
}

async function launch(dataDir, userDataDir) {
  return electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
}

async function setViewport(app, page, width, height) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) return
      // 产品默认最小宽度是 1180px；窄屏验收只在审计窗口上临时放宽最小尺寸，
      // 以真实验证 1024px / 760px 媒体查询，不改应用代码或持久化设置。
      if (size.width < 1180) window.setMinimumSize(320, 240)
      window.setContentSize(size.width, size.height)
    },
    { width, height }
  )
  await page.waitForFunction(
    ({ width, height }) =>
      Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1,
    { width, height },
    { timeout: 10_000 }
  )
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
}

async function waitForSelected(page, selectedId) {
  await page
    .locator(`[data-testid="task-node-${selectedId}"] [aria-current="page"]`)
    .waitFor({ timeout: 30_000 })
}

const measureRows = ({ selectedId, otherId }) => {
  function channels(input) {
    const match = input.match(/rgba?\(([^)]+)\)/i)
    if (match) {
      const parts = match[1].split(/[,\s/]+/).map(Number)
      return parts.slice(0, 3)
    }
    const srgb = input.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i)
    if (srgb) return srgb.slice(1, 4).map((value) => Math.round(Number(value) * 255))
    return null
  }
  function luminance(rgb) {
    const values = rgb.map((channel) => {
      const value = channel / 255
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2]
  }
  function contrast(fg, bg) {
    const left = channels(fg)
    const right = channels(bg)
    if (!left || !right) return null
    const a = luminance(left)
    const b = luminance(right)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }
  function rowInfo(row) {
    if (!row) return null
    const style = getComputedStyle(row)
    const title = row.querySelector('.ft-treetitle')
    const badge = row.querySelector('.ts-badge')
    const progress = row.querySelector('.ft-treecount')
    const dot = row.querySelector('.ft-dot')
    const mainButton = row.querySelector('[aria-current], button')
    const action = row.querySelector('.ft-treerow-action')
    const actionStyle = action ? getComputedStyle(action) : null
    const dotStyle = dot ? getComputedStyle(dot) : null
    return {
      className: row.className,
      backgroundColor: style.backgroundColor,
      color: style.color,
      fontWeight: style.fontWeight,
      boxShadow: style.boxShadow,
      ariaCurrent: mainButton?.getAttribute('aria-current') ?? null,
      titleColor: title ? getComputedStyle(title).color : null,
      titleContrast: title ? contrast(getComputedStyle(title).color, style.backgroundColor) : null,
      textContrast: contrast(style.color, style.backgroundColor),
      badgeBackground: badge ? getComputedStyle(badge).backgroundColor : null,
      badgeColor: badge ? getComputedStyle(badge).color : null,
      badgeContrast: badge
        ? contrast(getComputedStyle(badge).color, getComputedStyle(badge).backgroundColor)
        : null,
      progressColor: progress ? getComputedStyle(progress).color : null,
      progressContrast: progress
        ? contrast(getComputedStyle(progress).color, style.backgroundColor)
        : null,
      dotBackground: dotStyle?.backgroundColor ?? null,
      dotBoxShadow: dotStyle?.boxShadow ?? null,
      actionDisplay: actionStyle?.display ?? null,
      actionBackground: actionStyle?.backgroundColor ?? null,
      actionColor: actionStyle?.color ?? null,
      actionContrast: actionStyle
        ? contrast(actionStyle.color, actionStyle.backgroundColor)
        : null
    }
  }
  const selected = document.querySelector(`[data-testid="task-node-${selectedId}"]`)
  const other = document.querySelector(`[data-testid="task-node-${otherId}"]`)
  return {
    activeRows: document.querySelectorAll('.ft-treerow--active').length,
    allRows: document.querySelectorAll('.ft-treerow').length,
    selected: rowInfo(selected),
    other: rowInfo(other)
  }
}

const measureSidebar = () => {
  const sidebar = document.querySelector('[data-testid="primary-sidebar"]')
  const toggle = document.querySelector('[data-testid="sidebar-collapse-toggle"]')
  const main = document.querySelector('.ft-main')
  const brand = document.querySelector('.ft-sidebar .ft-brandmark')
  const newTask = document.querySelector('[data-testid="sidebar-new-task"]')
  const nav = document.querySelector('#ft-primary-nav')
  const links = [...document.querySelectorAll('#ft-primary-nav a')]
  const active = document.querySelector('#ft-primary-nav a[aria-current="page"]')
  const inactive = links.find((link) => link !== active)
  const style = (element) => (element ? getComputedStyle(element) : null)
  return {
    collapsed: sidebar?.getAttribute('data-collapsed') ?? null,
    toggleExpanded: toggle?.getAttribute('aria-expanded') ?? null,
    toggleLabel: toggle?.getAttribute('aria-label') ?? null,
    toggleTitle: toggle?.getAttribute('title') ?? null,
    toggleDisplay: style(toggle)?.display ?? null,
    toggleRect: toggle ? toggle.getBoundingClientRect().toJSON() : null,
    sidebarRect: sidebar ? sidebar.getBoundingClientRect().toJSON() : null,
    sidebarDisplay: style(sidebar)?.display ?? null,
    mainRect: main ? main.getBoundingClientRect().toJSON() : null,
    brandVisible: Boolean(brand && brand.getBoundingClientRect().width >= 20),
    newTaskRect: newTask ? newTask.getBoundingClientRect().toJSON() : null,
    newTaskLabel: newTask?.getAttribute('aria-label') ?? null,
    newTaskTitle: newTask?.getAttribute('title') ?? null,
    navVisible: Boolean(nav && nav.getBoundingClientRect().height >= 20),
    navLinks: links.map((link) => {
      const rect = link.getBoundingClientRect()
      return {
        testId: link.getAttribute('data-testid'),
        label: link.getAttribute('aria-label'),
        title: link.getAttribute('title'),
        ariaCurrent: link.getAttribute('aria-current'),
        width: rect.width,
        height: rect.height,
        display: getComputedStyle(link).display,
        background: getComputedStyle(link).backgroundColor
      }
    }),
    activeLabelVisible: Boolean(
      active?.querySelector('.ft-navtext') &&
        style(active.querySelector('.ft-navtext'))?.display !== 'none'
    ),
    activeBackground: active ? style(active).backgroundColor : null,
    inactiveBackground: inactive ? style(inactive).backgroundColor : null,
    footerPresent: Boolean(document.querySelector('.ft-sidebar-foot')),
    // 顶栏仍可显示本地服务状态；这里只检查已删除的侧栏底部整块是否存在。
    legacyFooterTextPresent:
      Boolean(sidebar?.querySelector('.ft-sidebar-foot, .ft-statusline')) ||
      /本地服务运行中|本地服务未运行|数据保存在本机 SQLite/.test(sidebar?.textContent ?? ''),
    mainWidth: main ? main.getBoundingClientRect().width : null,
    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    route: window.location.hash
  }
}

async function focusToggleByKeyboard(page) {
  await page.evaluate(() => document.querySelector('.ft-sidebar .ft-brand')?.focus())
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? ''
    )
    if (focused === 'sidebar-collapse-toggle') return true
  }
  return false
}

let index = 0
for (const theme of ['light', 'dark']) {
  for (const palette of palettes) {
    for (const glassEnabled of [true, false]) {
      index += 1
      const seeded = seedUi(theme, palette, glassEnabled)
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-ui-user-'))
      let app
      try {
        app = await launch(seeded.dataDir, userDataDir)
        const page = await app.firstWindow({ timeout: 60_000 })
        await page.getByTestId('primary-sidebar').waitFor({ timeout: 60_000 })
        await setViewport(app, page, 1366, 705)
        await page.evaluate((taskId) => {
          window.location.hash = `#/tasks/${taskId}`
        }, seeded.selectedId)
        await waitForSelected(page, seeded.selectedId)
        await page.waitForTimeout(250)

        const suffix = `${theme}-${palette}-${glassEnabled ? 'glass' : 'noglass'}`
        const before = await page.evaluate(measureRows, {
          selectedId: seeded.selectedId,
          otherId: seeded.otherId
        })
        const selectedRow = page.locator(`[data-testid="task-node-${seeded.selectedId}"]`)
        await selectedRow.locator('[aria-current="page"]').hover()
        await page
          .locator(`[data-testid="task-node-${seeded.selectedId}"] .ft-treerow-action`)
          .waitFor({ state: 'visible', timeout: 5_000 })
        await page.waitForTimeout(250)
        const hovered = await page.evaluate(measureRows, {
          selectedId: seeded.selectedId,
          otherId: seeded.otherId
        })
        const selectedShot = path.join(out, `selected-${suffix}.png`)
        await page.screenshot({ path: selectedShot })

        await selectedRow.locator('[aria-current="page"]').focus()
        await page.keyboard.press('Tab')
        const focusedAction = await page.evaluate(() => {
          const active = document.activeElement
          const style = active ? getComputedStyle(active) : null
          return {
            isAction: Boolean(active?.classList?.contains('ft-treerow-action')),
            label: active?.getAttribute('aria-label') ?? null,
            outlineStyle: style?.outlineStyle ?? null,
            outlineWidth: style?.outlineWidth ?? null,
            outlineColor: style?.outlineColor ?? null,
            display: style?.display ?? null
          }
        })
        await page.screenshot({ path: path.join(out, `selected-action-focus-${suffix}.png`) })

        const pageStateBefore = await page.evaluate(() => {
          window.__v264Marker = { kept: true }
          return { href: window.location.href, route: window.location.hash }
        })
        const sidebarBefore = await page.evaluate(measureSidebar)
        const focusable = await focusToggleByKeyboard(page)
        const focusOutline = await page.evaluate(() => {
          const active = document.activeElement
          const style = active ? getComputedStyle(active) : null
          return {
            isToggle: active?.getAttribute('data-testid') === 'sidebar-collapse-toggle',
            outlineStyle: style?.outlineStyle ?? null,
            outlineWidth: style?.outlineWidth ?? null,
            outlineColor: style?.outlineColor ?? null
          }
        })
        if (focusable) await page.keyboard.press('Enter')
        else await page.getByTestId('sidebar-collapse-toggle').click()
        await page.waitForFunction(
          () => document.querySelector('[data-testid="primary-sidebar"]')?.getAttribute('data-collapsed') === 'true',
          undefined,
          { timeout: 5_000 }
        )
        await page.waitForTimeout(120)
        const sidebarCollapsed = await page.evaluate(measureSidebar)
        const pageStateAfter = await page.evaluate(() => ({
          markerKept: Boolean(window.__v264Marker?.kept),
          href: window.location.href,
          route: window.location.hash
        }))
        const collapsedShot = path.join(out, `sidebar-collapsed-${suffix}.png`)
        await page.screenshot({ path: collapsedShot })

        // 键盘 Space 再次切换，验证无需鼠标也能恢复展开。
        if (focusable) await page.keyboard.press(' ')
        else await page.getByTestId('sidebar-collapse-toggle').click()
        await page.waitForFunction(
          () => document.querySelector('[data-testid="primary-sidebar"]')?.getAttribute('data-collapsed') === 'false',
          undefined,
          { timeout: 5_000 }
        )
        await page.waitForTimeout(120)
        const sidebarExpandedAgain = await page.evaluate(measureSidebar)

        let reloadPersisted = null
        if (index === 1 || index === 24) {
          await page.getByTestId('sidebar-collapse-toggle').click()
          await page.waitForFunction(
            () => document.querySelector('[data-testid="primary-sidebar"]')?.getAttribute('data-collapsed') === 'true',
            undefined,
            { timeout: 5_000 }
          )
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.getByTestId('primary-sidebar').waitFor({ timeout: 60_000 })
          await waitForSelected(page, seeded.selectedId)
          await page.waitForTimeout(200)
          reloadPersisted = await page.evaluate(measureSidebar)
          await page.getByTestId('sidebar-collapse-toggle').click()
          await page.waitForFunction(
            () => document.querySelector('[data-testid="primary-sidebar"]')?.getAttribute('data-collapsed') === 'false',
            undefined,
            { timeout: 5_000 }
          )
        }

        let narrow = null
        if (index === 1 || index === 24) {
          await setViewport(app, page, 1000, 720)
          await page.waitForTimeout(200)
          const autoCompact = await page.evaluate(measureSidebar)
          await page.getByTestId('sidebar-collapse-toggle').click()
          await page.waitForFunction(
            () => document.querySelector('[data-testid="primary-sidebar"]')?.getAttribute('data-collapsed') === 'true',
            undefined,
            { timeout: 5_000 }
          )
          const autoCompactCollapsed = await page.evaluate(measureSidebar)
          await page.screenshot({ path: path.join(out, `sidebar-narrow-1000-${suffix}.png`) })
          await setViewport(app, page, 700, 720)
          await page.waitForTimeout(200)
          const hiddenSidebar = await page.evaluate(measureSidebar)
          await page.screenshot({ path: path.join(out, `sidebar-narrow-700-${suffix}.png`) })
          narrow = { autoCompact, autoCompactCollapsed, hiddenSidebar }
          await page.getByTestId('sidebar-collapse-toggle').click({ force: true }).catch(() => {})
          await page.evaluate(() => window.localStorage.setItem('flowtask.sidebar.collapsed', '0'))
          await setViewport(app, page, 1366, 705)
        }

        const issues = []
        const s = before.selected
        const o = before.other
        if (!s || !o) issues.push('任务树缺少选中或未选中行')
        if (before.activeRows !== 1) issues.push(`选中行数量不正确：${before.activeRows}`)
        if (s?.ariaCurrent !== 'page') issues.push('选中行缺少 aria-current=page')
        if (o?.ariaCurrent !== null) issues.push('未选中行被标记 aria-current')
        if (!(s?.titleContrast >= threshold)) issues.push(`选中标题对比度不足：${s?.titleContrast}`)
        if (!(s?.textContrast >= threshold)) issues.push(`选中正文对比度不足：${s?.textContrast}`)
        if (s?.badgeContrast !== null && !(s?.badgeContrast >= threshold)) {
          issues.push(`选中徽标对比度不足：${s?.badgeContrast}`)
        }
        if (s?.progressContrast !== null && !(s?.progressContrast >= threshold)) {
          issues.push(`选中进度对比度不足：${s?.progressContrast}`)
        }
        if (!(Number(s?.fontWeight) >= 600)) issues.push(`选中行未加粗：${s?.fontWeight}`)
        if (!s?.boxShadow || s.boxShadow === 'none') issues.push('选中行缺少左侧强调标记')
        if (!s?.dotBoxShadow || s.dotBoxShadow === 'none') issues.push('选中行状态点缺少对比描边')
        if (s?.backgroundColor === o?.backgroundColor) issues.push('选中与未选中背景无法区分')
        if (o?.className?.includes('ft-treerow--active')) issues.push('未选中行被套用选中样式')
        if (hovered.selected?.backgroundColor !== before.selected?.backgroundColor) {
          issues.push('悬停改变了选中行底色')
        }
        if (hovered.selected?.color !== before.selected?.color) issues.push('悬停改变了选中行文字色')
        if (hovered.selected?.actionDisplay === 'none' || hovered.selected?.actionDisplay === null) {
          issues.push('悬停时新建子任务按钮不可见')
        }
        if (!(hovered.selected?.actionContrast >= threshold)) {
          issues.push(`选中行操作按钮对比度不足：${hovered.selected?.actionContrast}`)
        }
        if (!focusedAction.isAction || focusedAction.label !== '新建子任务') {
          issues.push('键盘无法把焦点移到新建子任务按钮')
        }
        if (!(focusedAction.outlineStyle === 'solid' && parseFloat(focusedAction.outlineWidth) >= 2)) {
          issues.push(`选中行操作按钮焦点样式不清晰：${focusedAction.outlineStyle} ${focusedAction.outlineWidth}`)
        }
        if (!focusable || !focusOutline.isToggle) issues.push('键盘无法聚焦侧栏折叠按钮')
        if (!(focusOutline.outlineStyle === 'solid' && parseFloat(focusOutline.outlineWidth) >= 2)) {
          issues.push(`侧栏折叠按钮焦点样式不清晰：${focusOutline.outlineStyle} ${focusOutline.outlineWidth}`)
        }
        if (sidebarBefore.collapsed !== 'false' || sidebarBefore.toggleExpanded !== 'true') {
          issues.push('侧栏默认不是展开状态')
        }
        if (sidebarBefore.footerPresent || sidebarBefore.legacyFooterTextPresent) issues.push('底部信息未整块移除')
        if (!(sidebarBefore.sidebarRect.width >= 200)) issues.push(`展开侧栏宽度异常：${sidebarBefore.sidebarRect.width}`)
        if (!sidebarBefore.brandVisible || !sidebarBefore.navVisible) issues.push('展开侧栏品牌或导航不可见')
        if (sidebarBefore.newTaskLabel !== '新建任务') issues.push('新建任务入口缺少无障碍名称')
        if (!sidebarBefore.navLinks.some((link) => link.ariaCurrent === 'page')) {
          issues.push('侧栏未标记当前页')
        }
        if (sidebarBefore.activeBackground === sidebarBefore.inactiveBackground) {
          issues.push('展开侧栏当前页标识不可区分')
        }
        if (sidebarCollapsed.collapsed !== 'true' || sidebarCollapsed.toggleExpanded !== 'false') {
          issues.push('折叠后侧栏状态或按钮语义不正确')
        }
        if (sidebarCollapsed.toggleLabel !== '展开侧边栏') issues.push('折叠后展开按钮名称不正确')
        if (!sidebarCollapsed.brandVisible) issues.push('折叠后品牌标记不可见')
        if (!sidebarCollapsed.newTaskRect || sidebarCollapsed.newTaskRect.width > 44) {
          issues.push('折叠后新建任务未收为图标入口')
        }
        if (sidebarCollapsed.newTaskTitle !== '新建任务') issues.push('折叠后新建任务缺少提示文字')
        if (!sidebarCollapsed.navVisible) issues.push('折叠后导航不可见')
        for (const link of sidebarCollapsed.navLinks) {
          if (!link.label) issues.push(`折叠后导航 ${link.testId} 缺少无障碍名称`)
          if (!link.title) issues.push(`折叠后导航 ${link.testId} 缺少提示文字`)
          if (!(link.width >= 28 && link.height >= 28)) issues.push(`折叠后导航 ${link.testId} 点击区域过小`)
        }
        if (!sidebarCollapsed.navLinks.some((link) => link.ariaCurrent === 'page')) {
          issues.push('折叠后当前页标识丢失')
        }
        if (sidebarCollapsed.activeBackground === sidebarCollapsed.inactiveBackground) {
          issues.push('折叠后当前页标识不可区分')
        }
        if (sidebarCollapsed.activeLabelVisible) issues.push('折叠后导航文字未隐藏')
        if (sidebarCollapsed.sidebarRect.width < 64 || sidebarCollapsed.sidebarRect.width > 80) {
          issues.push(`折叠侧栏宽度异常：${sidebarCollapsed.sidebarRect.width}`)
        }
        const releasedSidebar = sidebarBefore.sidebarRect.width - sidebarCollapsed.sidebarRect.width
        const releasedMain =
          sidebarCollapsed.mainRect.width - sidebarBefore.mainRect.width
        if (!(releasedSidebar > 100) || Math.abs(releasedSidebar - releasedMain) > 1.5) {
          issues.push(`主内容未同步获得释放宽度：侧栏 -${releasedSidebar} / 主区 +${releasedMain}`)
        }
        if (sidebarCollapsed.mainRect.left >= sidebarBefore.mainRect.left) {
          issues.push('折叠后主内容左边界未左移')
        }
        if (!pageStateAfter.markerKept || pageStateAfter.href !== pageStateBefore.href) {
          issues.push('折叠导致页面重载或路由改变')
        }
        if (sidebarCollapsed.docOverflow > 1 || sidebarBefore.docOverflow > 1) {
          issues.push('页面出现横向溢出')
        }
        if (sidebarExpandedAgain.collapsed !== 'false' || sidebarExpandedAgain.toggleExpanded !== 'true') {
          issues.push('键盘无法恢复展开侧栏')
        }
        if (reloadPersisted) {
          if (reloadPersisted.collapsed !== 'true' || reloadPersisted.toggleLabel !== '展开侧边栏') {
            issues.push('刷新后未记住折叠状态')
          }
          if (!reloadPersisted.brandVisible || !reloadPersisted.navVisible) {
            issues.push('刷新后折叠侧栏入口不可见')
          }
        }
        if (narrow) {
          if (narrow.autoCompact.collapsed !== 'false' || narrow.autoCompact.sidebarRect.width > 80) {
            issues.push('1024px 以下未唯一使用自动 72px 紧凑规则')
          }
          if (narrow.autoCompact.activeLabelVisible) issues.push('1000px 自动紧凑时仍显示导航文字')
          if (narrow.autoCompact.sidebarDisplay === 'none') issues.push('1000px 时侧栏不可见')
          if (narrow.autoCompactCollapsed.sidebarDisplay === 'none') issues.push('1000px 手动折叠后侧栏消失')
          if (!narrow.autoCompactCollapsed.toggleRect || narrow.autoCompactCollapsed.toggleRect.width < 20) {
            issues.push('1000px 折叠后展开按钮不可见')
          }
          if (narrow.autoCompactCollapsed.sidebarRect.width > 80) issues.push('1000px 折叠后宽度异常')
          if (narrow.hiddenSidebar.sidebarDisplay !== 'none') issues.push('700px 时侧栏未按既有规则隐藏')
          if (narrow.hiddenSidebar.docOverflow > 1 || narrow.autoCompact.docOverflow > 1) {
            issues.push('窄屏出现横向溢出')
          }
        }

        if (issues.length > 0) failures.push({ kind: 'ui', state: suffix, issues })
        results.push({
          state: { theme, palette, glassEnabled, suffix },
          screenshots: {
            selected: path.relative(root, selectedShot).replaceAll('\\', '/'),
            collapsed: path.relative(root, collapsedShot).replaceAll('\\', '/'),
            actionFocus: path.relative(root, path.join(out, `selected-action-focus-${suffix}.png`)).replaceAll('\\', '/')
          },
          selected: before.selected,
          other: before.other,
          hovered: hovered.selected,
          focusedAction,
          focusOutline,
          sidebarBefore,
          sidebarCollapsed,
          sidebarExpandedAgain,
          reloadPersisted,
          narrow,
          pageStateBefore,
          pageStateAfter,
          issues
        })
        process.stdout.write(
          `${index}/24 ${suffix} issues=${issues.length} ${issues.length ? issues.join(' | ') : ''}\n`
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        failures.push({ kind: 'error', state: `${theme}-${palette}-${glassEnabled ? 'glass' : 'noglass'}`, message })
        process.stdout.write(`${index}/24 ${theme}-${palette} audit-error ${message}\n`)
      } finally {
        await app?.close().catch(() => {})
        cleanupDir(seeded.dataDir)
        cleanupDir(userDataDir)
      }
    }
  }
}

const min = (pick) => {
  let value = Infinity
  for (const result of results) {
    const next = pick(result)
    if (typeof next === 'number' && Number.isFinite(next)) value = Math.min(value, next)
  }
  return Number.isFinite(value) ? value : null
}

const report = {
  capturedAt: new Date().toISOString(),
  threshold,
  statesRun: results.length,
  failures: failures.length,
  failed: failures,
  minContrast: {
    selectedTitle: min((r) => r.selected?.titleContrast),
    selectedText: min((r) => r.selected?.textContrast),
    selectedBadge: min((r) => r.selected?.badgeContrast),
    selectedProgress: min((r) => r.selected?.progressContrast),
    selectedAction: min((r) => r.hovered?.actionContrast)
  },
  results
}
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(
  `${JSON.stringify(
    {
      statesRun: report.statesRun,
      failures: report.failures,
      minContrast: report.minContrast,
      failed: report.failed.slice(0, 10)
    },
    null,
    2
  )}\n`
)
if (failures.length > 0) process.exitCode = 1
