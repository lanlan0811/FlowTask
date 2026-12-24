import { expect, test, type Page } from '@playwright/test'
import { launchApp, rest } from './app-context'

type StormDetail = {
  nodes: Array<{ id: string; parentId: string | null; content: string; positionX: number | null; positionY: number | null }>
}

async function createStorm(page: Page, title: string, seed: string): Promise<string> {
  await page.evaluate(() => {
    window.location.hash = '#/brainstorms'
  })
  await page.getByRole('heading', { name: '头脑风暴' }).first().waitFor()
  await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
  await page.locator('#storm-title').fill(title)
  await page.locator('#storm-seed').fill(seed)
  await page.getByRole('button', { name: '创建并打开画布' }).click()
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  const stormId = page.url().match(/#\/brainstorms\/([0-9a-f-]+)/)?.[1]
  expect(stormId).toBeTruthy()
  await expect(page.locator('.react-flow')).toBeVisible()
  return stormId as string
}

async function setWindowSize(
  context: Awaited<ReturnType<typeof launchApp>>,
  width: number,
  height: number
): Promise<void> {
  await context.app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
  }, { width, height })
}

test('v2.5.4：31 节点在共享画布上左右展开、无重叠且首屏聚焦可读', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await setWindowSize(context, 1366, 705)
    const stormId = await createStorm(
      page,
      'v2.5.4 思维导图布局验收',
      '验证共享画布在桌面端与 DSH 中保持同一套树形布局和中性浅色主题。'
    )
    const detail = await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)
    const seedId = detail.nodes[0].id
    const branches = ['交互与导航', '信息层级', '视觉语言', '数据与同步', '可访问性', '边界情况']
    const first = await rest<{ idMap: Record<string, string> }>(context, `/api/brainstorms/${stormId}/nodes`, {
      method: 'POST',
      body: JSON.stringify({
        nodes: branches.map((title, index) => ({
          tempId: `branch-${index}`,
          parentId: seedId,
          type: index % 2 === 0 ? 'idea' : 'requirement',
          content: `${title}：需要在大画布上仍然保持清楚、可操作，并能说明每一种状态。`
        }))
      })
    })
    const parents = Object.values(first.idMap)
    const second = await rest<{ idMap: Record<string, string> }>(context, `/api/brainstorms/${stormId}/nodes`, {
      method: 'POST',
      body: JSON.stringify({
        nodes: parents.flatMap((parentId, branch) =>
          [0, 1].map((leaf) => ({
            tempId: `sub-${branch}-${leaf}`,
            parentId,
            type: leaf === 0 ? 'answer' : 'constraint',
            content: `分支 ${branch + 1} 的设计约束 ${leaf + 1}：写清可验证结果、失败恢复路径和不变量。`
          }))
        )
      })
    })
    const leaves = Object.values(second.idMap)
    await rest(context, `/api/brainstorms/${stormId}/nodes`, {
      method: 'POST',
      body: JSON.stringify({
        nodes: leaves.slice(0, 12).map((parentId, index) => ({
          tempId: `accept-${index}`,
          parentId,
          type: 'acceptance',
          content: `验收 ${index + 1}：1366×705 下文字可读、卡片不重叠，搜索图标不压文字，画布不泛蓝。`
        }))
      })
    })

    await page.reload()
    await expect(page.locator('.ft-mind-node')).toHaveCount(31)
    await expect(page.locator('.react-flow__edge')).toHaveCount(30)
    await expect(page.locator('.react-flow__edge path')).not.toHaveCount(0)
    // 首次聚焦由两个 requestAnimationFrame 异步设置；等根节点进入画布后再冻结几何。
    await expect
      .poll(() =>
        page.evaluate(() => {
          const root = document.querySelector('.ft-mind-node[data-branch="root"]')?.getBoundingClientRect()
          const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
          if (!root || !canvas) return false
          return (
            root.right > canvas.x + 32 &&
            root.x < canvas.right - 32 &&
            root.bottom > canvas.y + 32 &&
            root.y < canvas.bottom - 32
          )
        })
      )
      .toBe(true)
    const geometry = await page.evaluate(() => {
      const rect = (element: Element) => {
        const box = element.getBoundingClientRect()
        return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height }
      }
      const root = document.querySelector('.ft-mind-node[data-branch="root"]')
      const canvas = document.querySelector('.react-flow')
      const cards = [...document.querySelectorAll('.ft-mind-node')]
      const rootBox = root ? rect(root) : null
      const canvasBox = canvas ? rect(canvas) : null
      let overlaps = 0
      for (let a = 0; a < cards.length; a += 1) {
        for (let b = a + 1; b < cards.length; b += 1) {
          const left = rect(cards[a])
          const right = rect(cards[b])
          const width = Math.min(left.right, right.right) - Math.max(left.x, right.x)
          const height = Math.min(left.bottom, right.bottom) - Math.max(left.y, right.y)
          if (width > 1 && height > 1) overlaps += 1
        }
      }
      return {
        overlaps,
        rootBox,
        canvasBox,
        hasLeftBranch: [...document.querySelectorAll('.ft-mind-node:not([data-branch="root"])')].some(
          (card) => rootBox !== null && rect(card).x < rootBox.x
        ),
        hasRightBranch: [...document.querySelectorAll('.ft-mind-node:not([data-branch="root"])')].some(
          (card) => rootBox !== null && rect(card).x > rootBox.x
        ),
        viewportTransform: document.querySelector('.react-flow__viewport')
          ? getComputedStyle(document.querySelector('.react-flow__viewport')!).transform
          : ''
      }
    })
    expect(geometry.overlaps).toBe(0)
    expect(geometry.hasLeftBranch).toBe(true)
    expect(geometry.hasRightBranch).toBe(true)
    expect(geometry.rootBox).not.toBeNull()
    expect(geometry.canvasBox).not.toBeNull()
    const rootBox = geometry.rootBox!
    const canvasBox = geometry.canvasBox!
    expect(rootBox.right).toBeGreaterThan(canvasBox.x + 32)
    expect(rootBox.x).toBeLessThan(canvasBox.right - 32)
    expect(rootBox.bottom).toBeGreaterThan(canvasBox.y + 32)
    expect(rootBox.y).toBeLessThan(canvasBox.bottom - 32)
    const scale = Number(geometry.viewportTransform.match(/matrix\(([^,]+)/)?.[1] ?? 0)
    expect(scale).toBeGreaterThanOrEqual(0.68)
    expect(scale).toBeLessThan(1)
    await expect(page.locator('.react-flow__minimap')).toBeHidden()

    // 手工拖放的坐标必须保存，保存后的重查询不能重置用户当前视角。
    const rootNode = page.locator(`.react-flow__node[data-id="${seedId}"]`)
    const beforeDrag = await rootNode.evaluate((node) => (node as HTMLElement).style.transform)
    const rootBoxForDrag = await rootNode.boundingBox()
    expect(rootBoxForDrag).not.toBeNull()
    const box = rootBoxForDrag!
    const viewportBeforeDrag = await page.evaluate(() =>
      getComputedStyle(document.querySelector('.react-flow__viewport')!).transform
    )
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 36, box.y + box.height / 2 + 20, { steps: 8 })
    await page.mouse.up()
    await expect
      .poll(async () => {
        const latest = await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)
        return latest.nodes.find((node) => node.id === seedId)?.positionX === null ? null : 'saved'
      })
      .toBe('saved')
    const afterDrag = await rootNode.evaluate((node) => (node as HTMLElement).style.transform)
    expect(afterDrag).not.toBe(beforeDrag)
    const viewportAfterDrag = await page.evaluate(() =>
      getComputedStyle(document.querySelector('.react-flow__viewport')!).transform
    )
    expect(viewportAfterDrag).toBe(viewportBeforeDrag)
    await page.reload()
    await expect(page.locator('.ft-mind-node')).toHaveCount(31)
    expect(await rootNode.evaluate((node) => (node as HTMLElement).style.transform)).toBe(afterDrag)
  } finally {
    await context.close()
  }
})

