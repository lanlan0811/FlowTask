import { BrowserWindow } from 'electron'
import { hasWebpSignature } from './wallpaper-codec'

const PROBE_TIMEOUT_MS = 30_000
const MAX_POSTER_BYTES = 8 * 1024 * 1024
const DATA_URL_PREFIX = 'data:image/webp;base64,'

export interface VideoWallpaperProbeOutput {
  width: number
  height: number
  poster: Uint8Array
  thumbnail: Uint8Array
}

export type VideoWallpaperProbe = (url: string) => Promise<VideoWallpaperProbeOutput>

function decodeWebpDataUrl(value: unknown): Uint8Array {
  if (typeof value !== 'string' || !value.startsWith(DATA_URL_PREFIX)) {
    throw new Error('视频封面格式无效')
  }
  const bytes = Buffer.from(value.slice(DATA_URL_PREFIX.length), 'base64')
  if (
    bytes.length < 12 ||
    bytes.length > MAX_POSTER_BYTES ||
    !hasWebpSignature(bytes)
  ) {
    throw new Error('视频封面数据无效')
  }
  return bytes
}

function probeScript(url: string): string {
  return [
    '(async () => {',
    `  const url = ${JSON.stringify(url)};`,
    "  const video = document.createElement('video');",
    '  video.muted = true;',
    '  video.playsInline = true;',
    '  video.preload = "auto";',
    '  video.crossOrigin = "anonymous";',
    '  video.style.position = "fixed";',
    '  video.style.left = "-9999px";',
    '  video.style.width = "1px";',
    '  video.style.height = "1px";',
    '  document.body.appendChild(video);',
    '  await new Promise((resolve, reject) => {',
    '    const timer = setTimeout(() => reject(new Error("video probe timeout")), 20000);',
    '    const finish = () => { clearTimeout(timer); resolve(); };',
    '    video.addEventListener("loadeddata", finish, { once: true });',
    '    video.addEventListener("error", () => {',
    '      clearTimeout(timer);',
    '      reject(new Error("video decode failed"));',
    '    }, { once: true });',
    '    video.src = url;',
    '    video.load();',
    '  });',
    '  const width = video.videoWidth;',
    '  const height = video.videoHeight;',
    '  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {',
    '    throw new Error("invalid video dimensions");',
    '  }',
    '  const draw = (maxEdge, quality) => {',
    '    const scale = Math.min(1, maxEdge / Math.max(width, height));',
    '    const canvas = document.createElement("canvas");',
    '    canvas.width = Math.max(1, Math.round(width * scale));',
    '    canvas.height = Math.max(1, Math.round(height * scale));',
    '    const context = canvas.getContext("2d");',
    '    if (!context) throw new Error("canvas unavailable");',
    '    context.drawImage(video, 0, 0, canvas.width, canvas.height);',
    '    return canvas.toDataURL("image/webp", quality);',
    '  };',
    '  const poster = draw(1920, 0.82);',
    '  const thumbnail = draw(480, 0.76);',
    '  video.removeAttribute("src");',
    '  video.load();',
    '  video.remove();',
    '  return { width, height, poster, thumbnail };',
    '})()'
  ].join('\n')
}

async function probeOnce(url: string): Promise<VideoWallpaperProbeOutput> {
  const window = new BrowserWindow({
    show: false,
    width: 640,
    height: 360,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  window.webContents.session.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file:///*'] },
    (_details, callback) => callback({ cancel: true })
  )
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    await window.loadURL('about:blank')
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('video probe timeout')), PROBE_TIMEOUT_MS)
    })
    const result = (await Promise.race([
      window.webContents.executeJavaScript(probeScript(url), true),
      timeout
    ])) as Record<string, unknown> | null
    if (!result || typeof result !== 'object') throw new Error('视频解码探测失败')
    const width = Number(result.width)
    const height = Number(result.height)
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0
    ) {
      throw new Error('视频分辨率无效')
    }
    return {
      width,
      height,
      poster: decodeWebpDataUrl(result.poster),
      thumbnail: decodeWebpDataUrl(result.thumbnail)
    }
  } finally {
    if (timer) clearTimeout(timer)
    if (!window.isDestroyed()) window.destroy()
  }
}

/**
 * A hidden, sandboxed renderer validates real playback and captures a first
 * frame. It receives only a one-time controlled-protocol URL, never a path.
 */
export function createVideoWallpaperProbe(): VideoWallpaperProbe {
  let queue: Promise<void> = Promise.resolve()
  return (url: string) => {
    const run = queue.then(() => probeOnce(url))
    queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }
}
