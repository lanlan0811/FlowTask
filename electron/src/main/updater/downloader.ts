import { net, app } from 'electron'
import { createHash } from 'crypto'
import { createWriteStream, unlink, existsSync, mkdirSync, readdirSync, rmSync, readFileSync } from 'fs'
import { join } from 'path'

export interface DownloadProgress {
  bytesDownloaded: number
  totalBytes: number
  percent: number
  speedBytesPerSecond: number
  estimatedTimeRemaining: number
}

export interface DownloadResult {
  success: boolean
  filePath?: string
  sha256?: string
  error?: string
}

export interface DownloadOptions {
  url: string
  savePath: string
  expectedSha256?: string
  onProgress?: (progress: DownloadProgress) => void
}

export type ProgressCallback = (progress: DownloadProgress) => void

class DownloadManager {
  private activeRequest: Electron.ClientRequest | null = null
  private isCancelled = false
  private startTime = 0

  async start(options: DownloadOptions): Promise<DownloadResult> {
    const { url, savePath, expectedSha256, onProgress } = options
    this.isCancelled = false
    this.startTime = Date.now()

    return new Promise((resolve) => {
      let request: Electron.ClientRequest
      try {
        request = net.request({ url, method: 'GET' })
      } catch (err) {
        resolve({ success: false, error: `Failed to create request: ${(err as Error).message}` })
        return
      }

      this.activeRequest = request

      request.on('response', (response) => {
        if (this.isCancelled) {
          resolve({ success: false, error: 'Download cancelled' })
          return
        }

        if (response.statusCode !== 200) {
          resolve({ success: false, error: `Server returned status ${response.statusCode}` })
          return
        }

        const totalBytes = Number(response.headers['content-length'] || 0)
        let downloadedBytes = 0
        const writeStream = createWriteStream(savePath)
        let writeError: Error | null = null

        response.on('data', (chunk: Buffer) => {
          if (this.isCancelled) {
            writeStream.destroy()
            request.abort()
            return
          }

          downloadedBytes += chunk.length
          writeStream.write(chunk)

          if (onProgress && totalBytes > 0) {
            const elapsed = (Date.now() - this.startTime) / 1000
            const speed = elapsed > 0 ? downloadedBytes / elapsed : 0
            const percent = Math.min(100, (downloadedBytes / totalBytes) * 100)
            const remaining = speed > 0 ? (totalBytes - downloadedBytes) / speed : 0

            onProgress({
              bytesDownloaded: downloadedBytes,
              totalBytes,
              percent,
              speedBytesPerSecond: speed,
              estimatedTimeRemaining: remaining
            })
          }
        })

        response.on('end', () => {
          writeStream.end()
          if (this.isCancelled) {
            resolve({ success: false, error: 'Download cancelled' })
            return
          }
          if (writeError) {
            resolve({ success: false, error: `Write failed: ${writeError.message}` })
            return
          }
        })

        response.on('error', (err: Error) => {
          writeStream.destroy()
          if (this.isCancelled) {
            resolve({ success: false, error: 'Download cancelled' })
            return
          }
          resolve({ success: false, error: err.message })
        })

        writeStream.on('error', (err) => {
          writeError = err
          request.abort()
        })

        writeStream.on('finish', () => {
          if (this.isCancelled) {
            resolve({ success: false, error: 'Download cancelled' })
            return
          }
          if (!expectedSha256) {
            resolve({ success: true, filePath: savePath })
            return
          }

          const computedSha256 = computeFileSha256(savePath)
          if (computedSha256 !== expectedSha256) {
            cleanupFile(savePath)
            resolve({
              success: false,
              error: `SHA256 mismatch: expected ${expectedSha256}, got ${computedSha256}`
            })
            return
          }

          resolve({ success: true, filePath: savePath, sha256: computedSha256 })
        })
      })

      request.on('error', (err: Error) => {
        if (this.isCancelled) {
          resolve({ success: false, error: 'Download cancelled' })
          return
        }
        resolve({ success: false, error: err.message })
      })

      request.end()
    })
  }

  cancel(): void {
    this.isCancelled = true
    if (this.activeRequest) {
      try {
        this.activeRequest.abort()
      } catch {
      }
      this.activeRequest = null
    }
  }

  get isDownloading(): boolean {
    return this.activeRequest !== null && !this.isCancelled
  }
}

let instance: DownloadManager | null = null

export function getDownloadManager(): DownloadManager {
  if (!instance) {
    instance = new DownloadManager()
  }
  return instance
}

export function computeFileSha256(filePath: string): string {
  const content = readFileSync(filePath)
  const hash = createHash('sha256')
  hash.update(content)
  return hash.digest('hex')
}

export function cleanupFile(filePath: string): void {
  try {
    if (existsSync(filePath)) {
      unlink(filePath, () => {})
    }
  } catch {
  }
}

export function getTempDownloadPath(): string {
  const tempDir = app.getPath('temp')
  const downloadDir = join(tempDir, 'flowtask-updates')
  if (!existsSync(downloadDir)) {
    mkdirSync(downloadDir, { recursive: true })
  }
  return downloadDir
}

export function buildInstallerFileName(version: string): string {
  return `FlowTask-Setup-v${version}.exe`
}

export function getInstallerPath(version: string): string {
  const dir = getTempDownloadPath()
  return join(dir, buildInstallerFileName(version))
}

export function cleanupOldDownloads(preservePath?: string): void {
  const dir = getTempDownloadPath()
  const normalizedPreserve = preservePath ? join(preservePath) : null
  try {
    const files = readdirSync(dir)
    for (const file of files) {
      const filePath = join(dir, file)
      if (normalizedPreserve && join(filePath) === normalizedPreserve) {
        continue
      }
      try {
        rmSync(filePath, { recursive: true, force: true })
      } catch {
      }
    }
  } catch {
  }
}

export function cleanupInstallerFile(filePath: string): void {
  cleanupFile(filePath)
}

const RETRY_DELAYS = [1000, 2000, 4000]

export async function downloadWithRetry(
  options: DownloadOptions & { maxRetries?: number; onRetry?: (attempt: number, error: string) => void }
): Promise<DownloadResult> {
  const maxRetries = options.maxRetries ?? 3
  const manager = getDownloadManager()

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const delay = RETRY_DELAYS[attempt - 1] || 4000
      options.onRetry?.(attempt, `Retrying download (attempt ${attempt}/${maxRetries})`)
      await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }

    const result = await manager.start(options)
    if (result.success) {
      return result
    }

    const isNetworkError =
      result.error?.includes('ERR_INTERNET_DISCONNECTED') ||
      result.error?.includes('ERR_NETWORK_CHANGED') ||
      result.error?.includes('ERR_CONNECTION') ||
      result.error?.includes('ETIMEDOUT') ||
      result.error?.includes('ECONNREFUSED') ||
      result.error?.includes('ECONNRESET') ||
      result.error?.includes('ENOTFOUND') ||
      result.error?.includes('network') ||
      result.error?.includes('timeout') ||
      result.error?.includes('timed out')

    if (result.error === 'Download cancelled') {
      return result
    }

    if (!isNetworkError) {
      return result
    }

    if (attempt === maxRetries) {
      return {
        ...result,
        error: `下载失败，已重试 ${maxRetries} 次：${result.error}`
      }
    }
  }

  return { success: false, error: 'Download failed after all retries' }
}
