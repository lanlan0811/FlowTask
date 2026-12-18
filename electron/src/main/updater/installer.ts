/** 待安装更新记录 */
export interface PendingInstallRecord {
  version: string
  sha256: string
}

/** 版本号白名单：避免路径穿越/非法文件名 */
export function isSafeInstallerVersion(version: string): boolean {
  if (typeof version !== 'string') return false
  if (version.length === 0 || version.length > 64) return false
  return /^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(version)
}

/** Windows NSIS 静默更新安装参数 */
export function buildInstallerArgs(): string[] {
  return ['/S', '--updated', '--force-run']
}

/** 校验待安装记录及安装包文件（文件存在且 SHA-256 与记录一致） */
export function validatePendingInstaller(
  record: PendingInstallRecord | null,
  fileExists: boolean,
  computeFileSha256: (() => string) | null
): { success: boolean; error?: string } {
  if (!record) {
    return { success: false, error: '没有待安装的更新包' }
  }
  if (!isSafeInstallerVersion(record.version)) {
    return { success: false, error: '待安装版本号不合法' }
  }
  if (!/^[a-f0-9]{64}$/.test(record.sha256)) {
    return { success: false, error: '待安装记录哈希值不合法' }
  }
  if (!fileExists) {
    return { success: false, error: '安装包文件不存在或已被清理' }
  }
  if (!computeFileSha256) {
    return { success: false, error: '无法校验安装包' }
  }
  let actual: string
  try {
    actual = computeFileSha256()
  } catch (err) {
    return { success: false, error: `读取安装包失败：${(err as Error).message}` }
  }
  if (actual !== record.sha256) {
    return { success: false, error: '安装包校验失败：SHA256 不一致' }
  }
  return { success: true }
}
