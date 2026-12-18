import { EventEmitter } from 'events'
import { loadUpdateConfig, saveUpdateConfig, patchUpdateConfig, DEFAULT_UPDATE_CONFIG, UpdateConfig } from './config'

export const UPDATE_CONFIG_EVENTS = {
  CONFIG_CHANGED: 'update-config-changed'
} as const

class UpdateConfigService extends EventEmitter {
  private static instance: UpdateConfigService

  static getInstance(): UpdateConfigService {
    if (!UpdateConfigService.instance) {
      UpdateConfigService.instance = new UpdateConfigService()
    }
    return UpdateConfigService.instance
  }

  getUpdateConfig(): UpdateConfig {
    return loadUpdateConfig()
  }

  setUpdateConfig(partial: Partial<UpdateConfig>): UpdateConfig {
    const config = patchUpdateConfig(partial)
    this.emitConfigChanged(config)
    return config
  }

  addSkippedVersion(version: string): UpdateConfig {
    const config = loadUpdateConfig()
    if (config.skippedVersions.includes(version)) {
      return config
    }
    config.skippedVersions = [...config.skippedVersions, version]
    saveUpdateConfig(config)
    this.emitConfigChanged(config)
    return config
  }

  removeSkippedVersion(version: string): UpdateConfig {
    const config = loadUpdateConfig()
    config.skippedVersions = config.skippedVersions.filter(v => v !== version)
    saveUpdateConfig(config)
    this.emitConfigChanged(config)
    return config
  }

  shouldCheckUpdate(): boolean {
    const config = loadUpdateConfig()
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

  resetToDefaults(): UpdateConfig {
    saveUpdateConfig({ ...DEFAULT_UPDATE_CONFIG })
    this.emitConfigChanged({ ...DEFAULT_UPDATE_CONFIG })
    return { ...DEFAULT_UPDATE_CONFIG }
  }

  private emitConfigChanged(config: UpdateConfig): void {
    this.emit(UPDATE_CONFIG_EVENTS.CONFIG_CHANGED, config)
  }
}

export function getUpdateConfigService(): UpdateConfigService {
  return UpdateConfigService.getInstance()
}
