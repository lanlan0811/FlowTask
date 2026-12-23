import { expect, test, type Page } from '@playwright/test'
import { connectMcp, ensureBrainstormAsideOpen, launchApp, rest } from './app-context'

type StormDetail = {
  brainstorm: { stage: string }
  nodes: Array<{ id: string; content: string }>
  rounds: Array<{ id: string }>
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
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  return stormId!
}

async function addNode(page: Page, content: string): Promise<void> {
  await page.getByTestId('brainstorm-add-node').click()
  await page.locator('#brainstorm-node-content').fill(content)
  await page.getByRole('button', { name: '创建节点' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.react-flow__node').filter({ hasText: content })).toBeVisible()
}

async function measureLayout(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { width: Math.round(box.width), height: Math.round(box.height) }
    }
    const storm = document.querySelector('.ft-stormpage') as HTMLElement | null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      documentScrollWidth: document.documentElement.scrollWidth,
      stormScrollWidth: storm?.scrollWidth ?? 0,
      stormClientWidth: storm?.clientWidth ?? 0,
      stormScrollHeight: storm?.scrollHeight ?? 0,
      stormClientHeight: storm?.clientHeight ?? 0,
      graph: rect('.ft-graphscroll'),
      flow: rect('.react-flow')
    }
  })
}

async function setWindowSize(context: Awaited<ReturnType<typeof launchApp>>, width: number, height: number) {
  await context.app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
  }, { width, height })
}

