import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'

const WINDOWS_PIPE_PREFIX = '\\\\.\\pipe\\'

export class BackendInstanceLockError extends Error {
  constructor() {
    super(
      '已有另一个 FlowTask 后台实例占用此数据目录；为保护数据，本次不会打开数据库。请等待旧实例结束或彻底退出 FlowTask 后重试。'
    )
    this.name = 'BackendInstanceLockError'
  }
}

export interface BackendInstanceLock {
  readonly endpoint: string
  release(): Promise<void>
}

export interface BackendInstanceLockOptions {
  platform?: NodeJS.Platform
  username?: string
  uid?: number
}

function canonicalDataDir(dataDir: string): string {
  fs.mkdirSync(dataDir, { recursive: true })
  const resolved = fs.realpathSync.native(path.resolve(dataDir))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Only a short digest is used, so a named pipe never exposes the data path. */
export function backendInstanceEndpoint(
  dataDir: string,
  options: BackendInstanceLockOptions = {}
): string {
  const platform = options.platform ?? process.platform
  const identity = options.username ?? process.env.USERNAME ?? os.userInfo().username
  const uid = options.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0)
  const digest = createHash('sha256')
    .update(`${canonicalDataDir(dataDir)}\0${identity}\0${uid}`)
    .digest('hex')
    .slice(0, 40)
  if (platform === 'win32') return `${WINDOWS_PIPE_PREFIX}flowtask-backend-${digest}`
  return path.join(os.tmpdir(), `flowtask-backend-${digest}.sock`)
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function listen(server: net.Server, endpoint: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(endpoint)
  })
}

/**
 * A stale Unix socket file can survive a crash. Only remove it after proving
 * that no server accepts connections there; an active socket must never be
 * unlinked, because that would admit a second writer.
 */
function unixEndpointState(endpoint: string): Promise<'alive' | 'dead' | 'unknown'> {
  return new Promise<'alive' | 'dead' | 'unknown'>((resolve) => {
    const socket = net.connect(endpoint)
    let settled = false
    const finish = (state: 'alive' | 'dead' | 'unknown'): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(state)
    }
    const timer = setTimeout(() => finish('unknown'), 400)
    socket.once('connect', () => finish('alive'))
    socket.once('error', (error) => finish(errorCode(error) === 'ECONNREFUSED' ? 'dead' : 'unknown'))
  })
}

async function listenUnixReplacingStale(server: net.Server, endpoint: string): Promise<void> {
  try {
    await listen(server, endpoint)
  } catch (error) {
    if (errorCode(error) !== 'EADDRINUSE') throw error
    if ((await unixEndpointState(endpoint)) !== 'dead') throw error
    fs.rmSync(endpoint, { force: true })
    await listen(server, endpoint)
  }
}

/**
 * Must be acquired before opening Core/SQLite and held until the database is
 * closed. The operating system releases the endpoint when the process exits,
 * including crashes, so it is a stronger guard than a heartbeat or pid file.
 */
export async function acquireBackendInstanceLock(
  dataDir: string,
  options: BackendInstanceLockOptions = {}
): Promise<BackendInstanceLock> {
  const endpoint = backendInstanceEndpoint(dataDir, options)
  const server = net.createServer((socket) => socket.end())
  let released = false
  try {
    if ((options.platform ?? process.platform) === 'win32') await listen(server, endpoint)
    else await listenUnixReplacingStale(server, endpoint)
  } catch {
    throw new BackendInstanceLockError()
  }

  return {
    endpoint,
    async release(): Promise<void> {
      if (released) return
      released = true
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
