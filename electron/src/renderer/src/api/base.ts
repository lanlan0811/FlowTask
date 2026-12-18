/**
 * API 基础路由工具函数
 *
 * 统一处理 API 基础地址的构建，支持 Electron 模式和 demo 模式
 *
 * - demo 模式（Web 部署）：前端与 API 同源，使用相对路径 /api
 * - Electron 模式：通过 IPC 获取服务端口，拼接 http://localhost:{port}/api
 */

let cachedDemoMode: boolean | null = null

function isDemo(): boolean {
  if (cachedDemoMode === null) {
    cachedDemoMode = (import.meta as any).env?.VITE_DEMO_MODE === 'true'
  }
  return cachedDemoMode
}

/**
 * 获取 API 基础地址（不含尾部斜杠）
 * demo 模式直接返回相对路径 /api
 */
export async function getApiBaseUrl(): Promise<string> {
  if (isDemo()) {
    return '/api'
  }

  // Electron 模式：通过 window.api 获取端口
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
 * 同步获取 API 基础地址（针对已缓存端口场景）
 * 仅用于已知端口已确定的场景，否则返回默认值
 */
export function getApiBaseUrlSync(): string {
  if (isDemo()) {
    return '/api'
  }
  // Electron 模式默认为当地端口
  return 'http://localhost:3456/api'
}