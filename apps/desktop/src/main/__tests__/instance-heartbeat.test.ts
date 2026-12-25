import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  instanceHeartbeatPath,
  isHeartbeatFresh,
  readInstanceHeartbeat,
  startInstanceHeartbeat,
  waitForFreshHeartbeat,
  writeInstanceHeartbeat
} from '../instance-heartbeat'

afterEach(() => vi.useRealTimers())

describe('单实例心跳', () => {
  it('写入可读的心跳并根据时间判断是否新鲜', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-heartbeat-'))
    const file = path.join(dir, 'instance-heartbeat.json')
    writeInstanceHeartbeat(file, 1234, 1_000)
    expect(readInstanceHeartbeat(file)).toEqual({ pid: 1234, updatedAt: 1_000 })
    expect(isHeartbeatFresh(readInstanceHeartbeat(file), 5_000)).toBe(true)
    expect(isHeartbeatFresh(readInstanceHeartbeat(file), 20_000)).toBe(false)
    expect(isHeartbeatFresh(null, 1_000)).toBe(false)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('定时刷新心跳，停止时清理文件', async () => {
    vi.useFakeTimers()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-heartbeat-'))
    const file = instanceHeartbeatPath(dir)
    const stop = startInstanceHeartbeat(file, 1_000)
    const first = readInstanceHeartbeat(file)
    expect(first?.pid).toBe(process.pid)
    await vi.advanceTimersByTimeAsync(1_000)
    const second = readInstanceHeartbeat(file)
    expect(second?.updatedAt).toBeGreaterThanOrEqual(first!.updatedAt)
    stop()
    expect(fs.existsSync(file)).toBe(false)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('waitForFreshHeartbeat 在已有新鲜心跳时立即返回，无心跳时超时', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-heartbeat-'))
    const file = instanceHeartbeatPath(dir)
    await expect(waitForFreshHeartbeat(file, 20)).resolves.toBe(false)
    writeInstanceHeartbeat(file, 1, Date.now())
    await expect(waitForFreshHeartbeat(file, 20)).resolves.toBe(true)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
