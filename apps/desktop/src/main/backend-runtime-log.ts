import fs from 'node:fs'
import path from 'node:path'

const MAX_LOG_BYTES = 1024 * 1024
const MAX_ARCHIVES = 2

export interface BackendRuntimeLogOptions {
  now?: () => number
  maxBytes?: number
  maxArchives?: number
}

/**
 * Bounded diagnostics for the utility-process lifecycle. This file never
 * receives RPC arguments, database rows or credentials; callers only pass
 * lifecycle metadata and already-sanitised error text.
 */
export class BackendRuntimeLog {
  readonly filePath: string
  private readonly now: () => number
  private readonly maxBytes: number
  private readonly maxArchives: number
  private writeFailed = false

  constructor(dataDir: string, options: BackendRuntimeLogOptions = {}) {
    this.filePath = path.join(dataDir, 'logs', 'backend-runtime.log')
    this.now = options.now ?? Date.now
    this.maxBytes = options.maxBytes ?? MAX_LOG_BYTES
    this.maxArchives = options.maxArchives ?? MAX_ARCHIVES
  }

  write(event: string, details: Record<string, unknown> = {}): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      this.rotateIfNeeded()
      const line = JSON.stringify({
        time: new Date(this.now()).toISOString(),
        event,
        ...details
      })
      fs.appendFileSync(this.filePath, `${line}\n`, 'utf8')
      this.writeFailed = false
    } catch (error) {
      // Diagnostics must never crash the app or replace the real startup error.
      if (!this.writeFailed) {
        this.writeFailed = true
        console.error(
          '[flowtask] 写入后台诊断日志失败:',
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  }

  private rotateIfNeeded(): void {
    let size: number
    try {
      size = fs.statSync(this.filePath).size
    } catch {
      return
    }
    if (size < this.maxBytes) return
    if (this.maxArchives === 0) {
      fs.rmSync(this.filePath, { force: true })
      return
    }
    for (let index = this.maxArchives; index >= 2; index -= 1) {
      const source = `${this.filePath}.${index - 1}`
      const target = `${this.filePath}.${index}`
      if (!fs.existsSync(source)) continue
      fs.rmSync(target, { force: true })
      fs.renameSync(source, target)
    }
    fs.rmSync(`${this.filePath}.1`, { force: true })
    fs.renameSync(this.filePath, `${this.filePath}.1`)
  }
}

export function backendRuntimeLogPath(dataDir: string): string {
  return path.join(dataDir, 'logs', 'backend-runtime.log')
}

export function boundedErrorText(value: string, maxLength = 1500): string {
  return value.replace(/\0/g, '').trim().slice(0, maxLength)
}
