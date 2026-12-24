import fs from 'node:fs/promises'
import { protocol } from 'electron'
import { WALLPAPER_PROTOCOL, type WallpaperService } from './wallpaper-service'
import { parseWallpaperAssetRequest } from './wallpaper-asset-url'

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

function notFound(): Response {
  return new Response(null, {
    status: 404,
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store'
    }
  })
}

export function installWallpaperProtocolHandler(service: WallpaperService): void {
  protocol.handle(WALLPAPER_PROTOCOL, async (request) => {
    const parsed = parseWallpaperAssetRequest(request.url)
    if (!parsed) return notFound()
    let filePath: string | null
    try {
      filePath = await service.getAssetPath(parsed.id, parsed.variant)
    } catch {
      filePath = null
    }
    if (!filePath) return notFound()
    let bytes: Buffer
    try {
      bytes = await fs.readFile(filePath)
    } catch {
      return notFound()
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': parsed.variant === 'animation' ? 'image/gif' : 'image/webp',
        'Content-Length': String(bytes.length),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=31536000, immutable'
      }
    })
  })
}