test('v2.5.1：页头去重、右侧阶段进度与 1366×705 画布尺寸', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await setWindowSize(context, 1366, 705)
    const seedMarker = '种子根节点唯一标记'
    const seed = `${seedMarker}：${'触发入口位置、根任务归属、会话生命周期与失败隔离。'.repeat(10)}`
    const stormId = await createStorm(page, 'v2.5.1 画布优先验收', seed)

    const before = await measureLayout(page)
    expect(before.flow?.height ?? 0).toBeGreaterThanOrEqual(360)
    expect(before.graph?.width ?? 0).toBeGreaterThanOrEqual(690)
    expect(before.stormScrollWidth).toBeLessThanOrEqual(before.stormClientWidth + 1)
    expect(before.stormScrollHeight).toBeLessThanOrEqual(before.stormClientHeight + 1)
    expect(before.documentScrollWidth).toBeLessThanOrEqual(before.viewport.width)

    const head = page.locator('.ft-stormhead')
    await expect(head).not.toContainText(seedMarker)
    await expect(head).not.toContainText('外部 AI 只能提议，以下正式内容均由用户采纳')
    await expect(page.locator('.ft-stormhead-desc')).toHaveCount(0)
    await expect(page.locator('.ft-stages2')).toHaveCount(0)
    await expect(page.locator('.ft-guide')).toHaveCount(0)
    await expect(page.locator('.react-flow__node').filter({ hasText: seedMarker })).toBeVisible()

    const aside = page.locator('#brainstorm-aside')
    const progress = aside.locator('.ft-progress')
    await expect(progress).toBeVisible()
    await expect(progress.getByRole('group', { name: '推进阶段' })).toBeVisible()
    await expect(progress.getByTestId('brainstorm-drift')).toContainText('尚未定稿')
    await expect(head.getByRole('group', { name: '推进阶段' })).toHaveCount(0)

    await progress.getByRole('button', { name: '澄清', exact: true }).click()
    await expect(progress.getByRole('button', { name: '澄清', exact: true })).toHaveAttribute('aria-current', 'step')
    await expect
      .poll(async () => (await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)).brainstorm.stage)
      .toBe('clarify')

    await addNode(page, '离线可用')
    const undo = progress.getByRole('button', { name: /撤销：新建/ })
    await expect(undo).toBeVisible()
    await undo.click()
    await expect(page.locator('.react-flow__node').filter({ hasText: '离线可用' })).toHaveCount(0)
    await addNode(page, '离线可用')

    await page.getByTestId('brainstorm-finalize').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    const acknowledgement = page.getByRole('checkbox', { name: /我已阅读以上提示/ })
    if (await acknowledgement.isVisible()) await acknowledgement.check()
    await page.locator('#finalize-note').fill('布局验收 v1')
    await page.getByTestId('brainstorm-finalize-confirm').click()
    await expect(page.getByText(/已生成定稿版本/)).toBeVisible()
    await expect(progress.getByTestId('brainstorm-drift')).toContainText('与最新版本 v1 一致')

    await page.getByRole('tab', { name: '大纲' }).click()
    await page.locator('.ft-outline-main').filter({ hasText: '离线可用' }).click()
    await page.locator('#brainstorm-node-content').fill('离线可用（修订）')
    await page.getByRole('button', { name: '保存节点' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(progress.getByTestId('brainstorm-drift')).toContainText('草稿已偏离 v1')

    await page.getByRole('button', { name: '归档', exact: true }).click()
    await expect(page.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
    await expect(progress.getByTestId('brainstorm-drift')).toContainText('已归档：只读')
    await expect(progress.getByRole('group', { name: '推进阶段' }).getByRole('button', { name: '想法', exact: true })).toBeDisabled()
    await expect(page.getByTestId('brainstorm-add-node')).toBeDisabled()

    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(page.getByTestId('brainstorm-add-node')).toBeEnabled()
    await expect(progress.getByTestId('brainstorm-drift')).not.toContainText('已归档：只读')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})

test('v2.5.1：筛选、画布说明、侧栏收放、Esc 与状态保持', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await setWindowSize(context, 1366, 705)
    const stormId = await createStorm(page, 'v2.5.1 筛选与侧栏', '验证筛选、说明、侧栏和状态保持')
    await addNode(page, '离线可用')

    await page.getByRole('tab', { name: '轮次' }).click()
    await page.locator('select[aria-label="主持模板"]').selectOption('clarify')
    await page.getByLabel('轮次标题').fill('澄清离线场景')
    await page.getByRole('button', { name: '开始本轮' }).click()
    await expect(page.getByRole('button', { name: '复制本轮提示词' })).toBeVisible()
    const roundId = (await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)).rounds[0]!.id

    const mcp = await connectMcp(context, 'e2e-v251')
    try {
      await mcp.callTool({
        name: 'manage_brainstorms',
        arguments: {
          action: 'propose_nodes',
          brainstormId: stormId,
          roundId,
          nodes: [{ tempId: 'external', parentId: null, type: 'idea', content: '外部提议：离线场景提示' }]
        }
      })
    } finally {
      await mcp.close()
    }
    await expect(page.getByTestId('brainstorm-visible-count')).toHaveText('显示 3 / 3')

    const filterTrigger = page.getByTestId('brainstorm-filter-trigger')
    const count = page.getByTestId('brainstorm-visible-count')
    await filterTrigger.click()
    const filterDialog = page.getByRole('dialog', { name: '筛选节点' })
    await expect(filterDialog).toBeVisible()
    await filterDialog.getByLabel('按节点类型筛选').selectOption('requirement')
    await expect(filterTrigger).toHaveAttribute('aria-label', '筛选，已启用 1 项')
    await page.keyboard.press('Escape')
    await expect(filterDialog).toBeHidden()
    await expect(filterTrigger).toBeFocused()
    await expect(count).toHaveText('显示 1 / 3')
    await expect(page.locator('.react-flow__node')).toHaveCount(1)

    await page.getByRole('tab', { name: '大纲' }).click()
    await expect(page.locator('.ft-outline-main')).toHaveCount(1)
    await expect(page.locator('.ft-outline-main')).toContainText('离线可用')

    await filterTrigger.click()
    await filterDialog.getByLabel('按节点类型筛选').selectOption('all')
    await filterDialog.getByLabel('按节点状态筛选').selectOption('proposed')
    await page.keyboard.press('Escape')
    await expect(count).toHaveText('显示 1 / 3')
    await expect(page.locator('.ft-outline-main')).toContainText('外部提议：离线场景提示')
    await page.getByRole('tab', { name: /提议箱/ }).click()
    await expect(page.locator('.ft-proposal--proposed')).toHaveCount(1)
    await expect(page.locator('.ft-proposal--proposed')).toContainText('外部提议：离线场景提示')

    await filterTrigger.click()
    await filterDialog.getByLabel('按节点状态筛选').selectOption('all')
    await filterDialog.getByLabel('按来源筛选').selectOption('external')
    await page.keyboard.press('Escape')
    await expect(count).toHaveText('显示 1 / 3')
    await filterTrigger.click()
    await filterDialog.getByLabel('按来源筛选').selectOption('all')
    await filterDialog.getByLabel('按轮次筛选').selectOption(roundId)
    await page.keyboard.press('Escape')
    await expect(count).toHaveText('显示 1 / 3')
    await expect(page.locator('.ft-proposal--proposed')).toHaveCount(1)

    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(count).toHaveText('显示 3 / 3')
    await expect(page.getByTestId('brainstorm-active-filter-count')).toHaveCount(0)
    await expect(page.getByLabel('搜索节点内容')).toHaveValue('')

    const search = page.getByLabel('搜索节点内容')
    await search.fill('离线可用')
    await expect(count).toHaveText('显示 1 / 3')
    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(count).toHaveText('显示 3 / 3')

    const helpButton = page.getByRole('button', { name: '画布说明' })
    await helpButton.click()
    const helpDialog = page.getByRole('dialog', { name: '画布说明详情' })
    await expect(helpDialog).toContainText('虚线节点来自外部 AI 提议')
    await expect(helpDialog).toContainText('节点可拖拽，位置会自动保存')
    await page.keyboard.press('Escape')
    await expect(helpDialog).toBeHidden()
    await expect(helpButton).toBeFocused()

    await page.getByRole('tab', { name: '大纲' }).click()
    await expect(page.getByRole('tab', { name: '大纲' })).toHaveAttribute('aria-selected', 'true')
    await search.fill('离线可用')
    await expect(count).toHaveText('显示 1 / 3')
    const selectedNode = page.locator('.react-flow__node').first()
    await selectedNode.click({ position: { x: 16, y: 16 } })
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)

    const toggle = page.getByTestId('brainstorm-aside-toggle')
    const aside = page.locator('#brainstorm-aside')
    const progressTrigger = page.getByTestId('brainstorm-progress-trigger')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(aside).toBeHidden()
    await expect(progressTrigger).toBeVisible()
    const collapsed = await measureLayout(page)
    expect(collapsed.graph?.width ?? 0).toBeGreaterThanOrEqual(1000)
    expect(collapsed.flow?.height ?? 0).toBeGreaterThanOrEqual(360)
    await expect(search).toHaveValue('离线可用')
    await expect(count).toHaveText('显示 1 / 3')
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)

    await progressTrigger.click()
    const progressDialog = page.getByRole('dialog', { name: '阶段与进展' })
    await expect(progressDialog).toBeVisible()
    await expect(progressDialog.getByTestId('brainstorm-drift')).toContainText('尚未定稿')
    await page.locator('.ft-stormhead h2').click()
    await expect(progressDialog).toBeHidden()

    await progressTrigger.click()
    await expect(progressDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(progressDialog).toBeHidden()
    await expect(progressTrigger).toBeFocused()

    await progressTrigger.click()
    await progressDialog.getByRole('button', { name: '结构化', exact: true }).click()
    await expect(progressDialog).toBeHidden()
    await expect(progressTrigger).toBeFocused()
    await expect(progressTrigger).toHaveAttribute('aria-label', /结构化/)
    await expect
      .poll(async () => (await rest<StormDetail>(context, `/api/brainstorms/${stormId}`)).brainstorm.stage)
      .toBe('structure')
    await expect(search).toHaveValue('离线可用')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(aside).toBeVisible()
    await expect(page.getByRole('tab', { name: '大纲' })).toHaveAttribute('aria-selected', 'true')
    await expect(aside.getByTestId('brainstorm-drift')).toContainText('尚未定稿')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'v2.5.1 筛选与侧栏', exact: true })).toBeVisible()
    await expect(page.locator('#brainstorm-aside')).toBeHidden()
    await expect(page.getByTestId('brainstorm-progress-trigger')).toBeVisible()
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})

