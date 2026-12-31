import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
	presentActivityCategory,
	presentAuditAction,
	presentBoolean,
	presentCheckKey,
	presentCheckKind,
	presentCheckStatus,
	presentCognitiveController,
	presentCognitiveOrigin,
	presentCognitiveStatus,
	presentGateOutcome,
	presentGateStatus,
	presentSource
} from '../../apps/mobile/services/mobile-presenters'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const runs = readMobile('components/runs/RunsTab.uvue')
const governance = readMobile('components/governance/GovernanceTab.uvue')
const activity = readMobile('components/activity/ActivityTab.uvue')

describe('M11-06 运行、治理与动态 UI/UX 精修', () => {
	it('会话/Gate/检查/审计/动态状态与布尔值统一中文映射', () => {
		expect(presentCognitiveStatus('running')).toEqual({ label: '运行中', tone: 'info' })
		expect(presentCognitiveStatus('escalated').label).toBe('待人工处理')
		expect(presentCognitiveOrigin('manual')).toBe('手动触发')
		expect(presentCognitiveController('auto')).toBe('自动控制')
		expect(presentGateStatus('repair_required').label).toBe('需要修复')
		expect(presentGateOutcome(null).label).toBe('尚无结论')
		expect(presentGateOutcome('blocked')).toEqual({ label: '阻塞', tone: 'warning' })
		expect(presentCheckStatus('running').label).toBe('执行中')
		expect(presentCheckKind('manual')).toBe('人工复核')
		expect(presentCheckKey('acceptance_coverage')).toBe('验收覆盖')
		expect(presentAuditAction('progress')).toBe('更新进度')
		expect(presentSource('mobile')).toBe('移动端')
		expect(presentBoolean(true, '已强制', '未强制')).toBe('已强制')
		expect(presentBoolean(false, '已强制', '未强制')).toBe('未强制')
		expect(presentActivityCategory('issue')).toEqual({ label: '问题', tone: 'warning', icon: '/static/icons/alert.svg' })
	})

	it('RunsTab 去掉重复大标题，使用 SolidSurface 与中文状态，原始 ID/修订号折叠进技术详情', () => {
		expect(runs).toContain('<SectionHeader')
		expect(runs).toContain('<SolidSurface')
		expect(runs).not.toContain('<GlassCard')
		expect(runs).not.toContain('class="runs-title"')
		expect(runs).not.toContain('>运行<')
		expect(runs).toContain('presentCognitiveStatus')
		expect(runs).toContain('presentCognitiveOrigin')
		expect(runs).toContain('presentCognitiveController')
		expect(runs).toContain('presentBoolean')
		expect(runs).toContain('技术详情')
		expect(runs).toContain('v-if="listTechOpenId === item.id"')
		expect(runs).toContain("detailTechOpen ? '收起' : '展开'")
		expect(runs).toContain('根任务')
		expect(runs).toContain('查看只读详情')
		expect(runs).toContain('真实执行周期记录')
		expect(runs).toContain('最近上报，不代表进程存活')
		const mainArea = runs.slice(0, runs.indexOf('技术详情'))
		expect(mainArea).not.toContain('rootTaskId')
		expect(mainArea).not.toContain('.revision')
		expect(runs).toContain('根任务 ID：{{ item.rootTaskId }}')
		expect(runs).toContain('修订：{{ item.revision }}')
	})

	it('RunsTab 无接管/继续/中止/干预/Runner/在线数等控制入口', () => {
		for (const banned of ['接管', '继续执行', '中止', '干预', 'Runner', 'Agent 在线', '在线数', '在线人数']) {
			expect(runs, banned).not.toContain(banned)
		}
		expect(runs).not.toContain('<input')
	})

	it('GovernanceTab 用 TaskPickerSheet(rootOnly) 选择根任务，不手填 UUID', () => {
		expect(governance).toContain('<TaskPickerSheet')
		expect(governance).toContain(':root-only="true"')
		expect(governance).toContain(':selected-id="selectedRootId"')
		expect(governance).toContain('@select="handleRootTaskSelected"')
		expect(governance).toContain('function handleRootTaskSelected')
		expect(governance).not.toContain('<input')
		expect(governance).not.toContain('taskIdInput')
		expect(governance).not.toContain('输入根任务 ID')
	})

	it('GovernanceTab 中文展示 Gate/审计，布尔值使用中文，blockingCodes/原始 ID/哈希折叠进技术详情', () => {
		for (const token of [
			'presentGateStatus', 'presentGateOutcome', 'presentCheckKey', 'presentCheckStatus',
			'presentCheckKind', 'presentAuditAction', 'presentSource', 'presentBoolean',
			'技术详情', 'SectionHeader', '<SolidSurface', '交付门禁', '审计历史'
		]) expect(governance, token).toContain(token)
		expect(governance).not.toContain('<GlassCard')
		expect(governance).toContain('v-if="gateTechOpen"')
		expect(governance).toContain('v-if="runTechOpenId === run.id"')
		expect(governance).toContain('v-if="checkTechOpenId === check.id"')
		expect(governance).toContain('v-if="auditTechOpenId === item.id"')
		const mainArea = governance.slice(0, governance.indexOf('技术详情'))
		expect(mainArea).not.toContain('overview.rootTaskId')
		expect(mainArea).not.toContain('overview.blockingCodes')
		expect(mainArea).not.toContain('snapshotHash')
		expect(governance).toContain('阻塞代码：')
		expect(governance).toContain('根任务 ID：')
		expect(governance).toContain('快照哈希：')
		expect(governance).toContain('运行 ID：')
		expect(governance).toContain('审计 ID：')
	})

	it('Gate 运行详情按 required 分组必需/可选检查，check key/status/kind 中文展示', () => {
		expect(governance).toContain('check.required')
		expect(governance).toContain("title: '必需检查'")
		expect(governance).toContain("title: '可选检查'")
		expect(governance).toContain('必需检查 {{ requiredCheckCount() }} 项 · 可选检查 {{ optionalCheckCount() }} 项')
		expect(governance).toContain('checkKeyLabel(check.checkKey)')
		expect(governance).toContain('checkStatusLabel(check.status)')
		expect(governance).toContain('checkKindLabel(check.kind)')
		expect(governance).toContain('check key：{{ check.checkKey }} · status：{{ check.status }} · kind：{{ check.kind }}')
	})

	it('GovernanceTab 保留只读说明，不提供管理入口', () => {
		expect(governance).toContain('本页不提供任何管理入口')
		for (const banned of ['启动验证', '人工验收', '强制放行', '策略修改', '回滚', '重试']) {
			expect(governance, banned).not.toContain(banned)
		}
	})

	it('ActivityTab 使用时间线图标/节点，整行点击查看详情，不再放查看关联详情大按钮', () => {
		expect(activity).toContain('activity-timeline')
		expect(activity).toContain('timeline-rail')
		expect(activity).toContain('timeline-line')
		expect(activity).toContain(':src="categoryIcon(item.category)"')
		expect(activity).toContain('{{ categoryLabel(item.category) }}')
		expect(activity).toContain('@click="openDetail(item)"')
		expect(activity).toContain('presentActivityCategory')
		expect(activity).toContain('v-if="techOpenId === item.id"')
		expect(activity).not.toContain('查看关联详情')
		expect(activity).not.toContain('<GlassCard')
		const mainArea = activity.slice(0, activity.indexOf('技术详情'))
		expect(mainArea).not.toContain('item.action')
		expect(mainArea).not.toContain('item.entityId')
		expect(mainArea).not.toContain('item.source')
		expect(activity).toContain('动作：{{ item.action }}')
		expect(activity).toContain('关联实体：{{ item.entityId }}')
		expect(activity).toContain('来源：{{ item.source }}')
	})

	it('ActivityTab 保留新动态提示/分页/只读边界，无写操作入口', () => {
		for (const token of [
			'有新动态', 'loadActivityData', 'nextCursor', '加载更多', 'countNewActivity',
			'mergeActivityPages', 'AppStateView', 'StateBanner', '无写操作入口'
		]) expect(activity, token).toContain(token)
		expect(activity).not.toContain('<input')
		for (const banned of ['新建', '编辑', '删除', '提交', '验收']) {
			expect(activity, banned).not.toContain(banned)
		}
	})

	it('三个页面只使用项目内 SVG，不使用 emoji', () => {
		for (const source of [runs, governance, activity]) {
			expect(source).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
			expect(source).not.toMatch(/https?:\/\//)
			expect(source).toContain('/static/icons/')
		}
	})
})