test('v2.5.4：搜索图标不压字、筛选不重排、浅深画布为中性色', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await setWindowSize(context, 1366, 705)
    const stormId = await createStorm(page, 'v2.5.4 搜索与主题验收', '搜索和主题')
    const detail = await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)
    const seedId = detail.nodes[0].id
    await rest(context, `/api/brainstorms/${stormId}/nodes`, {
      method: 'POST',
      body: JSON.stringify({
        nodes: [
          { tempId: 'visual', parentId: seedId, type: 'requirement', content: '视觉语言：统一中性背景、分支强调色与清晰排版。' },
          { tempId: 'search', parentId: seedId, type: 'idea', content: '搜索文本：图标与输入内容之间保持清楚间距。' },
          { tempId: 'theme', parentId: seedId, type: 'constraint', content: '主题约束：浅色背景不能偏蓝，深色要有足够对比。' }
        ]
      })
    })
    await page.reload()
    await expect(page.locator('.ft-mind-node')).toHaveCount(4)

    const search = page.getByLabel('搜索节点内容')
    const geometry = await page.evaluate(() => {
      const input = document.querySelector('.ft-searchbox__input')!
      const icon = document.querySelector('.ft-searchbox__icon')!
      const inputBox = input.getBoundingClientRect()
      const iconBox = icon.getBoundingClientRect()
      const flow = document.querySelector('.react-flow')!
      return {
        iconRight: iconBox.right,
        contentLeft: inputBox.x + Number.parseFloat(getComputedStyle(input).paddingLeft),
        paddingLeft: getComputedStyle(input).paddingLeft,
        iconPointerEvents: getComputedStyle(icon).pointerEvents,
        light: getComputedStyle(flow).backgroundColor,
        tokens: getComputedStyle(document.querySelector('.ft-stormpage')!).getPropertyValue('--ft-canvas-bg').trim()
      }
    })
    expect(Number.parseFloat(geometry.paddingLeft)).toBeGreaterThanOrEqual(30)
    expect(geometry.iconRight + 6).toBeLessThanOrEqual(geometry.contentLeft)
    expect(geometry.iconPointerEvents).toBe('none')
    expect(geometry.light).toBe('rgb(246, 246, 243)')
    expect(geometry.tokens).toBe('#f6f6f3')

    const before = await page.locator('.react-flow__node').evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.getAttribute('data-id'), (node as HTMLElement).style.transform]))
    )
    await search.fill('视觉语言')
    await expect(page.getByTestId('brainstorm-visible-count')).toHaveText('显示 1 / 4')
    await expect(page.locator('.ft-mind-node')).toHaveCount(1)
    await search.focus()
    const focused = await page.evaluate(() => {
      const element = document.querySelector('.ft-searchbox__input')!
      return {
        focused: document.activeElement === element,
        outline: getComputedStyle(element).outlineStyle,
        border: getComputedStyle(element).borderColor,
        shadow: getComputedStyle(element).boxShadow
      }
    })
    expect(focused.focused).toBe(true)
    expect(focused.outline).toBe('none')
    expect(focused.shadow).not.toBe('none')
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.querySelector('.ft-searchbox__input')!).borderColor)
      )
      // 外观对比度基线：浅色焦点环使用加深的品牌焦点色，而不是旧的 brand 500。
      .toBe('rgb(14, 54, 113)')
    const remaining = await page.locator('.react-flow__node').evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.getAttribute('data-id'), (node as HTMLElement).style.transform]))
    )
    for (const [id, transform] of Object.entries(remaining)) expect(transform).toBe(before[id])

    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(page.locator('.ft-mind-node')).toHaveCount(4)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(150)
    const dark = await page.evaluate(() => {
      const flow = document.querySelector('.react-flow')!
      return {
        background: getComputedStyle(flow).backgroundColor,
        token: getComputedStyle(document.querySelector('.ft-stormpage')!).getPropertyValue('--ft-canvas-bg').trim(),
        card: getComputedStyle(document.querySelector('.ft-mind-node')!).backgroundColor
      }
    })
    expect(dark.background).toBe('rgb(24, 25, 28)')
    expect(dark.token).toBe('#18191c')
    expect(dark.card).not.toBe(geometry.light)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await setWindowSize(context, 1180, 720)
    await page.waitForTimeout(200)
    const narrowGeometry = await page.evaluate(() => {
      const input = document.querySelector('.ft-searchbox__input')!
      const icon = document.querySelector('.ft-searchbox__icon')!
      const inputBox = input.getBoundingClientRect()
      const iconBox = icon.getBoundingClientRect()
      return {
        gap: inputBox.x + Number.parseFloat(getComputedStyle(input).paddingLeft) - iconBox.right,
        overflow: document.documentElement.scrollWidth - window.innerWidth
      }
    })
    expect(narrowGeometry.gap).toBeGreaterThanOrEqual(6)
    expect(narrowGeometry.overflow).toBeLessThanOrEqual(1)
    expect(context.consoleErrors).toEqual([])
    await page.screenshot({ path: 'test-results/brainstorm-v254-desktop.png' })
  } finally {
    await context.close()
  }
})
