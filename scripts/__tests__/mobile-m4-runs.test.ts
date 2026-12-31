import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeRecentReport } from '../../apps/mobile/services/cognitive-service'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
describe('M4-03 运行页只读', () => {
	it('最近上报措辞明确不代表进程存活；无在线数', () => {
		expect(describeRecentReport('2026-12-29T12:00:00.000Z')).toContain('最近上报')
		expect(describeRecentReport('2026-12-29T12:00:00.000Z')).toContain('不代表进程存活')
		expect(describeRecentReport(null)).toBe('暂无最近上报')
	})
	it('RunsTab 只读认知会话/周期，无伪控制；接入运行 Tab', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'runs', 'RunsTab.uvue'), 'utf8')
		for (const t of [
			'loadCognitiveSessionsData', 'loadCognitiveSessionDetailData', 'loadCognitiveCyclesData',
			'最近上报', '不代表进程存活', '查看只读详情', 'SectionHeader', 'SolidSurface', '技术详情',
			'presentCognitiveStatus', 'presentCognitiveOrigin', 'presentCognitiveController', 'presentBoolean'
		]) expect(ui, t).toContain(t)
		for (const banned of ['接管', '继续执行', '中止', '干预', 'Runner', 'Agent 在线', '在线数']) expect(ui).not.toContain(banned)
		expect(ui).not.toContain('<GlassCard')
		expect(ui).not.toContain('class="runs-title"')
		expect(ui).not.toContain('>运行<')
		const mainArea = ui.slice(0, ui.indexOf('技术详情'))
		expect(mainArea).not.toContain('rootTaskId')
		expect(mainArea).not.toContain('.revision')
		expect(fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')).toContain('<RunsTab v-if="runSection === \'runs\'" />')
		const s = fs.readFileSync(path.join(mobileDir, 'services', 'cognitive-service.ts'), 'utf8')
		for (const t of ['listCognitiveSessions', 'getCognitiveSessionDetail', 'listCognitiveCycles', '最近上报']) expect(s).toContain(t)
	})
})
