import { join } from 'path'
import { homedir } from 'os'
import { app } from 'electron'

/**
 * 路径解析工具（Electron 桌面端使用）
 */

/**
 * 获取数据目录
 *
 * 优先级：
 * 1. FLOWTASK_DATA_DIR 环境变量
 * 2. Electron：app.getPath('userData')
 * 3. 默认 ~/.flowtask（用户主目录）
 */
export function getDataDir(): string {
  if (process.env.FLOWTASK_DATA_DIR) {
    return process.env.FLOWTASK_DATA_DIR
  }

  try {
    return app.getPath('userData')
  } catch {
    // app 未就绪时回退
  }

  return join(homedir(), '.flowtask')
}

/**
 * 获取指定文件在数据目录下的完整路径
 */
export function getDataFilePath(fileName: string): string {
  return join(getDataDir(), fileName)
}
