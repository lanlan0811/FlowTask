import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

const VIDEO_FIXTURE = path.resolve(
  'apps/desktop/src/main/__tests__/fixtures/appearance/sample.mp4'
)

function readPreferences(dataDir: string): Record<string, unknown> {
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) as {
    preferences: Record<string, unknown>
  }
  return config.preferences
}

test('journey 3：液态外观、壁纸与模糊偏好的真实渲染和重启保持', async () => {
  const first = await launchApp({ keepData: true })
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  let third: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    await test.step('默认外观与设置交互', async () => {
      const { page } = first
      await page.getByRole('heading', { name: '任务' }).waitFor()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active', {
        timeout: 45_000
      })
      await expect(page.locator('html')).toHaveAttribute('data-liquid', 'on')
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      const liquid = await page.evaluate(() => {
        const layer = document.querySelector('.ft-liquid-layer') as HTMLElement
        const card = document.querySelector('.ft-card') as HTMLElement
        return {
          layerBackground: getComputedStyle(layer).backgroundColor,
          bloomAnimation: getComputedStyle(
            document.querySelector('.ft-liquid-bloom--one') as HTMLElement
          ).animationName,
          ribbonAnimation: getComputedStyle(
            document.querySelector('.ft-liquid-ribbon') as HTMLElement
          ).animationName,
          cardImage: getComputedStyle(card).backgroundImage,
          cardShadow: getComputedStyle(card).boxShadow,
          glow: getComputedStyle(document.documentElement).getPropertyValue('--ft-liquid-glow-a').trim()
        }
      })
      expect(liquid.layerBackground).toBe('rgba(0, 0, 0, 0)')
      expect(liquid.bloomAnimation).toBe('ft-liquid-bloom-a')
      expect(liquid.ribbonAnimation).toBe('ft-liquid-ribbon-turn')
      expect(liquid.cardImage).toContain('linear-gradient')
      expect(liquid.cardShadow).toContain('inset')
      expect(liquid.glow).not.toBe('')
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth)
        )
        .toBe(1672)
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim())
        )
        .toBe('16px')

      await page.getByTestId('nav-settings').click()
      await page.getByRole('heading', { name: '设置' }).waitFor()
      await page.locator('#appearance').scrollIntoViewIfNeeded()
      await page.getByRole('radio', { name: '青岚配色' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
          )
        )
        .toBe('#07544c')

      await page.getByRole('radio', { name: '黑色' }).click()
      await expect(page.locator('html')).toHaveClass(/dark/)
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
      await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
      await page.getByRole('radio', { name: '浅色' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active', {
        timeout: 45_000
      })

      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              getComputedStyle(document.querySelector('.ft-liquid-bloom--one') as HTMLElement)
                .animationName
          )
        )
        .toBe('ft-liquid-bloom-a')
      const materialWithoutBlur = await page.evaluate(() => ({
        layerBackground: getComputedStyle(document.querySelector('.ft-liquid-layer') as HTMLElement)
          .backgroundColor,
        cardImage: getComputedStyle(document.querySelector('.ft-card') as HTMLElement).backgroundImage,
        cardBackground: getComputedStyle(document.querySelector('.ft-card') as HTMLElement)
          .backgroundColor
      }))
      expect(materialWithoutBlur.layerBackground).not.toBe('rgba(0, 0, 0, 0)')
      expect(materialWithoutBlur.cardImage).toContain('linear-gradient')
      expect(materialWithoutBlur.cardBackground).toMatch(/rgba\(/)
      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(1)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      await expect
        .poll(() => readPreferences(first.dataDir).glassEnabled, { timeout: 15_000 })
        .toBe(true)
      await expect(page.getByRole('switch', { name: '毛玻璃效果' })).toBeChecked()
      await page.waitForTimeout(250)

      const slider = page.getByRole('slider', { name: '模糊度' })
      await slider.focus()
      await slider.press('Home')
      await expect
        .poll(() => readPreferences(first.dataDir).glassBlurPx, { timeout: 30_000 })
        .toBe(0)
      await expect
        .poll(() => first.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
        .toBe('0px')
      await expect(slider).toBeEnabled()
      await slider.press('End')
      await expect
        .poll(() => readPreferences(first.dataDir).glassBlurPx, { timeout: 30_000 })
        .toBe(32)
      await expect
        .poll(() => first.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
        .toBe('32px')
      await expect
        .poll(() =>
          page.evaluate(() => {
            const plate = document.querySelector('.ft-glass-plate')
            return plate ? getComputedStyle(plate).backdropFilter : ''
          })
        )
        .toContain('blur(32px)')
      await expect(slider).toHaveAttribute('aria-valuetext', '32 像素')

      const secondWallpaper = page.getByRole('radio', { name: /^第 2 张壁纸（内置/ })
      await secondWallpaper.click()
      await expect(secondWallpaper).toBeChecked()
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).src)
        )
        .toContain('b_')
    })

    const { dataDir, userDataDir } = first
    await first.close()

    second = await launchApp({ dataDir, userDataDir, keepData: true })
    await test.step('重启后恢复设置与真实渲染', async () => {
      const page = second!.page
      await page.getByRole('heading', { name: '任务' }).waitFor()
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active', {
        timeout: 45_000
      })
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim())
        )
        .toBe('32px')
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth)
        )
        .toBe(1672)

      await page.getByTestId('nav-settings').click()
      await page.locator('#appearance').scrollIntoViewIfNeeded()
      await expect(page.getByRole('radio', { name: '青岚配色' })).toBeChecked()
      await expect(page.getByRole('slider', { name: '模糊度' })).toHaveValue('32')
      await expect(page.getByRole('radio', { name: /^第 2 张壁纸（内置/ })).toBeChecked()
      await expect(page.getByRole('radio', { name: '暮紫配色' })).not.toBeChecked()

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              getComputedStyle(document.querySelector('.ft-liquid-bloom--one') as HTMLElement)
                .animationName
          )
        )
        .toBe('none')
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              getComputedStyle(document.querySelector('.ft-liquid-ribbon') as HTMLElement)
                .animationName
          )
        )
        .toBe('none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })

      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      await expect
        .poll(() => readPreferences(dataDir).glassEnabled, { timeout: 30_000 })
        .toBe(false)
      const noBlur = await page.evaluate(() => {
        const card = document.querySelector('.ft-card') as HTMLElement
        const blurred = [...document.querySelectorAll<HTMLElement>('.ft-app *')].filter(
          (element) => getComputedStyle(element).backdropFilter !== 'none'
        )
        return {
          cardImage: getComputedStyle(card).backgroundImage,
          blurred: blurred.map((element) => element.className).slice(0, 5)
        }
      })
      expect(noBlur.cardImage).toContain('linear-gradient')
      expect(noBlur.blurred).toEqual([])
    })

    await test.step('导入真实 MP4，验证解码播放、分段传输与封面回退条件', async () => {
      const page = second!.page
      await second!.app.evaluate(({ dialog }, filePath) => {
        const target = dialog as unknown as {
          showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }>
        }
        target.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      }, VIDEO_FIXTURE)
      await page.getByTestId('wallpaper-import-button').click()
      const option = page.getByRole('radio', { name: /MP4 视频/ })
      await expect(option).toBeChecked({ timeout: 60_000 })
      await expect(page.getByTestId('wallpaper-video-hint')).toContainText('减少动态效果')
      const video = page.getByTestId('appearance-wallpaper-video')
      await expect(video).toHaveAttribute('data-playing', 'true', { timeout: 30_000 })
      const media = await video.evaluate((element) => {
        const media = element as HTMLVideoElement
        return {
          muted: media.muted,
          loop: media.loop,
          controls: media.controls,
          paused: media.paused
        }
      })
      expect(media).toEqual({ muted: true, loop: true, controls: false, paused: false })
      await expect
        .poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime), {
          timeout: 15_000
        })
        .toBeGreaterThan(0.05)
      const range = await page.evaluate(async () => {
        const catalog = await window.flowtask.appearance.catalog({})
        const url = catalog.effective.wallpaper?.imageUrl
        if (!url) return null
        const response = await fetch(url, { headers: { Range: 'bytes=0-99' } })
        return {
          status: response.status,
          contentRange: response.headers.get('content-range'),
          length: (await response.arrayBuffer()).byteLength
        }
      })
      expect(range).toMatchObject({ status: 206, length: 100 })
      expect(range?.contentRange).toMatch(/^bytes 0-99\/\d+$/)

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(video).toHaveCount(0)
      await expect(page.getByTestId('appearance-wallpaper-image')).toHaveAttribute(
        'src',
        /variant=poster/
      )
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await expect(video).toHaveAttribute('data-playing', 'true', { timeout: 30_000 })
      expect(second.consoleErrors).toEqual([])
    })

    await second.close()
    second = null
    third = await launchApp({ dataDir, userDataDir })
    await test.step('关闭毛玻璃并重启后液态材质仍保持且无背景模糊', async () => {
      const page = third!.page
      await page.getByRole('heading', { name: '任务' }).waitFor()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
      await expect(page.locator('html')).toHaveAttribute('data-liquid', 'on')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      const material = await page.evaluate(() => ({
        cardImage: getComputedStyle(document.querySelector('.ft-card') as HTMLElement).backgroundImage,
        bloom: getComputedStyle(document.querySelector('.ft-liquid-bloom--one') as HTMLElement)
          .animationName
      }))
      expect(material.cardImage).toContain('linear-gradient')
      expect(material.bloom).toBe('ft-liquid-bloom-a')
      const video = page.getByTestId('appearance-wallpaper-video')
      await expect(video).toHaveAttribute('data-playing', 'true', { timeout: 45_000 })
      await expect
        .poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime), {
          timeout: 15_000
        })
        .toBeGreaterThan(0.05)
      await page.getByTestId('nav-settings').click()
      await page.locator('#appearance').scrollIntoViewIfNeeded()
      const option = page.getByRole('radio', { name: /MP4 视频/ })
      await expect(option).toBeChecked()
      const wallpaperId = await option.getAttribute('value')
      expect(wallpaperId).toBeTruthy()
      await page.getByTestId(`wallpaper-delete-${wallpaperId}`).click()
      await page.getByRole('button', { name: '确认删除' }).click()
      await expect(option).toHaveCount(0)
      await expect(video).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active', {
        timeout: 30_000
      })
      expect(third.consoleErrors).toEqual([])
    })
  } finally {
    await first.app.close().catch(() => undefined)
    if (second) await second.close().catch(() => undefined)
    if (third) await third.close().catch(() => undefined)
  }
})
