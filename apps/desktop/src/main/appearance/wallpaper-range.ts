export type ParsedWallpaperRange = { start: number; end: number } | 'invalid' | null

/**
 * Only one explicit or suffix byte range is accepted. Browsers commonly issue
 * open-ended ranges while seeking; multipart ranges are rejected to keep the
 * controlled protocol response bounded and deterministic.
 */
export function parseWallpaperByteRange(header: string | null, size: number): ParsedWallpaperRange {
  if (header === null) return null
  if (!header.startsWith('bytes=') || size <= 0) return 'invalid'
  const spec = header.slice('bytes='.length).trim()
  if (!spec || spec.includes(',')) return 'invalid'
  const separator = spec.indexOf('-')
  if (separator < 0) return 'invalid'
  const left = spec.slice(0, separator).trim()
  const right = spec.slice(separator + 1).trim()
  if (!left && !right) return 'invalid'
  if (!left) {
    if (!/^\d+$/.test(right)) return 'invalid'
    const suffix = Number(right)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  if (!/^\d+$/.test(left) || (right && !/^\d+$/.test(right))) return 'invalid'
  const start = Number(left)
  const requestedEnd = right ? Number(right) : size - 1
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start >= size ||
    requestedEnd < start
  ) {
    return 'invalid'
  }
  return { start, end: Math.min(requestedEnd, size - 1) }
}
