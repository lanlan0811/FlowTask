import {
  WALLPAPER_PROTOCOL,
  type WallpaperVariant
} from './wallpaper-service'

export interface WallpaperAssetRequest {
  id: string
  variant: WallpaperVariant
}

export interface WallpaperProbeRequest {
  ticket: string
}

export function parseWallpaperAssetRequest(rawUrl: string): WallpaperAssetRequest | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== `${WALLPAPER_PROTOCOL}:` || url.hostname !== 'asset') return null
  if (url.username || url.password || url.port) return null
  if (!url.pathname.startsWith('/') || url.pathname.slice(1).includes('/')) return null
  const id = url.pathname.slice(1)
  if (!/^[bi]_[0-9a-f]{32}$/.test(id)) return null
  const variant = url.searchParams.get('variant')
  if (
    variant !== 'full' &&
    variant !== 'thumb' &&
    variant !== 'animation' &&
    variant !== 'video' &&
    variant !== 'poster'
  ) {
    return null
  }
  return { id, variant }
}

export function parseWallpaperProbeRequest(rawUrl: string): WallpaperProbeRequest | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== `${WALLPAPER_PROTOCOL}:` || url.hostname !== 'probe') return null
  if (url.username || url.password || url.port) return null
  if (!url.pathname.startsWith('/') || url.pathname.slice(1).includes('/')) return null
  const ticket = url.pathname.slice(1)
  if (!/^[A-Za-z0-9_-]{32}$/.test(ticket)) return null
  if (url.searchParams.get('variant') !== 'probe') return null
  return { ticket }
}
