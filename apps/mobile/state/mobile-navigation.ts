import type { MobileTabId } from '../theme/navigation'

export type TaskSection = 'tasks' | 'issues'
export type RunSection = 'runs' | 'governance'
export type MobileSectionId = TaskSection | RunSection | ''

/**
 * 轻量跨 Tab 导航状态：不引入新路由，也不替换 uni-app x 页面栈。
 * Tabs 外壳继续用 v-show 保留五个主 Tab 的本地状态。
 */
type NavigationListener = () => void

const listeners: NavigationListener[] = []

export const mobileNavigation = {
	activeTab: 'home' as MobileTabId,
	taskSection: 'tasks' as TaskSection,
	runSection: 'runs' as RunSection
}

export function subscribeMobileNavigation(listener: NavigationListener): () => void {
	listeners.push(listener)
	return () => {
		const index = listeners.indexOf(listener)
		if (index >= 0) listeners.splice(index, 1)
	}
}

function notify(): void {
	for (const listener of listeners.slice()) listener()
}

export function navigateToMobileTab(tab: MobileTabId, section: MobileSectionId = ''): void {
	mobileNavigation.activeTab = tab
	if (section === 'tasks' || section === 'issues') {
		mobileNavigation.taskSection = section
	}
	if (section === 'runs' || section === 'governance') {
		mobileNavigation.runSection = section
	}
	notify()
}

export function setTaskSection(section: TaskSection): void {
	mobileNavigation.taskSection = section
	notify()
}

export function setRunSection(section: RunSection): void {
	mobileNavigation.runSection = section
	notify()
}
