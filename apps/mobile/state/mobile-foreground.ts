import { reactive } from 'vue'

/**
 * 回前台时先由 Tabs 页完成“解锁 → 会话验证 → 通知/更新协调”，再通知可见页重新读取。
 * 页面使用 v-show 保留状态，不因前后台切换重建。
 */
export const mobileForegroundState = reactive({
	revision: 0
})

export function requestMobileForegroundRefresh(): void {
	mobileForegroundState.revision += 1
}
