/**
 * API 基础路由工具函数
 *
 * 通过 IPC 获取内嵌服务端口，拼接 http://localhost:{port}/api
 */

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
