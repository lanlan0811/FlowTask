import { defineStore } from 'pinia'
import { useNotificationStore } from './notification'

export type AppMode = 'local' | 'online'

/**
 * 数据源策略（仅本地模式下生效）
 * - sqlite：使用本地 SQLite 数据库
 * - online-pg：使用 PostgreSQL 数据库（可为本地或远程任意地址）
 */
export type DbStrategy = 'sqlite' | 'online-pg'

export interface NotificationSettings {
  dueReminder: boolean
  reminderAdvance: '30min' | '1hour' | '1day'
  statusChange: boolean
  progressReport: boolean
  silentStart: string // 静默时段开始，如 '22:00'
  silentEnd: string // 静默时段结束，如 '08:00'
}

export interface SyncStatus {
  lastSyncTime: string | null
  syncing: boolean
  conflictCount: number
}

/**
 * PostgreSQL 连接配置
 */
export interface PgConfig {
  host: string
  port: number
  username: string
  password: string
  database: string
  ssl: boolean
}

const STORAGE_KEYS = {
  mode: 'app-mode',
  serviceUrl: 'app-serviceUrl',
  notificationSettings: 'app-notificationSettings',
  pgConfig: 'app-pgConfig',
  localStrategy: 'app-localStrategy'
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
    mode: loadFromStorage<AppMode>(STORAGE_KEYS.mode, 'local'),
    serviceUrl: loadFromStorage<string>(STORAGE_KEYS.serviceUrl, 'https://api.flowtask.com'),
    isOnline: false,
    serverPort: 3456 as number,
    notificationSettings: loadFromStorage<NotificationSettings>(STORAGE_KEYS.notificationSettings, {
      dueReminder: true,
      reminderAdvance: '30min',
      statusChange: true,
      progressReport: false,
      silentStart: '22:00',
      silentEnd: '08:00'
    }),
    syncStatus: {
      lastSyncTime: null,
      syncing: false,
      conflictCount: 0
    } as SyncStatus,
    // ===== 数据库配置 =====
    // PostgreSQL 连接配置（使用 PostgreSQL 数据库时使用）
    pgConfig: loadFromStorage<PgConfig>(STORAGE_KEYS.pgConfig, {
      host: '',
      port: 5432,
      username: '',
      password: '',
      database: 'flowtask',
      ssl: false
    }),
    // 本地模式下的数据库策略：sqlite 始终用本地；online-pg 网络连通时用线上 PG
    localStrategy: loadFromStorage<DbStrategy>(STORAGE_KEYS.localStrategy, 'sqlite'),
    // 数据库切换中状态（热切换数据源期间为 true）
    isSwitchingDatabase: false as boolean,
    // ===== 服务配置（本地模式）=====
    // 是否开放本地服务 API（监听 0.0.0.0 允许局域网访问）
    exposeApi: false as boolean,
    // 当前服务监听地址（'127.0.0.1' / '0.0.0.0'），服务未启动时为 null
    serverHost: null as string | null,
    // 服务配置切换中状态（重启服务期间为 true）
    isSwitchingServerConfig: false as boolean,
    // IPC 监听器清理函数（initApp 重入时先清理，避免监听器叠加）
    _cleanupNetworkStatusChange: null as (() => void) | null,
    _cleanupSyncStatusChange: null as (() => void) | null,
    _cleanupServerConfigChanged: null as (() => void) | null
  }),

  getters: {
    isLocalMode: (state): boolean => state.mode === 'local',
    isOnlineMode: (state): boolean => state.mode === 'online',
    currentBaseURL: (state): string => {
      if (state.mode === 'online') {
        return `${state.serviceUrl}/api`
      }
      return `http://localhost:${state.serverPort}/api`
    }
  },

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

      // 检查网络连通性
      await this.checkNetwork()

      // ===== 启动时同步数据库配置到主进程 =====
      // 修复：应用启动时主进程仅设置 isOnline，未恢复用户保存的 mode/localStrategy/pgConfig，
      // 导致 PostgreSQL 配置在重启后失效（仍使用默认 SQLite）。
      // 此处将渲染进程持久化的配置同步到主进程运行时状态，仅在非默认配置时同步以避免不必要的 NestJS 重启。
      // - 在线模式且网络连通：同步 online 配置（在线模式离线时不同步，回退到默认 SQLite 作为兜底）
      // - 本地模式 + online-pg 策略 + 已配置 PG：同步 PostgreSQL 配置（PG 作为主数据源，可为远程地址）
      const needsDbSync =
        (this.mode === 'online' && this.isOnline) ||
        (this.mode === 'local' &&
          this.localStrategy === 'online-pg' &&
          !!this.pgConfig.host &&
          !!this.pgConfig.database)
      if (needsDbSync) {
        await this.switchDatabase(this.mode, this.pgConfig)
      }

      // 监听主进程网络状态变化（先清理上次注册的监听器，防止 initApp 重复调用导致叠加）
      if (this._cleanupNetworkStatusChange) {
        this._cleanupNetworkStatusChange()
        this._cleanupNetworkStatusChange = null
      }

      // 防抖计时器：防止网络检测不稳定时频繁切换模式
      let networkDebounceTimer: ReturnType<typeof setTimeout> | null = null
      this._cleanupNetworkStatusChange = window.api.onNetworkStatusChange((online: boolean) => {
        const wasOnline = this.isOnline
        this.isOnline = online

        if (!online && this.mode === 'online') {
          // 离线防抖：延迟 5 秒再次确认，避免网络波动导致误切换
          if (networkDebounceTimer) {
            clearTimeout(networkDebounceTimer)
            networkDebounceTimer = null
          }
          networkDebounceTimer = setTimeout(() => {
            if (!this.isOnline && this.mode === 'online') {
              this.mode = 'local'
              saveToStorage(STORAGE_KEYS.mode, this.mode)
              console.warn('[FlowTask] 网络离线超过5秒，自动切换到本地模式')
            }
            networkDebounceTimer = null
          }, 5000)
        } else if (online && !wasOnline) {
          // 网络恢复时取消待执行的离线防抖
          if (networkDebounceTimer) {
            clearTimeout(networkDebounceTimer)
            networkDebounceTimer = null
          }
          useNotificationStore().notifySystem('网络已恢复', '', 'success')
        }
      })

      // 监听同步状态变化（先清理上次注册的监听器，防止 initApp 重复调用导致叠加）
      if (this._cleanupSyncStatusChange) {
        this._cleanupSyncStatusChange()
        this._cleanupSyncStatusChange = null
      }
      this._cleanupSyncStatusChange = window.api.onSyncStatusChange((status: SyncStatus) => {
        this.syncStatus = status
      })
    },

    async switchMode(mode: AppMode): Promise<boolean> {
      const previousMode = this.mode
      this.mode = mode
      saveToStorage(STORAGE_KEYS.mode, mode)
      const success = await this.switchDatabase(mode, this.pgConfig)
      if (!success) {
        this.mode = previousMode
        saveToStorage(STORAGE_KEYS.mode, previousMode)
        console.error('[FlowTask] 模式切换失败，已回滚到', previousMode)
        return false
      }
      return true
    },

    setServiceUrl(url: string) {
      this.serviceUrl = url
      saveToStorage(STORAGE_KEYS.serviceUrl, url)
    },

    /**
     * 设置 PostgreSQL 连接配置
     */
    setPgConfig(config: Partial<PgConfig>) {
      this.pgConfig = { ...this.pgConfig, ...config }
      saveToStorage(STORAGE_KEYS.pgConfig, this.pgConfig)
    },

    /**
     * 设置本地模式下的数据库策略
     * sqlite：使用本地 SQLite 数据库
     * online-pg：使用 PostgreSQL 数据库（可为本地或远程任意地址）
     *
     * 返回 false 表示切换失败（如 PG 连接不可用），此时 localStrategy 会回滚到之前的值
     */
    async setLocalStrategy(strategy: DbStrategy): Promise<boolean> {
      const previousStrategy = this.localStrategy
      this.localStrategy = strategy
      saveToStorage(STORAGE_KEYS.localStrategy, strategy)
      // 本地模式下策略变更通过 DSM 热切换数据源（不重启服务）
      if (this.mode === 'local') {
        const success = await this.switchDatabase('local', this.pgConfig)
        if (!success) {
          // 切换失败，回滚策略
          this.localStrategy = previousStrategy
          saveToStorage(STORAGE_KEYS.localStrategy, previousStrategy)
          return false
        }
      }
      return true
    },

    /**
     * 通知主进程切换数据库模式（双 DataSource 热切换，不重启服务）
     * 主进程通过 HTTP 调用 NestJS 的 /api/system/db-mode 端点，
     * 由 DataSourceManagerService 执行热切换（含连接测试、懒加载、回滚）。
     * 切换成功后自动刷新任务列表，从新数据源加载任务。
     *
     * 注意：pgConfig 必须转换为普通对象再传入 IPC，
     * Pinia state 是响应式 Proxy，结构化克隆算法无法克隆 Proxy，
     * 直接传递会报 "An object could not be cloned" 错误
     */
    async switchDatabase(mode: AppMode, pgConfig: PgConfig): Promise<boolean> {
      this.isSwitchingDatabase = true
      try {
        // 将响应式 Proxy 转换为普通对象，避免 IPC 克隆失败
        const plainPgConfig = JSON.parse(JSON.stringify(pgConfig)) as PgConfig
        const result = await window.api.switchDatabaseMode({
          mode,
          pgConfig: plainPgConfig,
          localStrategy: this.localStrategy,
          isOnline: this.isOnline
        })
        // 切换成功后刷新任务列表，从新数据源加载任务数据
        if (result) {
          const { useTaskStore } = await import('./task')
          const taskStore = useTaskStore()
          await taskStore.loadTasks()
        }
        return result
      } catch (error) {
        console.error('[FlowTask] 切换数据库模式失败:', error)
        return false
      } finally {
        this.isSwitchingDatabase = false
      }
    },

    /**
     * 测试 PostgreSQL 数据库连接是否可用
     */
    async testDbConnection(config?: Partial<PgConfig>): Promise<boolean> {
      try {
        const fullConfig = { ...this.pgConfig, ...config }
        return await window.api.testDbConnection(fullConfig)
      } catch {
        return false
      }
    },

    async checkNetwork() {
      try {
        this.isOnline = await window.api.checkNetwork()
      } catch {
        this.isOnline = false
      }
    },

    async testConnection(url?: string): Promise<boolean> {
      try {
        return await window.api.testConnection(url || this.serviceUrl)
      } catch {
        return false
      }
    },

    async syncData(): Promise<boolean> {
      if (this.syncStatus.syncing) return false
      this.syncStatus.syncing = true
      try {
        const result = await window.api.syncData()
        if (result) {
          this.syncStatus.lastSyncTime = new Date().toISOString()
        }
        return result
      } catch {
        return false
      } finally {
        this.syncStatus.syncing = false
      }
    },

    async getSyncStatus(): Promise<SyncStatus> {
      try {
        const status = await window.api.getSyncStatus()
        this.syncStatus = status
        return status
      } catch {
        return this.syncStatus
      }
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
     *
     * @returns 是否切换成功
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
