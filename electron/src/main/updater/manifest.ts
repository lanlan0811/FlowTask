import { net } from 'electron'

/**
 * latest.json 版本清单类型定义
 * 对应 docs/updates/latest.schema.json 规范
 */
export interface LatestManifest {
  /** 版本号（语义化 x.y.z） */
  version: string
  /** 发布时间（ISO 8601 UTC，以 Z 结尾） */
  releaseDate: string
  /** 安装包下载地址（HTTPS） */
  url: string
  /** 安装包 SHA256 哈希值（小写十六进制，64 字符） */
  sha256: string
  /** 更新说明文本 */
  releaseNotes: string
  /** 是否关键更新 */
  isCritical: boolean
  /** 最低兼容版本（可选） */
  minRequiredVersion?: string
  /** 清单签名（可选，预留） */
  signature?: string
}

/** 错误类型枚举 */
export type ManifestFetchErrorKind =
  | 'network'
  | 'timeout'
  | 'not_found'
  | 'server_error'
  | 'parse_error'
  | 'invalid_schema'

/**
 * 清单请求错误
 * 携带错误类型、状态码、重试次数等上下文，便于日志与用户提示
 */
export class ManifestFetchError extends Error {
  constructor(
    public readonly kind: ManifestFetchErrorKind,
    message: string,
    public readonly statusCode?: number,
    public readonly retryCount?: number
  ) {
    super(message)
    this.name = 'ManifestFetchError'
  }

  /** 友好的用户提示文案 */
  toUserMessage(): string {
    switch (this.kind) {
      case 'network':
        return '网络连接失败，请检查网络'
      case 'timeout':
        return '请求超时，请稍后重试'
      case 'not_found':
        return '更新服务器未找到版本清单'
      case 'server_error':
        return '服务器异常，请稍后重试'
      case 'parse_error':
        return '版本清单格式错误'
      case 'invalid_schema':
        return '版本清单内容不合法'
      default:
        return '检查更新失败，请稍后重试'
    }
  }
}

/** 请求配置选项 */
export interface FetchManifestOptions {
  /** 请求超时时间（毫秒），默认 10000 */
  timeout?: number
  /** 最大重试次数，默认 2（共 3 次请求） */
  maxRetries?: number
  /** 是否禁用日志记录（用于测试） */
  silent?: boolean
}

const DEFAULT_TIMEOUT = 10000
const DEFAULT_MAX_RETRIES = 2
// 重试间隔递增（1s/2s）
const RETRY_INTERVALS = [1000, 2000]

/**
 * 对 URL 进行脱敏处理，隐藏敏感信息
 * - 隐藏 URL query 参数中的 token/key/signature 等敏感字段
 */
function sanitizeUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const sensitiveKeys = ['token', 'key', 'signature', 'access_token', 'api_key']
    sensitiveKeys.forEach((k) => {
      if (parsed.searchParams.has(k)) {
        parsed.searchParams.set(k, '***')
      }
    })
    return parsed.toString()
  } catch {
    // URL 解析失败，返回截断后的原始值
    return url.length > 100 ? url.slice(0, 100) + '...' : url
  }
}

/**
 * 使用 Electron net 模块发起 HTTP GET 请求
 * 返回 { statusCode, body } 或抛出 ManifestFetchError
 */
