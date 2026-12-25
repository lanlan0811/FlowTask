import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../config-store'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('配置修订号与偏好 CAS', () => {
  it('每次写入推进 revision，旧修订的 updatePreferencesIfRevision 不写入', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-config-revision-'))
    dirs.push(dir)
    const store = new ConfigStore(dir)
    expect(store.load().revision).toBe(0)
    const first = store.updatePreferences({ theme: 'dark' })
    expect(first.revision).toBe(1)
    expect(store.updatePreferencesIfRevision({ theme: 'light' }, 0)).toBeNull()
    expect(store.get().preferences.theme).toBe('dark')
    const second = store.updatePreferencesIfRevision({ theme: 'light' }, 1)
    expect(second?.revision).toBe(2)
    expect(store.get().preferences.theme).toBe('light')
    expect(store.rotateToken().revision).toBe(3)
    expect(store.setPort(4567).revision).toBe(4)
  })

  it('旧 config.json 缺少 revision 时按 0 兼容加载', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-config-revision-'))
    dirs.push(dir)
    const store = new ConfigStore(dir)
    store.load()
    const raw = JSON.parse(fs.readFileSync(store.configPath, 'utf8')) as Record<string, unknown>
    delete raw.revision
    fs.writeFileSync(store.configPath, JSON.stringify(raw), 'utf8')
    const loaded = new ConfigStore(dir)
    expect(loaded.load().revision).toBe(0)
    expect(loaded.updatePreferences({ glassBlurPx: 8 }).revision).toBe(1)
  })
})
