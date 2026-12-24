import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('appearance service smoke', async () => {
  const context = await launchApp()
  const { page, app } = context
  page.on('console', (message) => console.log('[renderer]', message.text()))
  page.on('response', (response) => {
    if (response.status() === 404) console.log('[404]', response.url())
  })
  page.on('pageerror', (error) => console.log('[pageerror]', error.message))
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    const prefs = await page.evaluate(() => window.flowtask.settings.get())
    console.log('prefs', JSON.stringify(prefs.preferences))
    const catalog = await page.evaluate(() => window.flowtask.appearance.catalog({}))
    console.log('catalog', JSON.stringify(catalog))
    expect(catalog.items.map((item) => item.name)).toEqual(expect.arrayContaining(['1', '2']))
    expect(catalog.effective.kind).toBe('available')
    const loaded = await page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight }
    }, catalog.effective.wallpaper!.imageUrl)
    console.log('loaded', loaded)
    expect(loaded).toEqual({ width: 1672, height: 941 })

    const heicPath = path.resolve('apps/desktop/src/main/__tests__/fixtures/appearance/sample.heic')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, heicPath)
    const imported = await page.evaluate(() => window.flowtask.appearance.importWallpaper({}))
    console.log('imported', imported.cancelled, imported.imported?.format, imported.catalog.effective.kind)
    expect(imported.imported?.format).toBe('heic')
    expect(imported.catalog.effective).toMatchObject({ kind: 'available', wallpaper: { format: 'heic' } })
    const heicLoaded = await page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight }
    }, imported.imported!.imageUrl)
    console.log('heic loaded', heicLoaded)
    expect(heicLoaded).toEqual({ width: 1280, height: 854 })
    // 给渲染层背景缩略图一次完成加载的机会，再直接调 service 删除；
    // 真实 UI 删除会 await invalidate，这里先等待避免把在途缩略图请求误判为 404 回归。
    await page.waitForTimeout(500)

    const deleted = await page.evaluate(
      (id) => window.flowtask.appearance.deleteWallpaper({ wallpaperId: id }),
      imported.imported!.id
    )
    // 本用例直接调 service 而不是走 UI 删除；同步让渲染层目录缓存失效，
    // 避免旧目录仍请求已删除资产的缩略图（那是真实 UI 删除流程会立即做的）。
    await page.evaluate(() => window.__flowtaskQueryClient?.resetQueries({ queryKey: ['appearance'] }))
    await page.waitForTimeout(300)
    console.log('deleted effective', deleted.effective.kind, deleted.effective.wallpaper?.name)
    expect(deleted.effective.kind).toBe('available')
    expect(deleted.effective.wallpaper?.source).toBe('bundled')
    const after = await page.evaluate(() => window.flowtask.settings.get())
    expect(after.preferences.wallpaper).toEqual({ source: 'bundled', id: null })
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
