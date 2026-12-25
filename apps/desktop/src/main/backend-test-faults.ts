import type { BackendGenerationFault } from './backend-protocol'

const MAX_FAULTS = 8
const MAX_DELAY_MS = 120_000

function optionalDelay(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const rounded = Math.trunc(value)
  if (rounded < 0 || rounded > MAX_DELAY_MS) return null
  return rounded
}

/**
 * Parse only the small, numeric fault vocabulary needed by CI. This helper is
 * called by the main process exclusively when app.isPackaged is false.
 */
export function parseBackendTestFaults(raw: string | undefined): BackendGenerationFault[] | undefined {
  const text = raw?.trim()
  if (!text) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed) || parsed.length > MAX_FAULTS) return undefined
    const faults: BackendGenerationFault[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return undefined
      const input = item as Record<string, unknown>
      if (
        typeof input.generation !== 'number' ||
        !Number.isInteger(input.generation) ||
        input.generation < 1 ||
        input.generation > 100
      ) {
        return undefined
      }
      const delayCoreMs = optionalDelay(input.delayCoreMs)
      const exitAfterMs = optionalDelay(input.exitAfterMs)
      const ignoreShutdownMs = optionalDelay(input.ignoreShutdownMs)
      const exitCode =
        input.exitCode === undefined
          ? undefined
          : typeof input.exitCode === 'number' && Number.isInteger(input.exitCode)
            ? input.exitCode
            : null
      if (
        delayCoreMs === null ||
        exitAfterMs === null ||
        ignoreShutdownMs === null ||
        exitCode === null
      ) {
        return undefined
      }
      faults.push({
        generation: input.generation,
        ...(delayCoreMs === undefined ? {} : { delayCoreMs }),
        ...(exitAfterMs === undefined ? {} : { exitAfterMs }),
        ...(exitCode === undefined ? {} : { exitCode }),
        ...(ignoreShutdownMs === undefined ? {} : { ignoreShutdownMs })
      })
    }
    return faults
  } catch {
    return undefined
  }
}
