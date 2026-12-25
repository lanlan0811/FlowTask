import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackendRuntimeLog, boundedErrorText } from '../backend-runtime-log'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 })
  }
})

describe('后台生命周期诊断日志', () => {
  it('日志超限时轮转且只保留配置份数', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-backend-log-'))
    roots.push(root)
    const log = new BackendRuntimeLog(root, {
      maxBytes: 180,
      maxArchives: 2,
      now: () => Date.parse('2026-01-01T00:00:00.000Z')
    })
    for (let index = 0; index < 5; index += 1) {
      log.write('backend.spawn', { generation: index + 1, reason: 'x'.repeat(80) })
    }
    const files = fs.readdirSync(path.dirname(log.filePath)).sort()
    expect(files).toEqual([
      'backend-runtime.log',
      'backend-runtime.log.1',
      'backend-runtime.log.2'
    ])
    const recent = fs
      .readFileSync(log.filePath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as { event: string; generation: number })
    expect(recent.at(-1)).toMatchObject({ event: 'backend.spawn', generation: 5 })
    expect(fs.statSync(log.filePath).size).toBeLessThan(600)
  })

  it('错误文本去除空字节并限制长度', () => {
    expect(boundedErrorText(`a\0${'b'.repeat(50)}`, 10)).toBe(`a${'b'.repeat(9)}`)
  })
})
