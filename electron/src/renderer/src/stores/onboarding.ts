import { defineStore } from 'pinia'

/**
 * 引导状态存储键
 * - completed：是否已完成引导
 * - version：当前引导版本号，升级引导内容时递增，可触发已完成的用户再次查看
 * - step：上次查看的步骤索引（中断后可恢复）
 * - skippedAt：上次跳过引导的时间（ISO 字符串，用于分析用户行为）
 */
const STORAGE_KEY_COMPLETED = 'onboarding-completed'
const STORAGE_KEY_VERSION = 'onboarding-version'
const STORAGE_KEY_STEP = 'onboarding-step'
const STORAGE_KEY_SKIPPED_AT = 'onboarding-skippedAt'

/** 当前引导版本，升级引导内容时递增 */
const CURRENT_ONBOARDING_VERSION = 1

function loadNumber(key: string): number {
  const raw = localStorage.getItem(key)
  if (raw === null) return 0
  const n = Number(raw)
  return Number.isNaN(n) ? 0 : n
}

function loadString(key: string): string | null {
  return localStorage.getItem(key)
}

export const useOnboardingStore = defineStore('onboarding', {
  state: () => ({
    /** 引导对话框是否可见 */
    visible: false,
    /** 是否已完成引导（与当前版本匹配才视为已完成） */
    completed: (() => {
      const done = localStorage.getItem(STORAGE_KEY_COMPLETED) === 'true'
      const version = loadNumber(STORAGE_KEY_VERSION)
      return done && version >= CURRENT_ONBOARDING_VERSION
    })(),
    /** 当前引导版本 */
    version: CURRENT_ONBOARDING_VERSION,
    /** 当前查看的步骤索引（持久化，支持中断后恢复） */
    currentStep: loadNumber(STORAGE_KEY_STEP),
    /** 上次跳过引导的时间 */
    skippedAt: loadString(STORAGE_KEY_SKIPPED_AT)
  }),

  getters: {
    /** 是否需要显示引导（未完成） */
    needOnboarding: (state): boolean => !state.completed
  },

  actions: {
    /**
     * 应用启动时调用：首次启动或引导版本升级时自动显示引导
     */
    checkAndShow(): void {
      if (this.needOnboarding) {
        this.visible = true
      }
    },

    /**
     * 强制显示引导（手动触发），从上次离开的步骤继续
     */
    show(): void {
      this.visible = true
    },

    /**
     * 持久化当前步骤索引（用户每切换一步都保存）
     */
    setCurrentStep(step: number): void {
      this.currentStep = step
      try {
        localStorage.setItem(STORAGE_KEY_STEP, String(step))
      } catch {
        // ignore
      }
    },

    /**
     * 完成引导：标记已完成并持久化，清除步骤记录
     */
    complete(): void {
      this.completed = true
      this.visible = false
      this.currentStep = 0
      localStorage.setItem(STORAGE_KEY_COMPLETED, 'true')
      localStorage.setItem(STORAGE_KEY_VERSION, String(this.version))
      localStorage.removeItem(STORAGE_KEY_STEP)
    },

    /**
     * 跳过引导：与完成同等标记（不再自动弹出），但记录跳过时间，清除步骤记录
     */
    skip(): void {
      this.completed = true
      this.visible = false
      this.currentStep = 0
      this.skippedAt = new Date().toISOString()
      localStorage.setItem(STORAGE_KEY_COMPLETED, 'true')
      localStorage.setItem(STORAGE_KEY_VERSION, String(this.version))
      localStorage.setItem(STORAGE_KEY_SKIPPED_AT, this.skippedAt)
      localStorage.removeItem(STORAGE_KEY_STEP)
    },

    /**
     * 重置引导状态：用于「重新查看引导」入口
     * 清除完成标记和跳过记录，重置步骤，并立即显示引导
     */
    reset(): void {
      this.completed = false
      this.visible = true
      this.currentStep = 0
      this.skippedAt = null
      localStorage.removeItem(STORAGE_KEY_COMPLETED)
      localStorage.removeItem(STORAGE_KEY_VERSION)
      localStorage.removeItem(STORAGE_KEY_STEP)
      localStorage.removeItem(STORAGE_KEY_SKIPPED_AT)
    }
  }
})
