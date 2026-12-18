import { randomBytes, timingSafeEqual } from 'crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getDataDir } from './paths'

/**
 * 本地 API 访问令牌管理
 *
 * - 优先使用环境变量 FLOWTASK_API_TOKEN（用于测试/自动化场景，固定令牌）
 * - 否则持久化在数据目录 api-token.txt 中，首次访问自动生成 32 字节随机 hex 令牌
 * - 每次读取均以文件/环境为准，不做跨模块内存缓存，保证主进程与内嵌服务看到同一令牌
 */

const TOKEN_FILE = 'api-token.txt'

export function getApiTokenFilePath(): string {
  return join(getDataDir(), TOKEN_FILE)
}

function generateToken(): string {
  return randomBytes(32).toString('hex')
}

function readTokenFile(): string | null {
  try {
    const filePath = getApiTokenFilePath()
    if (!existsSync(filePath)) return null
    const token = readFileSync(filePath, 'utf-8').trim()
    return token.length > 0 ? token : null
  } catch {
    return null
  }
}

function writeTokenFile(token: string): void {
  const dir = getDataDir()
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  const filePath = getApiTokenFilePath()
  writeFileSync(filePath, token, { encoding: 'utf-8', mode: 0o600 })
  try {
    chmodSync(filePath, 0o600)
  } catch {
    // Windows 上 chmod 语义有限，忽略失败（目录 ACL 由当前用户继承）
  }
}

/**
 * 获取当前有效的 API 令牌（不存在时自动生成并持久化）
 */
export function getApiToken(): string {
  const envToken = process.env.FLOWTASK_API_TOKEN?.trim()
  if (envToken) return envToken

  const existing = readTokenFile()
  if (existing) return existing

  const token = generateToken()
  writeTokenFile(token)
  return token
}

/**
 * 重置 API 令牌（写入新令牌并返回）
 * 使用 FLOWTASK_API_TOKEN 环境变量固定令牌时不允许重置
 */
export function rotateApiToken(): string {
  if (process.env.FLOWTASK_API_TOKEN?.trim()) {
    throw new Error('当前通过 FLOWTASK_API_TOKEN 环境变量固定令牌，无法在应用内重置')
  }
  const token = generateToken()
  writeTokenFile(token)
  return token
}

/**
 * 常量时间比较请求头中的令牌与期望令牌
 */
export function isValidApiToken(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || !provided || !expected) return false
  const providedBuf = Buffer.from(provided, 'utf-8')
  const expectedBuf = Buffer.from(expected, 'utf-8')
  if (providedBuf.length !== expectedBuf.length) return false
  return timingSafeEqual(providedBuf, expectedBuf)
}
