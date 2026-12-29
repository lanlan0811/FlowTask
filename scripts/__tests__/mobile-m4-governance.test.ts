import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
describe('M4-04 Delivery Gate 与审计只读', () => {
	it('GovernanceTab 只读展示 Gate/审计，无管理入口', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'governance', 'GovernanceTab.uvue'), 'utf8')
		for (const t of ['Delivery Gate 与审计（只读）', '查看 Gate', '查看 Gate 运行详情', '审计历史', '查看审计详情', '加载更多审计', 'AppStateView']) expect(ui, t).toContain(t)
		for (const banned of ['启动验证', '人工验收', '强制放行', '策略修改', '回滚', '重试']) expect(ui).not.toContain(banned)
		expect(fs.readFileSync(path.join(mobileDir, 'components', 'settings', 'SettingsTab.uvue'), 'utf8')).toContain('<GovernanceTab />')
		const s = fs.readFileSync(path.join(mobileDir, 'services', 'governance-service.ts'), 'utf8')
		for (const t of ['getTaskDeliveryGate', 'listDeliveryGateRuns', 'getDeliveryGateRunDetail', 'listAudit', 'getAuditDetail']) expect(s).toContain(t)
	})
})
