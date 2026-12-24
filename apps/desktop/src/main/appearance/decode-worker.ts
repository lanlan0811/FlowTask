import { parentPort, workerData } from 'node:worker_threads'
import {
  normalizeWallpaperBytes,
  WallpaperCodecError,
  type WallpaperCodecReason
} from './wallpaper-codec'

interface WorkerInput {
  input: Uint8Array
}

export interface DecodeWorkerSuccess {
  ok: true
  result: Awaited<ReturnType<typeof normalizeWallpaperBytes>>
}

export interface DecodeWorkerFailure {
  ok: false
  error: {
    reason: WallpaperCodecReason
    message: string
  }
}

async function run(): Promise<void> {
  if (!parentPort) return
  try {
    const { input } = workerData as WorkerInput
    const result = await normalizeWallpaperBytes(input)
    parentPort.postMessage({ ok: true, result } satisfies DecodeWorkerSuccess)
  } catch (error) {
    if (error instanceof WallpaperCodecError) {
      parentPort.postMessage({
        ok: false,
        error: { reason: error.reason, message: error.message }
      } satisfies DecodeWorkerFailure)
      return
    }
    parentPort.postMessage({
      ok: false,
      error: { reason: 'decode-failed', message: '图片解码失败' }
    } satisfies DecodeWorkerFailure)
  }
}

void run()
