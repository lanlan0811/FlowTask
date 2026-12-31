import type { BadgeTone } from '../theme/tokens'

export interface MobilePresentation {
	label: string
	tone: BadgeTone
}

export interface ProgressValidation {
	valid: boolean
	value: number | null
	message: string
}

function present(map: Record<string, MobilePresentation>, raw: string, fallbackLabel: string): MobilePresentation {
	const found = map[raw]
	if (found !== undefined) return found
	return { label: fallbackLabel, tone: 'neutral' }
}

export function presentTaskStatus(status: string): MobilePresentation {
	return present({
		pending: { label: '待办', tone: 'warning' },
		in_progress: { label: '进行中', tone: 'info' },
		completed: { label: '已完成', tone: 'success' },
		cancelled: { label: '已取消', tone: 'neutral' }
	}, status, '未知状态')
}

export function presentTaskPriority(priority: string): MobilePresentation {
	return present({
		urgent: { label: '紧急', tone: 'danger' },
		high: { label: '高优先级', tone: 'warning' },
		medium: { label: '普通优先级', tone: 'info' },
		low: { label: '低优先级', tone: 'neutral' }
	}, priority, '未设置优先级')
}

export function presentIssueStatus(status: string): MobilePresentation {
	return present({
		open: { label: '待处理', tone: 'warning' },
		in_progress: { label: '处理中', tone: 'info' },
		resolved: { label: '已解决', tone: 'success' }
	}, status, '未知状态')
}

export function presentIssueSeverity(severity: string): MobilePresentation {
	return present({
		fatal: { label: '致命', tone: 'danger' },
		serious: { label: '严重', tone: 'danger' },
		normal: { label: '普通', tone: 'warning' },
		suggestion: { label: '建议', tone: 'info' }
	}, severity, '未分级')
}

export function presentEvidenceKind(kind: string): MobilePresentation {
	return present({
		note: { label: '文本证据', tone: 'info' },
		link: { label: '链接证据', tone: 'info' },
		file: { label: '文件证据', tone: 'neutral' }
	}, kind, '其他证据')
}

export function presentActivityCategory(category: string): MobilePresentation & { icon: string } {
	const map: Record<string, MobilePresentation & { icon: string }> = {
		task: { label: '任务', tone: 'info', icon: '/static/icons/tab-tasks.svg' },
		issue: { label: '问题', tone: 'warning', icon: '/static/icons/alert.svg' },
		evidence: { label: '证据', tone: 'success', icon: '/static/icons/check.svg' },
		cognitive_session: { label: '认知会话', tone: 'info', icon: '/static/icons/tab-runs.svg' },
		delivery_gate: { label: '交付门禁', tone: 'neutral', icon: '/static/icons/shield.svg' }
	}
	const found = map[category]
	if (found !== undefined) return found
	return { label: '其他动态', tone: 'neutral', icon: '/static/icons/info.svg' }
}

export function presentCognitiveStatus(status: string): MobilePresentation {
	return present({
		created: { label: '已创建', tone: 'neutral' },
		running: { label: '运行中', tone: 'info' },
		waiting: { label: '等待中', tone: 'warning' },
		paused: { label: '已暂停', tone: 'warning' },
		escalated: { label: '待人工处理', tone: 'danger' },
		halted: { label: '已停止', tone: 'neutral' },
		completed: { label: '已完成', tone: 'success' },
		failed: { label: '失败', tone: 'danger' },
		superseded: { label: '已替代', tone: 'neutral' }
	}, status, '未知状态')
}

export function presentCognitiveOrigin(origin: string): string {
	if (origin === 'manual') return '手动触发'
	if (origin === 'mcp-auto') return 'MCP 自动触发'
	return '其他来源'
}

export function presentCognitiveController(controller: string): string {
	if (controller === 'auto') return '自动控制'
	if (controller === 'user') return '用户接管'
	return '未知控制方'
}

