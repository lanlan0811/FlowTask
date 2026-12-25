import { lazy, type ComponentType } from 'react'

/** Retry a failed route chunk import once while still surfacing a final error. */
export async function importWithRetry<T>(
  factory: () => Promise<T>,
  delayMs = 250
): Promise<T> {
  try {
    return await factory()
  } catch (firstError) {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
    try {
      return await factory()
    } catch {
      throw firstError
    }
  }
}

export function lazyRoute<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(() => importWithRetry(factory))
}
