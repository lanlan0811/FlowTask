import fs from 'node:fs'
import path from 'node:path'

export type MobileGatewayLogValue = string | number | boolean | null | undefined

export interface MobileGatewayLoggerOptions {
  filePath?: string | null
  sink?: (line: string) => void
  now?: () => Date
}

const ALLOWED_FIELDS = new Set([
  'interfaceName',
  'address',
  'port',
  'reason',
  'errorCode',
  'phase',
  'protocol',
  'enabled',
  'running',
  'action',
  'result',
  'deviceId',
  'remoteAddress'
])

function sanitizeString(value: string): string {
  let normalized = ''
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    normalized += code <= 0x1f || code === 0x7f ? ' ' : value[index]
  }
  return normalized.replace(/\s+/g, ' ').trim().slice(0, 200)
}

/**
 * 只写固定事件名和白名单原始类型的字段；令牌、口令、证书私钥等键和嵌套对象
 * 一律丢弃，避免调用方把敏感数据带入诊断日志。
 */
export class MobileGatewayLogger {
  private readonly filePath: string | null
  private readonly sink: ((line: string) => void) | undefined
  private readonly now: () => Date

  constructor(options: MobileGatewayLoggerOptions = {}) {
    this.filePath = options.filePath === undefined ? null : options.filePath
    this.sink = options.sink
    this.now = options.now ?? (() => new Date())
  }

  log(event: string, fields: Record<string, MobileGatewayLogValue> = {}): void {
    const safeFields: Record<string, string | number | boolean | null> = {}
    for (const [key, value] of Object.entries(fields)) {
      if (!ALLOWED_FIELDS.has(key)) continue
      if (value === undefined) continue
      if (value === null) {
        safeFields[key] = null
      } else if (typeof value === 'string') {
        safeFields[key] = sanitizeString(value)
      } else if (typeof value === 'number') {
        safeFields[key] = Number.isFinite(value) ? value : null
      } else if (typeof value === 'boolean') {
        safeFields[key] = value
      }
    }
    const entry = {
      ts: this.now().toISOString(),
      event: sanitizeString(event),
      ...safeFields
    }
    const line = JSON.stringify(entry)
    if (this.filePath) {
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
        fs.appendFileSync(this.filePath, `${line}\n`, { encoding: 'utf8', mode: 0o600 })
      } catch {
        // 诊断日志失败不影响安全关闭/拒绝启动；不要把错误原文写入日志。
      }
    }
    this.sink?.(line)
  }
}
