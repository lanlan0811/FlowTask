import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('capture all desktop pages with default appearance in light and dark', async () => {
  const context = await launchApp()
  const { page, app } = context
  const root = path.resolve('.dsh/evidence/appearance-final/pages')
  fs.mkdirSync(root, { recursive: true })
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    const ids = await page.evaluate(async () => {
      const api = window.flowtask
      const root = await api.tasks.create({
        title: '外观系统验证任务',
        description: '用于验证壁纸、毛玻璃和配色切换时的可读性。',
        priority: 'high',
        acceptanceCriteria: [{ content: '浅色壁纸与毛玻璃显示正常' }]
      })
      await api.tasks.create({ parentId: root.id, title: '检查设置页外观分区' })
      await api.tasks.create({ parentId: root.id, title: '检查深色主题与页面回归' })
      const storm = await api.brainstorm.create({
        title: '外观系统方案风暴',
        seedIdea: '为 FlowTask 设计浅色壁纸、毛玻璃与配色切换'
      })
      await api.brainstorm.createNode({
        brainstormId: storm.brainstorm.id,
        expectedRevision: storm.brainstorm.revision,
        type: 'idea',
        content: '浅色主题展示壁纸，深色主题不展示'
      })
      const detail = await api.brainstorm.get({ brainstormId: storm.brainstorm.id })
      await api.brainstorm.createNode({
        brainstormId: storm.brainstorm.id,
        expectedRevision: detail.brainstorm.revision,
        type: 'requirement',
        content: '毛玻璃模糊度可以调节'
      })
      return { taskId: root.id, stormId: storm.brainstorm.id }
    })

    const routes: Array<{ name: string; hash: string }> = [
      { name: 'tasks-overview', hash: '#/tasks' },
      { name: 'task-detail', hash: `#/tasks/${ids.taskId}` },
      { name: 'brainstorms', hash: '#/brainstorms' },
      { name: 'brainstorm-canvas', hash: `#/brainstorms/${ids.stormId}` },
      { name: 'cognitive', hash: '#/cognitive' },
      { name: 'delivery-gate', hash: '#/delivery-gate' },
      { name: 'templates', hash: '#/templates' },
      { name: 'logs', hash: '#/logs' },
      { name: 'mcp', hash: '#/mcp' },
      { name: 'dsh-plugin', hash: '#/dsh-plugin' },
      { name: 'settings', hash: '#/settings' }
    ]

    const sizes = [
      { name: '1440x920', width: 1440, height: 920 },
      { name: '1180x720', width: 1180, height: 720 }
    ]

    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => window.flowtask.settings.updatePreferences({ theme: value }), theme)
      await page.waitForFunction((value) => document.documentElement.classList.contains('dark') === (value === 'dark'), theme)
      for (const size of sizes) {
        await app.evaluate(({ BrowserWindow }, dims) => {
          BrowserWindow.getAllWindows()[0]?.setContentSize(dims.width, dims.height)
        }, size)
        await page.waitForTimeout(150)
        for (const route of routes) {
          if (size.name === '1180x720' && !['tasks-overview', 'brainstorm-canvas', 'settings', 'logs'].includes(route.name)) continue
          await page.evaluate((hash) => { window.location.hash = hash }, route.hash)
          await page.waitForTimeout(300)
          const dir = path.join(root, size.name, theme)
          fs.mkdirSync(dir, { recursive: true })
          await page.screenshot({ path: path.join(dir, `${route.name}.png`) })
        }
      }
    }
    fs.writeFileSync(path.join(root, 'page-dom.json'), JSON.stringify(ids, null, 2))
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
