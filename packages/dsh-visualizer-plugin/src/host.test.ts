import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { apply, inject, resolveVisualizerDbPath, ROUTE_AUTH } from './host'
import type { SessionQueryLike } from './protocol'

describe('DSH Visualizer Host 接线', () => {
  it('只读路由要求 DSH 所有者认证，并注入 webServer/sessionQuery', () => {
    expect(inject).toEqual(['webServer', 'sessionQuery'])
    expect(ROUTE_AUTH).toBe('required')
  })

  it('数据库路径遵循配置、DSH_HOME、默认目录优先级', () => {
    expect(resolveVisualizerDbPath({ dbPath: 'C:/custom/db.sqlite' }, {}, 'C:/home'))
      .toContain('custom')
    expect(resolveVisualizerDbPath({}, { DSH_HOME: 'C:/dsh-home' }, 'C:/home'))
      .toBe(path.join('C:/dsh-home', 'state', 'flowtask-visualizer', 'visualizer.sqlite'))
    expect(resolveVisualizerDbPath({}, {}, 'C:/home'))
      .toBe(path.join('C:/home', '.dsh', 'state', 'flowtask-visualizer', 'visualizer.sqlite'))
  })

  it('注册同源前缀路由，并在卸载时清理监听与路由', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-visualizer-host-'))
    let route:
      | {
          kind: string
          path: string
          auth: string
        }
      | undefined
    const off = vi.fn()
    let disposeEffect: (() => void) | undefined
    const query: SessionQueryLike = {
      async listSessions() {
        return []
      },
      async readSession() {
        throw new Error('not used')
      }
    }
    apply(
      {
        webServer: {
          register(value) {
            route = value
            return () => undefined
          }
        },
        sessionQuery: query,
        on: () => off,
        effect: (callback) => {
          disposeEffect = callback()
        },
        get: () => undefined
      },
      { dbPath: path.join(directory, 'visualizer.sqlite') }
    )
    expect(route?.path).toBe('/flowtask-visualizer/api')
    expect(route?.auth).toBe('required')
    expect(route?.kind).toBe('prefix')
    await new Promise((resolve) => setTimeout(resolve, 50))
    disposeEffect?.()
    expect(off).toHaveBeenCalled()
    fs.rmSync(directory, { recursive: true, force: true })
  })
})
