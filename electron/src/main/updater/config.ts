/**
 * 更新检查配置模块（最小化实现）
 *
 * A2 任务完整实现前，为 A3.3/A3.4 提供必要的配置读写能力。
 * 基于 JSON 文件持久化，
 * A2 任务可在此基础上扩展更多配置项与 IPC 接口。
 */

import { app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'

/** 更新检查配置 */
export interface UpdateConfig {
  /** 是否启用自动检查 */
  enableAutoCheck: boolean
  /** 检查间隔（毫秒），默认 24 小时 */
  checkInterval: number
  /** 检查间隔（小时数），用于外部配置展示 */
  checkIntervalHours: number
  /** latest.json 清单 URL */
  manifestUrl: string
  /** 上次检查时间（ISO 字符串，null 表示从未检查） */
  lastCheckTime: string | null
  /** 用户已跳过的版本列表 */
  skippedVersions: string[]
  /** 更新通道（stable/beta） */
  updateChannel: string
  /** 已下载并通过校验、等待安装的安装包记录（跨重启保留） */
  pendingInstall: { version: string; sha256: string } | null
}

/** 默认检查间隔：24 小时 */
export const DEFAULT_CHECK_INTERVAL = 24 * 60 * 60 * 1000

/** 默认配置 */
export const DEFAULT_UPDATE_CONFIG: UpdateConfig = {
  enableAutoCheck: true,
  checkInterval: DEFAULT_CHECK_INTERVAL,
  checkIntervalHours: 24,
  manifestUrl:
    process.env.FLOWTASK_UPDATE_MANIFEST_URL ||
    'https://updates.flowtask.app/releases/latest.json',
  lastCheckTime: null,
  skippedVersions: [],
  updateChannel: 'stable',
  pendingInstall: null
}

const CONFIG_FILE = 'update-config.json'

function getConfigPath(): string {
  return join(app.getPath('userData'), CONFIG_FILE)
}

/**
 * 加载更新配置
 * 文件不存在或解析失败时返回默认配置
 */
export function loadUpdateConfig(): UpdateConfig {
  try {
    const filePath = getConfigPath()
    if (!existsSync(filePath)) {
      return { ...DEFAULT_UPDATE_CONFIG }
    }
    const content = readFileSync(filePath, 'utf-8')
    const data = JSON.parse(content) as Partial<UpdateConfig>

    // 合并默认值，确保字段完整
    const pending = data.pendingInstall
    const validPending =
      pending &&
      typeof pending === 'object' &&
      typeof pending.version === 'string' &&
      typeof pending.sha256 === 'string'
        ? { version: pending.version, sha256: pending.sha256 }
        : null

    return {
      ...DEFAULT_UPDATE_CONFIG,
      ...data,
      // 旧版本配置里 manifestUrl 可能为空字符串，回填默认更新地址
      manifestUrl:
        typeof data.manifestUrl === 'string' && data.manifestUrl.trim().length > 0
          ? data.manifestUrl.trim()
          : DEFAULT_UPDATE_CONFIG.manifestUrl,
      // 确保 skippedVersions 是数组
      skippedVersions: Array.isArray(data.skippedVersions) ? data.skippedVersions : [],
      pendingInstall: validPending
    }
  } catch (err) {
    console.warn('[Updater] Failed to load update config:', err)
    return { ...DEFAULT_UPDATE_CONFIG }
  }
}

/**
 * 保存更新配置（全量写入）
 */
export function saveUpdateConfig(config: UpdateConfig): void {
  try {
    const filePath = getConfigPath()
    writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
  } catch (err) {
    console.warn('[Updater] Failed to save update config:', err)
  }
}

/**
 * 更新部分配置字段（增量合并）
 */
export function patchUpdateConfig(patch: Partial<UpdateConfig>): UpdateConfig {
  const current = loadUpdateConfig()
  const next = { ...current, ...patch }
  saveUpdateConfig(next)
  return next
}

/**
 * 判断是否应该执行更新检查
 * 规则：
 * - 未启用自动检查 → false
 * - 上次检查时间为 null → true
 * - 距上次检查时间超过 checkInterval → true
 * - 否则 → false
 */
export function shouldCheckUpdate(config: UpdateConfig): boolean {
  if (!config.enableAutoCheck) {
    return false
  }
  if (!config.lastCheckTime) {
    return true
  }
  const lastTime = new Date(config.lastCheckTime).getTime()
  if (Number.isNaN(lastTime)) {
    return true
  }
  const elapsed = Date.now() - lastTime
  return elapsed >= config.checkInterval
}

/**
 * 计算距下次检查的剩余时间（毫秒）
 * 返回 0 表示应立即检查
 */
export function timeUntilNextCheck(config: UpdateConfig): number {
  if (!config.enableAutoCheck) {
    return Infinity
  }
  if (!config.lastCheckTime) {
    return 0
  }
  const lastTime = new Date(config.lastCheckTime).getTime()
  if (Number.isNaN(lastTime)) {
    return 0
  }
  const elapsed = Date.now() - lastTime
  const remaining = config.checkInterval - elapsed
  return remaining > 0 ? remaining : 0
}
