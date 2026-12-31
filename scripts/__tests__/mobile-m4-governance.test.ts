import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
describe('M4-04 Delivery Gate 与审计只读', () => {
	it('GovernanceTab 只读展示 Gate/审计，无管理入口', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'governance', 'GovernanceTab.uvue'), 'utf8')
		for (const t of [
			'SectionHeader', 'TaskPickerSheet', ':root-only="true"', '交付门禁', '审计历史', '加载更多审计',
			'AppStateView', 'presentGateStatus', 'presentGateOutcome', 'presentCheckKey', 'presentCheckStatus',
			'presentCheckKind', 'presentBoolean', '技术详情', '必需检查', '可选检查', '根任务'
		]) expect(ui, t).toContain(t)
		for (const banned of ['启动验证', '人工验收', '强制放行', '策略修改', '回滚', '重试']) expect(ui).not.toContain(banned)
		expect(ui).not.toContain('<input')
		expect(ui).not.toContain('输入根任务 ID')
		expect(ui).not.toContain('<GlassCard')
		expect(ui).toContain('本页不提供任何管理入口')
		const tabs = fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')
		expect(tabs).toContain('runSectionOptions')
		expect(tabs).toContain('<GovernanceTab v-else />')
		const s = fs.readFileSync(path.join(mobileDir, 'services', 'governance-service.ts'), 'utf8')
		for (const t of ['getTaskDeliveryGate', 'listDeliveryGateRuns', 'getDeliveryGateRunDetail', 'listAudit', 'getAuditDetail']) expect(s).toContain(t)
	})
})
