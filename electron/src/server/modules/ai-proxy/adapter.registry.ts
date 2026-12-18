/**
 * 适配器注册与发现机制
 *
 * 职责：
 * 1. 注册各厂商适配器构造函数
 * 2. 按 providerId 获取适配器实例（单例）
 * 3. 列出所有已注册厂商配置
 * 4. 支持动态注册自定义适配器
 */

import { Injectable, Logger } from '@nestjs/common'
import type { IAIAdapter, AdapterConstructor } from './adapter.interface'
import type { ProviderId, ProviderConfig } from './types'

@Injectable()
export class AdapterRegistry {
  private readonly logger = new Logger(AdapterRegistry.name)
  /** 适配器构造函数注册表 */
  private readonly constructors = new Map<ProviderId, AdapterConstructor>()
  /** 适配器实例缓存（单例） */
  private readonly instances = new Map<ProviderId, IAIAdapter>()

  /**
   * 注册适配器构造函数
   * @param providerId 厂商标识
   * @param constructor 适配器构造函数
   */
  register(providerId: ProviderId, constructor: AdapterConstructor): void {
    if (this.constructors.has(providerId)) {
      this.logger.warn(`适配器「${providerId}」已注册，将被覆盖`)
    }
    this.constructors.set(providerId, constructor)
    // 清除旧实例缓存
    this.instances.delete(providerId)
    this.logger.log(`已注册适配器: ${providerId}`)
  }

  /**
   * 批量注册适配器
   * @param adapters 适配器构造函数映射
   */
  registerAll(adapters: Record<ProviderId, AdapterConstructor>): void {
    for (const [id, ctor] of Object.entries(adapters)) {
      this.register(id as ProviderId, ctor)
    }
  }

  /**
   * 获取适配器实例（单例）
   * @param providerId 厂商标识
   * @returns 适配器实例，未注册时返回 null
   */
  getAdapter(providerId: ProviderId): IAIAdapter | null {
    // 命中缓存
    const cached = this.instances.get(providerId)
    if (cached) return cached

    // 实例化
    const ctor = this.constructors.get(providerId)
    if (!ctor) {
      this.logger.warn(`未找到适配器: ${providerId}`)
      return null
    }

    const instance = new ctor()
    this.instances.set(providerId, instance)
    return instance
  }

  /**
   * 判断适配器是否已注册
   */
  hasAdapter(providerId: ProviderId): boolean {
    return this.constructors.has(providerId)
  }

  /**
   * 获取所有已注册厂商配置列表
   */
  listProviderConfigs(): ProviderConfig[] {
    const configs: ProviderConfig[] = []
    for (const [id] of this.constructors) {
      const adapter = this.getAdapter(id)
      if (adapter) {
        configs.push(adapter.getProviderConfig())
      }
    }
    return configs
  }

  /**
   * 获取所有已注册厂商 ID
   */
  listProviderIds(): ProviderId[] {
    return Array.from(this.constructors.keys())
  }

  /**
   * 清除所有适配器实例缓存（保留构造函数注册）
   * 用于测试场景或配置变更后重建实例
   */
  clearInstances(): void {
    this.instances.clear()
    this.logger.log('已清除所有适配器实例缓存')
  }
}
