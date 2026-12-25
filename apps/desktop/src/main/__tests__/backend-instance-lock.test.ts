import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  acquireBackendInstanceLock,
  backendInstanceEndpoint,
  BackendInstanceLockError,
  type BackendInstanceLock
} from '../backend-instance-lock'

const roots: string[] = []
const locks: BackendInstanceLock[] = []

afterEach(async () => {
  for (const lock of locks.splice(0).reverse()) await lock.release().catch(() => undefined)
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 })
  }
})

describe('后台单写者端点', () => {
  it('同一数据目录只能被一个后台持有，释放后才可以重新取得', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-backend-lock-'))
    const dataDir = path.join(root, 'data')
    roots.push(root)

    const first = await acquireBackendInstanceLock(dataDir)
    locks.push(first)
    expect(first.endpoint).toBe(backendInstanceEndpoint(dataDir))
    await expect(acquireBackendInstanceLock(dataDir)).rejects.toBeInstanceOf(
      BackendInstanceLockError
    )

    await first.release()
    locks.splice(locks.indexOf(first), 1)
    const reacquired = await acquireBackendInstanceLock(dataDir)
    locks.push(reacquired)
    expect(reacquired.endpoint).toBe(first.endpoint)
    await reacquired.release()
    locks.splice(locks.indexOf(reacquired), 1)
  })

  it('不同数据目录互不阻塞，路径规范化后仍指向同一端点', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-backend-lock-'))
    roots.push(root)
    const first = path.join(root, 'a')
    const second = path.join(root, 'b')
    expect(backendInstanceEndpoint(first)).not.toBe(backendInstanceEndpoint(second))
    expect(backendInstanceEndpoint(path.join(first, '.', 'nested', '..'))).toBe(
      backendInstanceEndpoint(first)
    )
  })
})
