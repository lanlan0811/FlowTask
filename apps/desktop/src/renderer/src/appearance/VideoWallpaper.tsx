import { useEffect, useRef, useState } from 'react'

export type WallpaperVideoState =
  | 'loading'
  | 'playing'
  | 'paused-reduced-motion'
  | 'paused-hidden'
  | 'paused-memory'
  | 'failed'

/**
 * Silent looping video wallpaper. The poster remains underneath until a real
 * frame is playing; hidden, reduced-motion and memory-pressure states unmount
 * the media element and release its decoder instead of keeping a paused video.
 */
export function VideoWallpaper({
  url,
  lowMemoryTier,
  onStateChange
}: {
  url: string
  lowMemoryTier: boolean
  onStateChange?: (state: WallpaperVideoState) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [pressure, setPressure] = useState(false)

  useEffect(() => {
    setFailed(false)
    setPlaying(false)
  }, [url])

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onMotion = (): void => setReducedMotion(media.matches)
    const onVisibility = (): void => setVisible(document.visibilityState === 'visible')
    media.addEventListener('change', onMotion)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      media.removeEventListener('change', onMotion)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onPressure = (): void => {
      setPressure(true)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setPressure(false), 20_000)
    }
    window.addEventListener('flowtask:memory-pressure', onPressure)
    return () => {
      window.removeEventListener('flowtask:memory-pressure', onPressure)
      if (timer) clearTimeout(timer)
    }
  }, [])

  const allowed = !reducedMotion && visible && !pressure && !lowMemoryTier && !failed

  useEffect(() => {
    if (!allowed) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    const onPlaying = (): void => {
      if (!cancelled) setPlaying(true)
    }
    const onError = (): void => {
      if (!cancelled) {
        setPlaying(false)
        setFailed(true)
      }
    }
    video.muted = true
    video.defaultMuted = true
    video.loop = true
    video.playsInline = true
    video.addEventListener('playing', onPlaying)
    video.addEventListener('error', onError)
    video.src = url
    video.load()
    void video.play().catch(() => {
      if (!cancelled) {
        setPlaying(false)
        setFailed(true)
      }
    })
    return () => {
      cancelled = true
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('error', onError)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [allowed, url])

  const state: WallpaperVideoState = reducedMotion
    ? 'paused-reduced-motion'
    : !visible
      ? 'paused-hidden'
      : pressure || lowMemoryTier
        ? 'paused-memory'
        : failed
          ? 'failed'
          : playing
            ? 'playing'
            : 'loading'

  useEffect(() => {
    onStateChange?.(state)
  }, [state, onStateChange])

  if (!allowed) return null
  return (
    <video
      ref={videoRef}
      className="ft-wallpaper-video"
      data-testid="appearance-wallpaper-video"
      data-playing={playing ? 'true' : 'false'}
      data-video-state={state}
      muted
      loop
      playsInline
      preload="metadata"
      disablePictureInPicture
      controls={false}
      tabIndex={-1}
      aria-hidden="true"
    />
  )
}
