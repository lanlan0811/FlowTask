/**
 * 判断请求 Origin 是否为允许的渲染进程来源
 *
 * 允许：
 * - 无 Origin（Node 主进程 / MCP 子进程 / 命令行工具请求）
 * - 'null'（打包后 file:// 页面发起的 fetch）
 * - 开发模式下 ELECTRON_RENDERER_URL 对应的 origin
 *
 * 其他任意网页来源一律拒绝，配合自定义令牌请求头强制浏览器预检，阻断跨站调用本地 API。
 */
export function isAllowedRendererOrigin(
  origin: string | undefined | null,
  devRendererUrl?: string
): boolean {
  if (!origin) return true
  if (origin === 'null') return true

  if (devRendererUrl) {
    try {
      const devOrigin = new URL(devRendererUrl).origin
      if (origin === devOrigin) return true
    } catch {
      // 非法的开发地址配置直接忽略
    }
  }

  return false
}
