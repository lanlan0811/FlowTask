import { Worker } from 'node:worker_threads'
import {
  WALLPAPER_DECODE_TIMEOUT_MS,
  WallpaperCodecError,
  type WallpaperCodecReason,
  type NormalizedWallpaper
} from './wallpaper-codec'
import type { DecodeWorkerFailure, DecodeWorkerSuccess } from './decode-worker'

export interface WallpaperWorkerOptions {
  workerPath: string
  timeoutMs?: number
}

type WorkerMessage = DecodeWorkerSuccess | DecodeWorkerFailure

export function normalizeWallpaperInWorker(
  input: Uint8Array,
  options: WallpaperWorkerOptions
): Promise<NormalizedWallpaper> {
  return new Promise((resolve, reject) => {
    let settled = false
    const copy = new Uint8Array(input)
    const worker = new Worker(options.workerPath, {
      workerData: { input: copy },
      transferList: [copy.buffer]
    })
    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      void worker.terminate()
      reject(new WallpaperCodecError('decode-timeout', '图片解码超时，已取消本次导入'))
    }, options.timeoutMs ?? WALLPAPER_DECODE_TIMEOUT_MS)

    const settle = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      action()
    }

    worker.once('message', (message: WorkerMessage) => {
      settle(() => {
        if (message.ok) {
          resolve(message.result)
          return
        }
        reject(new WallpaperCodecError(message.error.reason as WallpaperCodecReason, message.error.message))
      })
      void worker.terminate()
    })
    worker.once('error', () => {
      settle(() => reject(new WallpaperCodecError('decode-failed', '图片解码失败')))
    })
    worker.once('exit', (code) => {
      if (!settled) {
        settle(() =>
          reject(
            new WallpaperCodecError(
              'decode-failed',
              code === 0 ? '图片解码进程提前结束' : '图片解码进程异常退出'
            )
          )
        )
      }
    })
  })
}
