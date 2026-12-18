/**
 * 内嵌 NestJS 服务配置模块
 *
 * 管理服务监听地址的持久化存储，支持在 127.0.0.1（仅本机）和 0.0.0.0（开放外部访问）之间切换。
 * 基于 JSON 文件持久化（参考 update-config.json 模式）。
 *
 * 配置持久化在 Electron userData 目录下。
 */

import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { app } from 'electron'
import { getDataDir } from './paths'

/** 服务监听配置 */
export interface ServerConfig {
  /**
   * 监听地址
   * - '127.0.0.1'：仅本机访问（默认）
   * - '0.0.0.0'：开放外部访问（局域网可访问）
   */
  host: string
  /** 是否开放本地服务 API（仅本地模式生效） */
  exposeApi: boolean
}

/** 默认配置：仅本机访问 */
export const DEFAULT_SERVER_CONFIG: ServerConfig = {
  host: '127.0.0.1',
  exposeApi: false
}

/** 开放外部访问时的监听地址 */
export const EXPOSED_HOST = '0.0.0.0'
/** 仅本机访问时的监听地址 */
export const LOCAL_HOST = '127.0.0.1'

const CONFIG_FILE = 'server-config.json'

function getConfigPath(): string {
  try {
    return join(app.getPath('userData'), CONFIG_FILE)
  } catch {
    // app 未就绪时回退
  }
  return join(getDataDir(), CONFIG_FILE)
}

/**
 * 加载服务配置
 * 文件不存在或解析失败时返回默认配置
 */
export function loadServerConfig(): ServerConfig {
  try {
    const filePath = getConfigPath()
    if (!existsSync(filePath)) {
      return { ...DEFAULT_SERVER_CONFIG }
    }
    const content = readFileSync(filePath, 'utf-8')
    const data = JSON.parse(content) as Partial<ServerConfig>

    // 合并默认值，确保字段完整
    return {
      host: typeof data.host === 'string' ? data.host : DEFAULT_SERVER_CONFIG.host,
      exposeApi: typeof data.exposeApi === 'boolean' ? data.exposeApi : DEFAULT_SERVER_CONFIG.exposeApi
    }
  } catch (err) {
    console.warn('[FlowTask] Failed to load server config:', err)
    return { ...DEFAULT_SERVER_CONFIG }
  }
}

/**
 * 保存服务配置（全量写入）
 */
export function saveServerConfig(config: ServerConfig): void {
  try {
    const filePath = getConfigPath()
    writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
  } catch (err) {
    console.warn('[FlowTask] Failed to save server config:', err)
  }
}

/**
 * 更新部分配置字段（增量合并）
 */
export function patchServerConfig(patch: Partial<ServerConfig>): ServerConfig {
  const current = loadServerConfig()
  const next = { ...current, ...patch }
  saveServerConfig(next)
  return next
}

/**
 * 根据是否开放 API 计算实际监听地址
 * @param config 服务配置
 * @returns 监听地址（'0.0.0.0' 或 '127.0.0.1'）
 */
export function resolveListenHost(config: ServerConfig): string {
  return config.exposeApi ? EXPOSED_HOST : LOCAL_HOST
}
