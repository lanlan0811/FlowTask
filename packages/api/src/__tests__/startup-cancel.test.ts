import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createCore } from '@flowtask/core'
import { LocalApiServer } from '../index'

describe('本地 API 可取消启动', () => {
  it('取消后不留下监听或运行记录，之后仍可正常启动', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-api-cancel-'))
    const core = createCore({ dataDir: dir })
    const server = new LocalApiServer(core, core.configStore, { version: 'test' })
    try {
      const controller = new AbortController()
      const starting = server.start(controller.signal)
      controller.abort(new Error('本地 API 启动超时'))
      await expect(starting).rejects.toThrow('本地 API 启动超时')
      expect(server.isRunning).toBe(false)
      expect(server.port).toBeNull()
      expect(fs.existsSync(path.join(dir, 'server.json'))).toBe(false)

      const port = await server.start()
      expect(port).toBeGreaterThan(0)
      expect(server.isRunning).toBe(true)
    } finally {
      await server.stop().catch(() => undefined)
      core.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
