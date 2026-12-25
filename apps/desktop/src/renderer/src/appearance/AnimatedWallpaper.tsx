import { useEffect, useRef, useState } from 'react'

interface ImageDecoderFrame {
  image: CanvasImageSource
  duration: number | null
  close(): void
}

interface ImageDecoderLike {
  tracks: { ready: Promise<unknown> }
  decode(options: { frameIndex: number }): Promise<{ image: ImageDecoderFrame }>
  close(): void
}

type ImageDecoderCtor = new (init: { data: ArrayBuffer; type: string }) => ImageDecoderLike

export type WallpaperAnimationState =
  | 'loading'
  | 'playing'
  | 'paused-reduced-motion'
  | 'paused-hidden'
  | 'paused-memory'
  | 'unsupported'
  | 'failed'

function getImageDecoder(): ImageDecoderCtor | null {
  const ctor = (window as unknown as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder
  return typeof ctor === 'function' ? ctor : null
}

/**
 * Bounded GIF playback: decode one frame at a time into a single canvas and
 * close it immediately. Leaving the page, hiding the window or asking for
 * reduced motion releases the decoder and falls back to the static poster.
 */
export function AnimatedWallpaper({
  url,
  posterUrl,
  maxDecodeEdge,
  onFrame,
  onStateChange
}: {
  url: string
  posterUrl: string | null
  /** Limit the canvas decode target in the 2GB/low-memory tier. */
  maxDecodeEdge?: number
  onFrame?: () => void
  onStateChange?: (state: WallpaperAnimationState) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [pressure, setPressure] = useState(false)

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onMotion = () => setReducedMotion(media.matches)
    const onVisibility = () => setVisible(document.visibilityState === 'visible')
    media.addEventListener('change', onMotion)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      media.removeEventListener('change', onMotion)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onPressure = () => {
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

  useEffect(() => {
    if (reducedMotion || !visible || pressure || failed || !getImageDecoder()) return
    let cancelled = false
    let decoder: ImageDecoderLike | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let raf = 0
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return

    const run = async () => {
      try {
        const response = await fetch(url)
        if (!response.ok) throw new Error('wallpaper animation unavailable')
        const data = await response.arrayBuffer()
        const Ctor = getImageDecoder()
        if (!Ctor) throw new Error('ImageDecoder unavailable')
        decoder = new Ctor({ data, type: 'image/gif' })
        await decoder.tracks.ready
        const trackList = decoder.tracks as unknown as {
          selectedTrack?: { frameCount?: number }
          [index: number]: { frameCount?: number } | undefined
        }
        const frameCount = Number(trackList.selectedTrack?.frameCount ?? trackList[0]?.frameCount ?? 0)
        let index = 0
        const decoderInstance = decoder
        const drawNext = async () => {
          if (cancelled) return
          const { image } = await decoderInstance.decode({ frameIndex: index })
          if (cancelled) {
            image.close()
            return
          }
          const frame = image as unknown as {
            displayWidth?: number
            displayHeight?: number
            codedWidth?: number
            codedHeight?: number
          }
          const width = Number(frame.displayWidth ?? frame.codedWidth) || 0
          const height = Number(frame.displayHeight ?? frame.codedHeight) || 0
          const edge = Math.max(width, height)
          const scale =
            maxDecodeEdge && edge > maxDecodeEdge ? maxDecodeEdge / edge : 1
          const targetWidth = Math.max(1, Math.round(width * scale))
          const targetHeight = Math.max(1, Math.round(height * scale))
          if (
            width > 0 &&
            height > 0 &&
            (canvas.width !== targetWidth || canvas.height !== targetHeight)
          ) {
            canvas.width = targetWidth
            canvas.height = targetHeight
          }
          context.drawImage(
            image as unknown as CanvasImageSource,
            0,
            0,
            canvas.width,
            canvas.height
          )
          const durationMs = image.duration && image.duration > 0 ? image.duration / 1000 : 100
          image.close()
          setPlaying(true)
          onFrame?.()
          index += 1
          if (frameCount > 0 && index >= frameCount) index = 0
          timer = setTimeout(() => {
            if (!cancelled) void drawNext().catch(() => setFailed(true))
          }, Math.min(1000, Math.max(20, durationMs)))
        }
        await drawNext()
      } catch {
        if (!cancelled) setFailed(true)
      }
    }
    raf = window.requestAnimationFrame(() => void run())

    return () => {
      cancelled = true
      window.cancelAnimationFrame(raf)
      if (timer) clearTimeout(timer)
      try {
        decoder?.close()
      } catch {
        // already closed
      }
    }
  }, [url, reducedMotion, visible, pressure, failed, onFrame, maxDecodeEdge])

  const animationState: WallpaperAnimationState = reducedMotion
    ? 'paused-reduced-motion'
    : !visible
      ? 'paused-hidden'
      : pressure
        ? 'paused-memory'
        : failed
          ? 'failed'
          : !getImageDecoder()
            ? 'unsupported'
            : playing
              ? 'playing'
              : 'loading'

  useEffect(() => {
    if (animationState !== 'playing') setPlaying(false)
  }, [animationState])

  useEffect(() => {
    onStateChange?.(animationState)
  }, [animationState, onStateChange])

  if (reducedMotion || !visible || pressure || failed || !getImageDecoder()) {
    return posterUrl ? (
      <img
        className="ft-wallpaper-image"
        data-testid="appearance-wallpaper-poster"
        data-animated="paused"
        src={posterUrl}
        alt=""
        draggable={false}
        decoding="async"
      />
    ) : null
  }

  return (
    <canvas
      ref={canvasRef}
      className="ft-wallpaper-image ft-wallpaper-canvas"
      data-testid="appearance-wallpaper-canvas"
      data-playing={playing ? 'true' : 'false'}
      aria-hidden="true"
    />
  )
}
