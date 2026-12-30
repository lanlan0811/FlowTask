import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { WALLPAPER_PROTOCOL, type WallpaperService } from './wallpaper-service'
import {
  parseWallpaperAssetRequest,
  parseWallpaperProbeRequest
} from './wallpaper-asset-url'
import { parseWallpaperByteRange } from './wallpaper-range'

export function registerWallpaperScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: WALLPAPER_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

function baseHeaders(contentType: string, cacheControl: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl
  }
}

function errorResponse(status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(null, {
    status,
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  })
}

async function serveFile(
  request: Request,
  filePath: string,
  contentType: string,
  cacheControl: string
): Promise<Response> {
  let stat
  try {
    stat = await fs.stat(filePath)
  } catch {
    return errorResponse(404)
  }
  if (!stat.isFile() || stat.size <= 0) return errorResponse(404)
  const parsedRange = parseWallpaperByteRange(request.headers.get('range'), stat.size)
  if (parsedRange === 'invalid') {
    return errorResponse(416, { 'Content-Range': `bytes */${stat.size}` })
  }
  const start = parsedRange?.start ?? 0
  const end = parsedRange?.end ?? stat.size - 1
  const length = end - start + 1
  const headers = {
    ...baseHeaders(contentType, cacheControl),
    'Accept-Ranges': 'bytes',
    'Content-Length': String(length),
    ...(parsedRange ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {})
  }
  if (request.method === 'HEAD') {
    return new Response(null, { status: parsedRange ? 206 : 200, headers })
  }
  const stream = createReadStream(filePath, { start, end })
  const abort = (): void => {
    stream.destroy()
  }
  request.signal.addEventListener('abort', abort, { once: true })
  stream.once('close', () => request.signal.removeEventListener('abort', abort))
  return new Response(
    Readable.toWeb(stream) as unknown as ConstructorParameters<typeof Response>[0],
    {
    status: parsedRange ? 206 : 200,
    headers
    }
  )
}

export function installWallpaperProtocolHandler(service: WallpaperService): void {
  protocol.handle(WALLPAPER_PROTOCOL, async (request) => {
    const probe = parseWallpaperProbeRequest(request.url)
    if (probe) {
      const filePath = service.getProbePath(probe.ticket)
      if (!filePath) return errorResponse(404)
      return serveFile(request, filePath, 'video/mp4', 'no-store')
    }
    const parsed = parseWallpaperAssetRequest(request.url)
    if (!parsed) return errorResponse(404)
    let filePath: string | null
    try {
      filePath = await service.getAssetPath(parsed.id, parsed.variant)
    } catch {
      filePath = null
    }
    if (!filePath) return errorResponse(404)
    const contentType =
      parsed.variant === 'animation'
        ? 'image/gif'
        : parsed.variant === 'video'
          ? 'video/mp4'
          : 'image/webp'
    return serveFile(
      request,
      filePath,
      contentType,
      'public, max-age=31536000, immutable'
    )
  })
}
