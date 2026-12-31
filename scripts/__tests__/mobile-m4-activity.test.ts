import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { activityCategoryLabel, countNewActivity, mergeActivityPages } from '../../apps/mobile/services/activity-service'
import type { MobileActivityItem } from '../../apps/mobile/contracts/mobile-contracts'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const item = (id: string): MobileActivityItem => ({ id, category: 'task', action: 'updated', summary: '任务更新', entityId: 'e1', taskId: 't1', occurredAt: '2026-12-29T12:00:00.000Z', source: 'ui' })
describe('M4-02 动态聚合页面', () => {
	it('分页合并去重；新事件计数提示不回滚', () => {
		expect(mergeActivityPages([item('a')], [item('a'), item('b')]).map((x) => x.id)).toEqual(['a', 'b'])
		expect(countNewActivity([item('b'), item('c')], ['a', 'b'])).toBe(1)
		expect(activityCategoryLabel('delivery_gate')).toBe('Delivery Gate')
		expect(activityCategoryLabel('cognitive_session')).toBe('认知会话')
	})
	it('动态 Tab 覆盖分页/空/错误/离线/权限与只读详情，无写操作入口', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'activity', 'ActivityTab.uvue'), 'utf8')
		for (const token of [
			'loadActivityData', 'nextCursor', '加载更多', 'openDetail(item)', 'AppStateView', 'StateBanner',
			'countNewActivity', 'mergeActivityPages', '有新动态', 'SectionHeader', 'SolidSurface',
			'presentActivityCategory', '技术详情', 'activity-timeline', 'timeline-line', 'timeline-rail'
		]) expect(ui, token).toContain(token)
		expect(ui).not.toContain('查看关联详情')
		expect(ui).not.toContain('<GlassCard')
		for (const banned of ['新建', '编辑', '删除', '提交', '验收']) expect(ui).not.toContain(banned)
		expect(fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')).toContain('<ActivityTab />')
		const s = fs.readFileSync(path.join(mobileDir, 'services', 'activity-service.ts'), 'utf8')
		for (const token of ['getActivity(contextOf(session)', 'limit: 30', 'cursor', 'mergeActivityPages', 'countNewActivity']) expect(s).toContain(token)
	})
})
