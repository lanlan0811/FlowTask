import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalizeWallpaperInWorker } from '../appearance/wallpaper-worker-client'

describe('壁纸解码隔离', () => {
  it('Worker 超时会被终止并返回可识别的 decode-timeout', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-wallpaper-worker-'))
    const workerPath = path.join(dir, 'hang.cjs')
    await fs.writeFile(workerPath, 'setInterval(() => {}, 1000)\n')
    try {
      const started = Date.now()
      await expect(
        normalizeWallpaperInWorker(new Uint8Array([1, 2, 3]), { workerPath, timeoutMs: 80 })
      ).rejects.toMatchObject({ reason: 'decode-timeout' })
      expect(Date.now() - started).toBeLessThan(3000)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