test('v2.5.1：1180×720 无偏好默认收起，长标题与长种子不挤压画布', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await setWindowSize(context, 1180, 720)
    const title = '很长的头脑风暴标题用于验证最小窗口下标题换行不会覆盖操作区或挤压画布空间'
    const seedMarker = '长种子唯一标记'
    const seed = `${seedMarker}：${'这是一段很长的种子想法，用于确认页头不再重复渲染它。'.repeat(20)}`
    await createStorm(page, title, seed)

    const toggle = page.getByTestId('brainstorm-aside-toggle')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('#brainstorm-aside')).toBeHidden()
    await expect(page.getByTestId('brainstorm-progress-trigger')).toBeVisible()
    await expect(page.locator('.react-flow__node').filter({ hasText: seedMarker })).toBeVisible()
    await expect(page.locator('.ft-stormhead')).not.toContainText(seedMarker)

    const narrow = await measureLayout(page)
    expect(narrow.graph?.width ?? 0).toBeGreaterThanOrEqual(800)
    expect(narrow.flow?.height ?? 0).toBeGreaterThanOrEqual(340)
    expect(narrow.stormScrollWidth).toBeLessThanOrEqual(narrow.stormClientWidth + 1)
    expect(narrow.stormScrollHeight).toBeLessThanOrEqual(narrow.stormClientHeight + 1)
    expect(narrow.documentScrollWidth).toBeLessThanOrEqual(narrow.viewport.width)
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.ft-stormpage button')].filter(
        (button) => button.getBoundingClientRect().right > window.innerWidth + 1
      ).length
    )
    expect(overflow).toBe(0)

    await page.evaluate(() => localStorage.setItem('flowtask.brainstormAsideCollapsed', 'not-a-boolean'))
    await page.reload()
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.getByTestId('brainstorm-aside-toggle')).toHaveAttribute('aria-expanded', 'false')

    await ensureBrainstormAsideOpen(page)
    await expect(page.getByTestId('brainstorm-aside-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('tab', { name: '提议箱' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.getByTestId('brainstorm-aside-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
