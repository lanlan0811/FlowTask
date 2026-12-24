import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('appearance runtime visual check', async () => {
  const context = await launchApp()
  const { page, app } = context
  const out = path.resolve('.dsh/evidence/appearance-final/runtime')
  fs.mkdirSync(out, { recursive: true })
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    const seeded = await page.evaluate(async () => {
      const task = await window.flowtask.tasks.create({
        title: '外观系统验证任务',
        description: '验证浅色壁纸、毛玻璃与配色切换时的可读性。',
        priority: 'high',
        acceptanceCriteria: [{ content: '浅色壁纸与毛玻璃显示正常' }]
      })
      await window.flowtask.tasks.create({ parentId: task.id, title: '检查设置页外观分区' })
      await window.flowtask.tasks.create({ parentId: task.id, title: '检查深色主题与页面回归' })
      const storm = await window.flowtask.brainstorm.create({
        title: '外观系统方案风暴',
        seedIdea: '浅色壁纸与毛玻璃'
      })
      return { stormId: storm.brainstorm.id }
    })
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920)
    })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    const image = page.getByTestId('appearance-wallpaper-image')
    await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(1672)
    console.log('light tokens', await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      const card = document.querySelector('.ft-card')
      const sidebar = document.querySelector('.ft-sidebar')
      const plate = document.querySelector('.ft-glass-plate')
      return {
        theme: document.documentElement.dataset.theme,
        glass: document.documentElement.dataset.glass,
        primary: root.getPropertyValue('--primary').trim(),
        blurVar: root.getPropertyValue('--ft-glass-blur').trim(),
        cardBg: card ? getComputedStyle(card).backgroundColor : null,
        sidebarBg: sidebar ? getComputedStyle(sidebar).backgroundColor : null,
        plateBg: plate ? getComputedStyle(plate).backgroundColor : null,
        plateFilter: plate ? getComputedStyle(plate).backdropFilter : null,
        mainBg: getComputedStyle(document.querySelector('.ft-main')!).backgroundColor
      }
    }))
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(out, 'light-ocean-tasks.png') })

    await page.getByTestId('nav-settings').click()
    await page.getByRole('heading', { name: '设置' }).waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(out, 'light-ocean-settings.png') })

    await page.evaluate(() => window.flowtask.settings.updatePreferences({ colorPalette: 'jade' }))
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
    console.log('jade primary', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()))

    await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'dark' }))
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
    await expect(page.getByTestId('appearance-wallpaper-image')).toHaveCount(0)
    await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(1)
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(out, 'dark-jade-tasks.png') })
    await page.getByTestId('nav-settings').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'dark-jade-settings.png') })

    await page.evaluate(() => window.flowtask.settings.updatePreferences({ glassEnabled: false, glassBlurPx: 24, colorPalette: 'ocean' }))
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
    await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'dark-glass-off-tasks.png') })

    await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'light', glassEnabled: true }))
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim())).toBe('24px')
    console.log('light blur24', await page.evaluate(() => {
      const plate = document.querySelector('.ft-glass-plate')
      return plate ? getComputedStyle(plate).backdropFilter : null
    }))
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(out, 'light-ocean-blur24-tasks.png') })

    await page.evaluate(() => window.flowtask.settings.updatePreferences({ wallpaper: { source: 'none' } }))
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'none')
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'light-none-tasks.png') })

    // system preference follows matchMedia live and does not fetch a wallpaper in dark
    await page.evaluate(() =>
      window.flowtask.settings.updatePreferences({
        theme: 'system',
        wallpaper: { source: 'bundled', id: null }
      })
    )
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
    requests.length = 0
    await page.waitForTimeout(300)
    expect(requests.filter((url) => url.startsWith('flowtask-wallpaper:'))).toEqual([])
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await expect
      .poll(() => page.getByTestId('appearance-wallpaper-image').evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(1672)

    // Shared workbench remains an opaque geometry-stable island.
    await page.evaluate((id) => { location.hash = `#/brainstorms/${id}` }, seeded.stormId)
    await page.locator('.ft-graphscroll').waitFor()
    const island = await page.evaluate(() => {
      const graph = document.querySelector('.ft-graphscroll')!
      const aside = document.querySelector('.ft-stormaside')!
      const map = document.querySelector('.ft-mindmap')!
      return {
        wrapper: getComputedStyle(document.querySelector('.ft-appearance-island')!).backgroundColor,
        graph: getComputedStyle(graph).backgroundColor,
        aside: getComputedStyle(aside).backgroundColor,
        map: getComputedStyle(map).backgroundColor
      }
    })
    console.log('island', island)
    expect(island).toEqual({
      wrapper: 'rgb(248, 249, 250)',
      graph: 'rgb(246, 246, 243)',
      aside: 'rgb(255, 255, 255)',
      map: 'rgb(246, 246, 243)'
    })

    const expectedPrimary: Record<string, { light: string; dark: string }> = {
      ocean: { light: '#185abc', dark: '#8ab4f8' },
      jade: { light: '#07544c', dark: '#70d6c7' },
      violet: { light: '#4a2f90', dark: '#c4b0ff' },
      amber: { light: '#703500', dark: '#f2be7b' },
      rose: { light: '#8a1d3a', dark: '#f2a2bb' },
      graphite: { light: '#2e3c49', dark: '#b6c6d6' }
    }
    for (const theme of ['light', 'dark'] as const) {
      for (const [colorPalette, expected] of Object.entries(expectedPrimary)) {
        await page.evaluate(
          ({ theme, colorPalette }) =>
            window.flowtask.settings.updatePreferences({ theme, colorPalette }),
          { theme, colorPalette }
        )
        await expect(page.locator('html')).toHaveAttribute('data-palette', colorPalette)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await expect
          .poll(() =>
            page.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
            )
          )
          .toBe(expected[theme])
      }
    }
    await page.evaluate(() =>
      window.flowtask.settings.updatePreferences({ theme: 'light', colorPalette: 'ocean' })
    )
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