function httpRequest(url: string, timeoutMs: number): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    let request: Electron.ClientRequest
    try {
      request = net.request({ url, method: 'GET' })
    } catch (err) {
      reject(new ManifestFetchError('network', `Failed to create request: ${(err as Error).message}`))
      return
    }

    const timeoutHandle = setTimeout(() => {
      try {
        request.abort()
      } catch {
        // 忽略 abort 错误
      }
      reject(new ManifestFetchError('timeout', `Request timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    request.on('response', (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
      })
      response.on('end', () => {
        clearTimeout(timeoutHandle)
        const body = Buffer.concat(chunks).toString('utf-8')
        resolve({ statusCode: response.statusCode, body })
      })
      response.on('error', (err: Error) => {
        clearTimeout(timeoutHandle)
        reject(new ManifestFetchError('network', `Response error: ${err.message}`))
      })
    })

    request.on('error', (err: Error) => {
      clearTimeout(timeoutHandle)
      reject(new ManifestFetchError('network', `Request error: ${err.message}`))
    })

    request.end()
  })
}

/**
 * 验证 latest.json 数据结构合法性
 * 校验必填字段类型与格式，遵循 docs/updates/latest.schema.json 规范
 */
export function validateManifest(data: unknown): { valid: boolean; error?: string } {
  if (!data || typeof data !== 'object') {
    return { valid: false, error: 'Manifest is not an object' }
  }
  const m = data as Record<string, unknown>

  const requiredStringFields = ['version', 'releaseDate', 'url', 'sha256', 'releaseNotes']
  for (const key of requiredStringFields) {
    if (typeof m[key] !== 'string' || (m[key] as string).length === 0) {
      return { valid: false, error: `Field "${key}" must be a non-empty string` }
    }
  }
  if (typeof m.isCritical !== 'boolean') {
    return { valid: false, error: 'Field "isCritical" must be a boolean' }
  }
  if (m.minRequiredVersion !== undefined && typeof m.minRequiredVersion !== 'string') {
    return { valid: false, error: 'Field "minRequiredVersion" must be a string if present' }
  }
  if (m.signature !== undefined && typeof m.signature !== 'string') {
    return { valid: false, error: 'Field "signature" must be a string if present' }
  }
  // sha256 长度与小写十六进制校验
  if (!/^[a-f0-9]{64}$/.test(m.sha256 as string)) {
    return { valid: false, error: 'Field "sha256" must be 64-char lowercase hex' }
  }
  // url 必须 HTTPS
  if (!(m.url as string).startsWith('https://')) {
    return { valid: false, error: 'Field "url" must be HTTPS' }
  }
  return { valid: true }
}

/**
 * 从服务器拉取 latest.json 版本清单（不含重试）
 * @throws {ManifestFetchError}
 */
async function fetchOnce(url: string, timeoutMs: number): Promise<LatestManifest> {
  const startTime = Date.now()
  const { statusCode, body } = await httpRequest(url, timeoutMs)
  void startTime // 预留用于后续日志扩展

  // HTTP 4xx/5xx 不重试，直接抛出
  if (statusCode === 404) {
    throw new ManifestFetchError('not_found', `HTTP 404: manifest not found`, statusCode)
  }
  if (statusCode >= 400 && statusCode < 500) {
    throw new ManifestFetchError('not_found', `HTTP ${statusCode}: client error`, statusCode)
  }
  if (statusCode >= 500) {
    throw new ManifestFetchError('server_error', `HTTP ${statusCode}: server error`, statusCode)
  }

  // JSON 解析
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (err) {
    throw new ManifestFetchError('parse_error', `JSON parse failed: ${(err as Error).message}`, statusCode)
  }

  // 结构校验
  const validation = validateManifest(parsed)
  if (!validation.valid) {
    throw new ManifestFetchError('invalid_schema', validation.error || 'Invalid manifest', statusCode)
  }

  return parsed as LatestManifest
}

/**
 * 判断错误是否可重试
 * 仅网络错误/超时重试，HTTP 4xx/5xx 不重试
 */
function isRetryableError(err: unknown): boolean {
  if (err instanceof ManifestFetchError) {
    return err.kind === 'network' || err.kind === 'timeout'
  }
  return false
}

/**
 * 从服务器拉取 latest.json 版本清单
 * 含超时、重试、错误处理、日志记录
 *
 * @param manifestUrl latest.json 的完整 URL
 * @param options 请求配置选项
 * @returns Promise<LatestManifest>
 * @throws {ManifestFetchError}
 *
 * @example
 * ```ts
 * const manifest = await fetchLatestManifest('https://updates.flowtask.app/releases/latest.json')
 * console.log(manifest.version) // "1.2.3"
 * ```
 */
export async function fetchLatestManifest(
  manifestUrl: string,
  options: FetchManifestOptions = {}
): Promise<LatestManifest> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
  const silent = options.silent ?? false
  const safeUrl = sanitizeUrl(manifestUrl)

  if (!silent) {
    console.log(
      `[Updater] Fetching manifest from ${safeUrl} (timeout=${timeout}ms, maxRetries=${maxRetries})`
    )
  }

  let lastError: unknown
  let attempt = 0
  const totalAttempts = maxRetries + 1 // 共 maxRetries+1 次请求

  for (attempt = 0; attempt < totalAttempts; attempt++) {
    const startTime = Date.now()
    try {
      const result = await fetchOnce(manifestUrl, timeout)
      const elapsed = Date.now() - startTime
      if (!silent) {
        console.log(
          `[Updater] Manifest fetched successfully (attempt=${attempt + 1}, elapsed=${elapsed}ms, version=${result.version})`
        )
      }
      return result
    } catch (err) {
      lastError = err
      const elapsed = Date.now() - startTime
      const isLast = attempt === totalAttempts - 1
      const retryable = isRetryableError(err)

      if (!silent) {
        const errInfo =
          err instanceof ManifestFetchError ? `${err.kind}: ${err.message}` : (err as Error).message
        if (isLast || !retryable) {
          console.error(
            `[Updater] Fetch failed (attempt=${attempt + 1}, elapsed=${elapsed}ms): ${errInfo}`
          )
        } else {
          console.warn(
            `[Updater] Fetch failed (attempt=${attempt + 1}, elapsed=${elapsed}ms): ${errInfo}, retrying in ${RETRY_INTERVALS[attempt] || 2000}ms`
          )
        }
      }

      if (isLast || !retryable) {
        // 不可重试或已达到最大重试次数，终止重试
        break
      }

      // 等待重试间隔（递增 1s/2s）
      const delay = RETRY_INTERVALS[attempt] || 2000
      await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }
  }

  // 全部重试失败，抛出聚合错误
  if (lastError instanceof ManifestFetchError) {
    throw new ManifestFetchError(
      lastError.kind,
      `${lastError.message} (after ${attempt} attempts)`,
      lastError.statusCode,
      attempt
    )
  }
  throw new ManifestFetchError(
    'network',
    `Unknown error after ${attempt} attempts: ${(lastError as Error)?.message || 'unknown'}`
  )
}
