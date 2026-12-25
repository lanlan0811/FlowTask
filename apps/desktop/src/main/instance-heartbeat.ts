import fs from 'node:fs'
import path from 'node:path'

export const INSTANCE_HEARTBEAT_FILE = 'instance-heartbeat.json'
export const HEARTBEAT_MAX_AGE_MS = 8_000

export interface InstanceHeartbeat {
  pid: number
  updatedAt: number
}

export function instanceHeartbeatPath(dataDir: string): string {
  return path.join(dataDir, INSTANCE_HEARTBEAT_FILE)
}

export function writeInstanceHeartbeat(
  filePath: string,
  pid: number = process.pid,
  now: number = Date.now()
): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const temp = `${filePath}.${pid}.tmp`
    fs.writeFileSync(
      temp,
      `${JSON.stringify({ pid, updatedAt: now } satisfies InstanceHeartbeat)}\n`,
      'utf8'
    )
    fs.renameSync(temp, filePath)
  } catch {
    // The heartbeat is an auxiliary single-instance guard; never block startup.
  }
}

export function readInstanceHeartbeat(filePath: string): InstanceHeartbeat | null {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<InstanceHeartbeat>
    if (
      typeof raw.pid !== 'number' ||
      !Number.isInteger(raw.pid) ||
      raw.pid <= 0 ||
      typeof raw.updatedAt !== 'number' ||
      !Number.isFinite(raw.updatedAt)
    ) {
      return null
    }
    return { pid: raw.pid, updatedAt: raw.updatedAt }
  } catch {
    return null
  }
}

export function isHeartbeatFresh(
  heartbeat: InstanceHeartbeat | null,
  now: number = Date.now(),
  maxAgeMs: number = HEARTBEAT_MAX_AGE_MS
): boolean {
  if (!heartbeat) return false
  const age = now - heartbeat.updatedAt
  return age >= 0 && age <= maxAgeMs
}

export function startInstanceHeartbeat(
  filePath: string,
  intervalMs = 2_000
): () => void {
  writeInstanceHeartbeat(filePath)
  const timer = setInterval(() => writeInstanceHeartbeat(filePath), intervalMs)
  timer.unref?.()
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    try {
      fs.rmSync(filePath, { force: true })
    } catch {
      // best effort cleanup
    }
  }
}

export async function waitForFreshHeartbeat(
  filePath: string,
  timeoutMs = 3_000,
  maxAgeMs: number = HEARTBEAT_MAX_AGE_MS
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    if (isHeartbeatFresh(readInstanceHeartbeat(filePath), Date.now(), maxAgeMs)) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