export function presentGateStatus(status: string): MobilePresentation {
	return present({
		pending: { label: '待处理', tone: 'warning' },
		requested: { label: '已请求', tone: 'info' },
		validating: { label: '验证中', tone: 'info' },
		passed: { label: '已通过', tone: 'success' },
		failed: { label: '未通过', tone: 'danger' },
		repair_required: { label: '需要修复', tone: 'danger' },
		blocked: { label: '已阻塞', tone: 'danger' },
		stale: { label: '已过期', tone: 'warning' }
	}, status, '未知状态')
}

export function presentGateOutcome(outcome: string | null): MobilePresentation {
	if (outcome === null) return { label: '尚无结论', tone: 'neutral' }
	return present({
		passed: { label: '通过', tone: 'success' },
		failed: { label: '失败', tone: 'danger' },
		blocked: { label: '阻塞', tone: 'warning' }
	}, outcome, '未知结论')
}

export function presentCheckStatus(status: string): MobilePresentation {
	return present({
		pending: { label: '待执行', tone: 'neutral' },
		running: { label: '执行中', tone: 'info' },
		passed: { label: '已通过', tone: 'success' },
		failed: { label: '未通过', tone: 'danger' },
		blocked: { label: '已阻塞', tone: 'warning' },
		skipped: { label: '已跳过', tone: 'neutral' }
	}, status, '未知状态')
}

export function presentCheckKind(kind: string): string {
	if (kind === 'core') return '核心检查'
	if (kind === 'ai_review') return 'AI 审查'
	if (kind === 'runner') return '命令执行'
	if (kind === 'regression') return '回归验证'
	if (kind === 'manual') return '人工复核'
	return '其他检查'
}

export function presentCheckKey(key: string): string {
	const map: Record<string, string> = {
		task_tree: '任务树完整',
		acceptance_coverage: '验收覆盖',
		issue_closure: '问题闭环',
		evidence_coverage: '证据覆盖',
		requirement_coverage: '需求覆盖',
		code_review: '代码审查',
		regression_test: '回归测试',
		lint: '代码规范',
		typecheck: '类型检查',
		unit_test: '单元测试',
		integration_test: '集成测试',
		e2e_test: '端到端测试',
		build: '构建',
		package: '打包',
		dependency_audit: '依赖审计',
		manual_review: '人工复核'
	}
	return map[key] ?? '其他检查'
}

export function presentAuditAction(action: string): string {
	const map: Record<string, string> = {
		create: '创建',
		update: '更新',
		delete: '删除',
		complete: '完成',
		accept: '验收',
		verify: '验证',
		progress: '更新进度',
		submit: '提交',
		revoke: '撤销',
		pair: '配对'
	}
	return map[action] ?? '记录操作'
}

export function presentAcceptanceMode(mode: string): string {
	if (mode === 'ai_self') return 'AI 自验'
	if (mode === 'user_spot') return '用户抽检'
	if (mode === 'user_manual') return '用户人工验收'
	return '其他方式'
}

export function presentSource(source: string): string {
	const map: Record<string, string> = {
		ui: '界面',
		rest: 'REST 接口',
		mcp: 'MCP',
		fcvm: 'FCVM',
		mobile: '移动端'
	}
	return map[source] ?? '其他来源'
}

export function presentVerificationResult(result: string): MobilePresentation {
	return present({
		pending: { label: '待确认', tone: 'warning' },
		passed: { label: '通过', tone: 'success' },
		failed: { label: '未通过', tone: 'danger' }
	}, result, '未知结果')
}

export function presentBoolean(value: boolean, trueText = '是', falseText = '否'): string {
	return value ? trueText : falseText
}

export function validateProgressInput(raw: string): ProgressValidation {
	const text = raw.trim()
	if (text.length === 0) return { valid: false, value: null, message: '请输入 0–100 的整数进度。' }
	const value = Number(text)
	if (!Number.isInteger(value) || value < 0 || value > 100) {
		return { valid: false, value: null, message: '请输入 0–100 的整数进度。' }
	}
	return { valid: true, value, message: '' }
}

export function progressPreview(current: number | null, next: number | null): string {
	const from = current === null ? '未记录' : current.toString() + '%'
	const to = next === null ? '待填写' : next.toString() + '%'
	return from + ' → ' + to
}
