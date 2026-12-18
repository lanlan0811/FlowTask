import { defineStore } from 'pinia'

export interface NotificationSettings {
  dueReminder: boolean
  reminderAdvance: '30min' | '1hour' | '1day'
  statusChange: boolean
  progressReport: boolean
  silentStart: string // 静默时段开始，如 '22:00'
  silentEnd: string // 静默时段结束，如 '08:00'
}

const STORAGE_KEYS = {
  notificationSettings: 'app-notificationSettings'
} as const

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key)
    if (stored !== null) return JSON.parse(stored)
  } catch {
    // ignore
  }
  return fallback
}

function saveToStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore
  }
}

export const useAppStore = defineStore('app', {
  state: () => ({
    serverPort: 3456 as number,
    notificationSettings: loadFromStorage<NotificationSettings>(STORAGE_KEYS.notificationSettings, {
      dueReminder: true,
      reminderAdvance: '30min',
      statusChange: true,
      progressReport: false,
      silentStart: '22:00',
      silentEnd: '08:00'
    }),
    // 是否开放本地服务 API（监听 0.0.0.0 允许局域网访问）
    exposeApi: false as boolean,
    // 当前服务监听地址（'127.0.0.1' / '0.0.0.0'），服务未启动时为 null
    serverHost: null as string | null,
    // 服务配置切换中状态（重启服务期间为 true）
    isSwitchingServerConfig: false as boolean,
    // IPC 监听器清理函数（initApp 重入时先清理，避免监听器叠加）
    _cleanupServerConfigChanged: null as (() => void) | null
  }),

  actions: {
    async initApp() {
      // 获取本地服务端口
      try {
        const port = await window.api.getServerPort()
        if (port) this.serverPort = port
      } catch {
        // fallback to default
      }

      // 加载服务配置（监听地址、是否开放 API）
      try {
        const config = await window.api.getServerConfig()
        this.exposeApi = config.exposeApi
        const host = await window.api.getServerHost()
        this.serverHost = host
      } catch {
        // fallback to default
      }

      // 监听服务配置变更（先清理上次注册的监听器，防止 initApp 重复调用导致叠加）
      if (this._cleanupServerConfigChanged) {
        this._cleanupServerConfigChanged()
        this._cleanupServerConfigChanged = null
      }
      this._cleanupServerConfigChanged = window.api.onServerConfigChanged((config) => {
        this.exposeApi = config.exposeApi
        window.api.getServerHost().then((host) => {
          this.serverHost = host
        })
      })
    },

    updateNotificationSettings(settings: Partial<NotificationSettings>) {
      this.notificationSettings = { ...this.notificationSettings, ...settings }
      saveToStorage(STORAGE_KEYS.notificationSettings, this.notificationSettings)
      // 通知主进程更新推送规则
      window.api.updateNotificationSettings(this.notificationSettings)
    },

    /**
     * 切换「开放本地服务 API」开关
     * 开启后服务监听 0.0.0.0（允许局域网访问），关闭后监听 127.0.0.1（仅本机）
     * 主进程使用 switchListenHost 快速切换监听地址（毫秒级，不重启 NestJS 应用）
     * 失败时回滚配置
     */
    async setExposeApi(value: boolean): Promise<boolean> {
      this.isSwitchingServerConfig = true
      try {
        const result = await window.api.setServerConfig({ exposeApi: value })
        if (result.success) {
          this.exposeApi = result.config.exposeApi
          const host = await window.api.getServerHost()
          this.serverHost = host
        } else {
          // 切换失败，同步回滚后的配置
          this.exposeApi = result.config.exposeApi
          if (result.error) {
            console.error('[FlowTask] 切换服务配置失败:', result.error)
          }
        }
        return result.success
      } catch (error) {
        console.error('[FlowTask] 切换服务配置异常:', error)
        return false
      } finally {
        this.isSwitchingServerConfig = false
      }
    }
  }
})
