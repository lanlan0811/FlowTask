import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const home = fs.readFileSync(path.join(mobileDir, 'components', 'home', 'HomeDashboard.uvue'), 'utf8')
const sectionHeader = fs.readFileSync(path.join(mobileDir, 'components', 'ui', 'SectionHeader.uvue'), 'utf8')
const pageHeader = fs.readFileSync(path.join(mobileDir, 'components', 'ui', 'AppPageHeader.uvue'), 'utf8')

describe('M11-04 首页 Dashboard UI/UX 精修', () => {
	it('顶部为连接摘要卡，刷新是摘要卡右上角 GlassIconButton(refresh.svg)，底部不再有大刷新按钮', () => {
		expect(home).toContain('<GlassSurface variant="accent" class="home-summary">')
		expect(home).toContain('{{ hostName }}')
		expect(home).toContain(':label="connectionLabel"')
		expect(home).toContain(':tone="connectionTone"')
		expect(home).toContain('最后同步 {{ lastSyncText }}')
		expect(home).toContain('<GlassIconButton')
		expect(home).toContain('icon="/static/icons/refresh.svg"')
		expect(home).toContain('label="刷新"')
		expect(home).toContain(':disabled="refreshing"')
		expect(home).toContain('@click="handleRetry"')
		expect(home.match(/<GlassIconButton/g)?.length).toBe(1)
		expect(home).not.toContain('label="刷新首页"')
		expect(home).not.toContain('GlassButton')
		expect(home).toContain("const refreshing = computed(() => state.value === 'loading')")
	})

	it('内容顺序为连接摘要→需要关注→任务统计→问题概览→最近动态，需要关注显示真实条数与空态', () => {
		const summary = home.indexOf('class="home-summary"')
		const attention = home.indexOf('title="需要关注"')
		const stats = home.indexOf('title="任务统计"')
		const issues = home.indexOf('title="问题概览"')
		const activity = home.indexOf('title="最近动态"')
		expect(summary).toBeGreaterThan(-1)
		expect(attention).toBeGreaterThan(summary)
		expect(stats).toBeGreaterThan(attention)
		expect(issues).toBeGreaterThan(stats)
		expect(activity).toBeGreaterThan(issues)

		expect(home).toContain(':meta="attentionMeta"')
		expect(home).toContain('const attentionMeta = computed')
		expect(home).toContain('dashboard.value.attentionCount')
		expect(home).toContain('attentionItems')
		expect(home).toContain('{{ item.title }}')
		expect(home).toContain('attentionReasonLabel(item.reason)')
		expect(home).toContain('formatLocalTime(item.updatedAt)')
		expect(home).toContain('暂无需要关注的事项。')
		expect(home).toContain('需要关注列表暂未加载，可重试失败模块。')
		expect(home).toContain('需要关注列表暂未返回，请刷新重试。')
	})

	it('查看全部通过 navigateToMobileTab 跨 Tab 跳转任务/问题/动态，不新增路由', () => {
		expect(home).toContain("import { navigateToMobileTab } from '../../state/mobile-navigation'")
		expect(home).toContain("navigateToMobileTab('tasks')")
		expect(home).toContain("navigateToMobileTab('tasks', 'issues')")
		expect(home).toContain("navigateToMobileTab('activity')")
		expect(home).toContain('@action="openTasks"')
		expect(home).toContain('@action="openIssues"')
		expect(home).toContain('@action="openActivity"')
		expect(home.match(/action-label="查看全部"/g)?.length ?? 0).toBeGreaterThanOrEqual(3)
		expect(home).not.toContain('uni.navigateTo(')
		expect(home).not.toContain('pages/activity/index')
	})

	it('列表与统计使用 SolidSurface 实色表面，仅连接摘要使用 GlassSurface accent，不使用 GlassCard', () => {
		for (const required of ['SectionHeader', 'SolidSurface', 'GlassBadge', 'GlassIconButton', 'StateBanner', 'AppStateView']) {
			expect(home, required).toContain(required)
		}
		expect(home).not.toContain('GlassCard')
		expect(home.match(/<GlassSurface/g)?.length).toBe(1)
		expect(home).toContain('variant="accent"')
		expect(home.match(/<SolidSurface/g)?.length ?? 0).toBeGreaterThanOrEqual(5)
		expect(home).toContain('class="home-stats-surface"')
		expect(home).toContain('class="home-empty"')
	})

	it('只展示 dashboard 的真实字段，无项目数/Agent 在线数/进程存活等虚构指标，最近动态最多 5 条', () => {
		for (const field of [
			'taskCounts', 't.total', 't.pending', 't.inProgress', 't.completed', 't.cancelled', 't.blockedByDependencies',
			'issueCounts', 'i.open', 'i.inProgress', 'i.severeOpen',
			'attentionCount', 'recentActivity', 'lastSuccessfulSyncAt'
		]) {
			expect(home, field).toContain(field)
		}
		for (const fake of ['项目', 'Agent', '在线数', '进程存活', '健康度', '在线设备', '运行进程']) {
			expect(home, fake).not.toContain(fake)
		}
		expect(home).toContain('dashboard.value.recentActivity.slice(0, 5)')
		expect(home).toContain('formatLocalDateTime(dashboard.generatedAt)')
	})

	it('首页无写入口，离线/过期/部分失败/空态走统一状态与可执行动作，刷新在加载时禁用', () => {
		for (const required of [
			"state === 'empty'", "state === 'stale'", "state === 'partial_failure'",
			'AppStateView', 'StateBanner', 'handleStateAction', 'handleRetry'
		]) {
			expect(home, required).toContain(required)
		}
		expect(home).toContain('kind="empty"')
		expect(home).toContain('OfflineCacheNotice')
		expect(home).toContain(':visible="state === \'stale\'"')
		expect(home).toContain('kind="partial_failure"')
		expect(home).toContain('action-label="刷新"')
		expect(home).toContain('action-label="重试失败模块"')
		expect(home).toContain(':disabled="refreshing"')
		expect(home).toContain('function handleStateAction(): void')
		for (const writeLabel of [
			'新建任务', '编辑任务', '更新进度', '提交进度', '创建问题', '添加证据',
			'删除', '关闭问题', '验证问题', '保存修改'
		]) {
			expect(home, writeLabel).not.toContain(writeLabel)
		}
		for (const writeApi of [
			'createTaskData', 'updateTaskData', 'reportTaskProgressData', 'createIssueData', 'addEvidenceData', 'handleWrite'
		]) {
			expect(home, writeApi).not.toContain(writeApi)
		}
	})

	it('沿用 28/18/15 标题层级与 12/24 间距，不重复页面标题或旧眉题', () => {
		expect(pageHeader).toContain('font-size: 28px')
		expect(sectionHeader).toContain('font-size: 18px')
		expect(sectionHeader).toContain('margin-top: 24px')
		expect(home).toContain('.home-item--spaced { margin-top: 12px; }')
		expect(home).toContain('font-size: 15px;')
		expect(home).not.toContain('home-eyebrow')
		expect(home).not.toContain('home-section-title')
		expect(home).not.toContain('>首页<')
	})

	it('不使用 emoji 或外部图标，仅引用项目内 SVG', () => {
		expect(home).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
		expect(home).not.toMatch(/https?:\/\//)
		expect(home).not.toContain('<image')
		expect(home).toContain('/static/icons/refresh.svg')
	})
})
