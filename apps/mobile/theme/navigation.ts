export type MobileTabId = 'home' | 'tasks' | 'runs' | 'activity' | 'settings'

export interface MobileTabItem {
	id: MobileTabId
	label: string
	icon: string
}

/** 五个主 Tab 的冻结顺序与标签（设计规范 §6.1）。 */
export const MOBILE_TAB_ITEMS: MobileTabItem[] = [
	{ id: 'home', label: '首页', icon: '/static/icons/tab-home.svg' },
	{ id: 'tasks', label: '任务', icon: '/static/icons/tab-tasks.svg' },
	{ id: 'runs', label: '运行', icon: '/static/icons/tab-runs.svg' },
	{ id: 'activity', label: '动态', icon: '/static/icons/tab-activity.svg' },
	{ id: 'settings', label: '设置', icon: '/static/icons/tab-settings.svg' }
]

export function isMobileTabId(value: string): value is MobileTabId {
	return MOBILE_TAB_ITEMS.some((item) => item.id === value)
}
