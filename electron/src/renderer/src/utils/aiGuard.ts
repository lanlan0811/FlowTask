import { ElMessage } from 'element-plus'
import type { Router } from 'vue-router'
import { useAIStore } from '@/stores/ai'

/**
 * 检查 AI 模型是否已配置（API Key 非空）。
 * 未配置时弹出消息提示并跳转到「设置 → AI 设置」选项卡。
 *
 * 用法：
 * ```ts
 * if (!ensureAIConfig(router)) return
 * ```
 *
 * @param router Vue Router 实例
 * @param tip 自定义提示文案，默认为「请先在设置页面配置 AI 模型后再使用此功能」
 * @returns 是否已配置（true 表示已配置，可继续后续 AI 调用）
 */
export function ensureAIConfig(router: Router, tip?: string): boolean {
  const aiStore = useAIStore()
  if (!aiStore.hasApiKey) {
    ElMessage.warning(tip || '请先在设置页面配置 AI 模型后再使用此功能')
    router.push('/settings?tab=ai')
    return false
  }
  return true
}
