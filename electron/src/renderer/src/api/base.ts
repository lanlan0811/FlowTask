/**
 * API 基础路由与访问令牌工具函数
 *
 * 通过 IPC 获取内嵌服务端口与访问令牌，拼接 http://localhost:{port}/api
 */

let cachedToken: string | null = null
let loadingToken: Promise<string> | null = null

/**
 * 获取 API 基础地址（不含尾部斜杠）
 */
export async function getApiBaseUrl(): Promise<string> {
  // 通过 window.api 获取内嵌服务端口
  let port = 3456
  if (typeof window !== 'undefined' && (window as any).api?.getServerPort) {
    try {
      const p = await (window as any).api.getServerPort()
      if (p) port = p
    } catch {
      // 使用默认端口
    }
  }
  return `http://localhost:${port}/api`
}

/**
 * 获取本地 API 访问令牌（带缓存，避免每次请求都走 IPC）
 */
export async function getApiToken(): Promise<string> {
  if (cachedToken !== null) return cachedToken
  if (!loadingToken) {
    loadingToken = (async () => {
      try {
        const token = await (window as any).api?.getApiToken?.()
        if (typeof token === 'string') {
          cachedToken = token
          return token
        }
        return ''
      } catch {
        return ''
      } finally {
        loadingToken = null
      }
    })()
  }
  return loadingToken
}

/** 令牌轮换后清除本地缓存 */
export function invalidateApiTokenCache(): void {
  cachedToken = null
  loadingToken = null
}
