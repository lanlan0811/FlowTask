import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  DEFAULT_PREFERENCES,
  type AppPreferences,
  type AppearanceCatalog,
  type WallpaperItem
} from '@flowtask/contracts'
import { useSettings } from '@/hooks/useSettings'
import { getAppearanceTokens, resolveThemePreference, type ResolvedTheme } from './tokens'
import { AnimatedWallpaper, type WallpaperAnimationState } from './AnimatedWallpaper'
import { VideoWallpaper } from './VideoWallpaper'

export type WallpaperDisplayStatus =
  | 'active'
  | 'loading'
  | 'inactive'
  | 'none'
  | 'unavailable'

export type AppearancePreview = Partial<
  Pick<
    AppPreferences,
    | 'theme'
    | 'colorPalette'
    | 'glassEnabled'
    | 'glassBlurPx'
    | 'wallpaperFit'
    | 'wallpaperRotation'
    | 'memoryAutoOptimize'
  >
>

interface AppearanceContextValue {
  preferences: AppPreferences
  resolvedTheme: ResolvedTheme
  catalog: AppearanceCatalog | null
  catalogLoading: boolean
  catalogError: boolean
  wallpaper: WallpaperItem | null
  wallpaperStatus: WallpaperDisplayStatus
  preview: AppearancePreview | null
  setPreview: (patch: AppearancePreview) => void
  clearPreview: (keys?: Array<keyof AppearancePreview>) => void
  lowMemoryTier: boolean
  wallpaperAnimationState: WallpaperAnimationState | null
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

function subscribeSystemTheme(callback: () => void): () => void {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}

function getSystemDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function AppearanceProvider({
  children,
  bootstrap = null
}: {
  children: ReactNode
  bootstrap?: AppPreferences | null
}) {
  const settings = useSettings()
  const memoryStatus = useQuery({
    queryKey: ['memory', 'status'],
    queryFn: () => window.flowtask.memory.status({}),
    staleTime: 30_000,
    refetchInterval: 60_000
  })
  const lowMemoryTier = memoryStatus.data?.lowMemoryTier === true
  const systemDark = useSyncExternalStore(subscribeSystemTheme, getSystemDark, () => false)
  const [preview, setPreviewState] = useState<AppearancePreview | null>(null)
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [documentVisible, setDocumentVisible] = useState(
    () => document.visibilityState !== 'hidden'
  )
  const [wallpaperAnimationState, setWallpaperAnimationState] =
    useState<WallpaperAnimationState | null>(null)

  useEffect(() => {
    const onVisibilityChange = (): void => {
      setDocumentVisible(document.visibilityState !== 'hidden')
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.flowtask.events.onWindowVisibility((visible) => setDocumentVisible(visible))
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  const saved = settings.data?.preferences ?? bootstrap ?? DEFAULT_PREFERENCES
  const preferences = useMemo<AppPreferences>(
    () => ({ ...saved, ...(preview ?? {}) }),
    [saved, preview]
  )
  const resolvedTheme = resolveThemePreference(preferences.theme, systemDark)
  const wallpaperKey =
    saved.wallpaper.source === 'none'
      ? 'none'
      : `${saved.wallpaper.source}:${saved.wallpaper.id ?? 'default'}`
  const catalogQuery = useQuery({
    queryKey: ['appearance', 'catalog', wallpaperKey],
    queryFn: () => window.flowtask.appearance.catalog({}),
    // Catalog lives in main-process wallpaper storage and must be usable before
    // the backend (and therefore settings.get) is ready.
    enabled: true,
    placeholderData: keepPreviousData,
    staleTime: 10_000
  })
  const catalog = catalogQuery.data ?? null
  const wallpaper =
    resolvedTheme === 'light' ? (catalog?.effective.wallpaper ?? null) : null
  const wallpaperUrl = wallpaper?.imageUrl ?? null
  const isVideoWallpaper = wallpaper?.format === 'mp4'
  const posterUrl = wallpaper
    ? wallpaper.animated || isVideoWallpaper
      ? (wallpaper.posterUrl ?? null)
      : wallpaper.imageUrl
    : null
  const wallpaperStatus: WallpaperDisplayStatus = (() => {
    if (resolvedTheme !== 'light') return 'inactive'
    if (catalogQuery.isError && !catalog) return 'unavailable'
    if (!catalog) return catalogQuery.isLoading ? 'loading' : 'none'
    if (!wallpaper) return 'none'
    if (failedUrl === (posterUrl ?? wallpaperUrl)) return 'unavailable'
    if (loadedUrl === (posterUrl ?? wallpaperUrl)) return 'active'
    return 'loading'
  })()

  useEffect(() => {
    setLoadedUrl(null)
    setFailedUrl(null)
    setWallpaperAnimationState(null)
  }, [wallpaperUrl])

  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', resolvedTheme === 'dark')
    root.dataset.theme = resolvedTheme
    root.dataset.palette = preferences.colorPalette
    root.dataset.glass = preferences.glassEnabled ? 'on' : 'off'
    // Liquid glass material is independent from background blur. The switch
    // only removes the shared backdrop blur; it must not erase the material.
    root.dataset.liquid = 'on'
    root.dataset.wallpaperFit = preferences.wallpaperFit
    root.style.setProperty('--ft-glass-blur', `${preferences.glassBlurPx}px`)
    const tokens = getAppearanceTokens(preferences.colorPalette, resolvedTheme)
    for (const [name, value] of Object.entries(tokens)) {
      root.style.setProperty(name, value)
    }
  }, [
    resolvedTheme,
    preferences.colorPalette,
    preferences.glassEnabled,
    preferences.glassBlurPx,
    preferences.wallpaperFit
  ])

  useLayoutEffect(() => {
    document.documentElement.dataset.wallpaper = wallpaperStatus
  }, [wallpaperStatus])

  const setPreview = useCallback((patch: AppearancePreview) => {
    setPreviewState((current) => ({ ...(current ?? {}), ...patch }))
  }, [])
  const clearPreview = useCallback((keys?: Array<keyof AppearancePreview>) => {
    setPreviewState((current) => {
      if (!current) return null
      if (!keys) return null
      const next = { ...current }
      for (const key of keys) delete next[key]
      return Object.keys(next).length > 0 ? next : null
    })
  }, [])

  const value = useMemo<AppearanceContextValue>(
    () => ({
      preferences,
      resolvedTheme,
      catalog,
      catalogLoading: catalogQuery.isLoading || settings.isLoading,
      catalogError: catalogQuery.isError,
      wallpaper,
      wallpaperStatus,
      preview,
      setPreview,
      clearPreview,
      lowMemoryTier,
      wallpaperAnimationState
    }),
    [
      preferences,
      resolvedTheme,
      catalog,
      catalogQuery.isLoading,
      catalogQuery.isError,
      settings.isLoading,
      wallpaper,
      wallpaperStatus,
      preview,
      setPreview,
      clearPreview,
      lowMemoryTier,
      wallpaperAnimationState
    ]
  )

  const showWallpaperImage =
    documentVisible && resolvedTheme === 'light' && wallpaper && posterUrl && failedUrl !== posterUrl

  return (
    <AppearanceContext.Provider value={value}>
      <div className="ft-ambient" aria-hidden="true" data-testid="appearance-ambient" />
      {showWallpaperImage ? (
        <div
          className="ft-wallpaper-layer"
          aria-hidden="true"
          data-testid="appearance-wallpaper"
        >
          <img
            key={posterUrl}
            className="ft-wallpaper-image"
            data-testid="appearance-wallpaper-image"
            src={posterUrl ?? undefined}
            alt=""
            draggable={false}
            decoding="async"
            style={wallpaper.animated ? { display: 'none' } : undefined}
            onLoad={() => setLoadedUrl(posterUrl ?? wallpaperUrl)}
            onError={() => setFailedUrl(posterUrl ?? wallpaperUrl)}
          />
          {wallpaper.animated && loadedUrl === posterUrl ? (
            <AnimatedWallpaper
              url={wallpaper.imageUrl}
              posterUrl={posterUrl}
              maxDecodeEdge={lowMemoryTier ? 1024 : undefined}
              onStateChange={setWallpaperAnimationState}
            />
          ) : null}
          {isVideoWallpaper && loadedUrl === posterUrl ? (
            <VideoWallpaper url={wallpaper.imageUrl} lowMemoryTier={lowMemoryTier} />
          ) : null}
          {preferences.wallpaperFit === 'contain' ? (
            <div
              className="ft-wallpaper-backdrop"
              aria-hidden="true"
              style={{ backgroundImage: `url("${wallpaper.thumbnailUrl}")` }}
            />
          ) : null}
        </div>
      ) : null}
      {preferences.glassEnabled ? (
        <div
          className="ft-glass-plate"
          aria-hidden="true"
          data-testid="appearance-glass-plate"
        />
      ) : null}
      <div
        className="ft-liquid-layer"
        aria-hidden="true"
        data-testid="appearance-liquid-layer"
        data-blur={preferences.glassEnabled ? 'on' : 'off'}
      >
        <span className="ft-liquid-bloom ft-liquid-bloom--one" />
        <span className="ft-liquid-bloom ft-liquid-bloom--two" />
        <span className="ft-liquid-bloom ft-liquid-bloom--three" />
        <span className="ft-liquid-ribbon" />
      </div>
      {children}
    </AppearanceContext.Provider>
  )
}

export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext)
  if (!value) {
    throw new Error('useAppearance 必须在 AppearanceProvider 内使用')
  }
  return value
}
