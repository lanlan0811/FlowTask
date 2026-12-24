import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('appearance service smoke', async () => {
  const context = await launchApp()
  const { page, app } = context
  page.on('console', (message) => console.log('[renderer]', message.text()))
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

    const deleted = await page.evaluate(
      (id) => window.flowtask.appearance.deleteWallpaper({ wallpaperId: id }),
      imported.imported!.id
    )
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
