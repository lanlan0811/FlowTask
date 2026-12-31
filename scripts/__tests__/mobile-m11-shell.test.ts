import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOBILE_TAB_ITEMS } from '../../apps/mobile/theme/navigation'
import {
	mobileNavigation,
	navigateToMobileTab,
	subscribeMobileNavigation
} from '../../apps/mobile/state/mobile-navigation'
import {
	handleMobileBack,
	registerMobileBackHandler
} from '../../apps/mobile/state/mobile-overlays'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const tabs = fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')
const sheet = fs.readFileSync(path.join(mobileDir, 'components', 'glass', 'GlassSheet.uvue'), 'utf8')
const dialog = fs.readFileSync(path.join(mobileDir, 'components', 'glass', 'GlassDialog.uvue'), 'utf8')

describe('M11 应用外壳与信息架构', () => {
	it('外壳只保留当前标题与上下文，移除外壳说明/调试 Sheet，不暴露开发验收页', () => {
		expect(tabs).toContain('<AppPageHeader :title="currentTitle" :subtitle="currentSubtitle" />')
		expect(tabs).not.toContain('外壳说明')
		expect(tabs).not.toContain('M3-01')
		expect(tabs).not.toContain('<GlassSheet')
		expect(tabs).not.toContain('helpVisible')
		expect(tabs).not.toContain('glass-playground')
		expect(tabs).not.toContain('pages/index')
		expect(MOBILE_TAB_ITEMS.map((item) => item.id)).toEqual(['home', 'tasks', 'runs', 'activity', 'settings'])
	})

	it('五 Tab 顺序不变、v-show 保留状态；任务与运行各有独立分段', () => {
		expect(tabs.match(/<scroll-view v-show="activeTab === '/g)?.length).toBe(5)
		expect(tabs).toContain(':options="taskSectionOptions"')
		expect(tabs).toContain(':model-value="taskSection"')
		expect(tabs).toContain('<TasksTab v-if="taskSection === \'tasks\'" />')
		expect(tabs).toContain('<IssuesEvidenceTab v-else />')
		expect(tabs).toContain(':options="runSectionOptions"')
		expect(tabs).toContain(':model-value="runSection"')
		expect(tabs).toContain('<RunsTab v-if="runSection === \'runs\'" />')
		expect(tabs).toContain('<GovernanceTab v-else />')
		expect(tabs).toContain('subscribeMobileNavigation(syncNavigation)')
		expect(tabs).toContain('unsubscribeNavigation()')
		expect(tabs).toContain('syncNavigation()')
	})

	it('键盘弹出隐藏 Tab Bar 并减少底部留白，系统返回键按弹层、非首页、退出的顺序处理', () => {
		expect(tabs).toContain('v-show="keyboardHeight === 0"')
		expect(tabs).toContain(':bottom-inset="safeBottom"')
		expect(tabs).toContain('const bottom = keyboardHeight.value > 0 ? 24 : safeBottom.value + 104')
		expect(tabs).toContain('uni.onKeyboardHeightChange')
		expect(tabs).toContain('uni.offKeyboardHeightChange')
		expect(tabs).toContain('if (handleMobileBack()) return true')
		const back = tabs.indexOf('onBackPress(() => {')
		expect(back).toBeGreaterThan(-1)
		expect(tabs.indexOf('handleMobileBack()', back)).toBeLessThan(tabs.indexOf("activeTab.value !== 'home'", back))
		expect(tabs.indexOf("activeTab.value !== 'home'", back)).toBeLessThan(tabs.indexOf('return false', back))
		expect(sheet).toContain('registerMobileBackHandler')
		expect(dialog).toContain('registerMobileBackHandler')
	})

	it('跨 Tab 导航通知订阅者并更新分段，返回首页不引入新路由', () => {
		mobileNavigation.activeTab = 'home'
		mobileNavigation.taskSection = 'tasks'
		mobileNavigation.runSection = 'runs'
		let calls = 0
		const unsubscribe = subscribeMobileNavigation(() => {
			calls += 1
		})
		navigateToMobileTab('tasks', 'issues')
		expect(calls).toBe(1)
		expect(mobileNavigation.activeTab).toBe('tasks')
		expect(mobileNavigation.taskSection).toBe('issues')
		navigateToMobileTab('runs', 'governance')
		expect(calls).toBe(2)
		expect(mobileNavigation.runSection).toBe('governance')
		unsubscribe()
		navigateToMobileTab('home')
		expect(calls).toBe(2)
		expect(mobileNavigation.activeTab).toBe('home')
	})

	it('弹层返回键按后打开者优先消费，关闭后自动注销', () => {
		const order: string[] = []
		const unregisterFirst = registerMobileBackHandler(() => {
			order.push('first')
			return true
		})
		const unregisterSecond = registerMobileBackHandler(() => {
			order.push('second')
			return true
		})
		expect(handleMobileBack()).toBe(true)
		expect(order).toEqual(['second'])
		unregisterSecond()
		expect(handleMobileBack()).toBe(true)
		expect(order).toEqual(['second', 'first'])
		unregisterFirst()
		expect(handleMobileBack()).toBe(false)
	})
})
