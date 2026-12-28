export const MOBILE_CAPABILITY_CATALOG = [
	{
		id: 'device:read',
		label: '读取当前设备',
		category: 'inherent',
		categoryLabel: '设备固有',
		description: '读取当前设备信息、连接状态和已授予权限。'
	},
	{
		id: 'device:revoke-self',
		label: '撤销当前设备',
		category: 'inherent',
		categoryLabel: '设备固有',
		description: '撤销这台设备在桌面端的访问并清除本机凭证。'
	},
	{
		id: 'dashboard:read',
		label: '读取首页概览',
		category: 'read',
		categoryLabel: '普通只读',
		description: '读取真实任务统计、待处理事项和最近动态摘要。'
	},
	{
		id: 'activity:read',
		label: '读取动态历史',
		category: 'read',
		categoryLabel: '普通只读',
		description: '读取任务、问题、认知会话和 Gate 的真实活动历史。'
	},
	{
		id: 'tasks:read',
		label: '读取任务',
		category: 'read',
		categoryLabel: '普通只读',
		description: '读取根任务、任务树与任务详情。'
	},
	{
		id: 'tasks:create',
		label: '创建任务',
		category: 'write',
		categoryLabel: '写入',
		description: '在授权范围内创建根任务或子任务。'
	},
	{
		id: 'tasks:update',
		label: '更新任务',
		category: 'write',
		categoryLabel: '写入',
		description: '编辑受支持的任务字段与状态。'
	},
	{
		id: 'tasks:progress',
		label: '上报任务进度',
		category: 'write',
		categoryLabel: '写入',
		description: '为进行中的任务上报进度和进展说明。'
	},
	{
		id: 'issues:read',
		label: '读取问题',
		category: 'read',
		categoryLabel: '普通只读',
		description: '读取问题列表与问题详情。'
	},
	{
		id: 'issues:create',
		label: '创建问题',
		category: 'write',
		categoryLabel: '写入',
		description: '创建关联到任务的问题记录。'
	},
	{
		id: 'evidence:read',
		label: '读取证据与 Git',
		category: 'sensitive_read',
		categoryLabel: '敏感只读',
		description: '读取文本/链接证据、文件元数据与 Git 提交元数据。'
	},
	{
		id: 'evidence:create',
		label: '新增证据',
		category: 'write',
		categoryLabel: '写入',
		description: '为任务新增文本或链接证据，不上传文件。'
	},
	{
		id: 'runs:read',
		label: '读取运行记录',
		category: 'sensitive_read',
		categoryLabel: '敏感只读',
		description: '只读查看认知会话、FCVM 与真实执行记录。'
	},
	{
		id: 'gates:read',
		label: '读取交付门禁',
		category: 'sensitive_read',
		categoryLabel: '敏感只读',
		description: '只读查看 Delivery Gate 状态与运行详情。'
	},
	{
		id: 'audit:read',
		label: '读取审计摘要',
		category: 'sensitive_read',
		categoryLabel: '敏感只读',
		description: '只读查看脱敏后的审计摘要历史。'
	}
] as const

export type MobileCapability = (typeof MOBILE_CAPABILITY_CATALOG)[number]['id']
export type MobileCapabilityInfo = (typeof MOBILE_CAPABILITY_CATALOG)[number]

export function isMobileCapability(value: unknown): value is MobileCapability {
	if (typeof value !== 'string') return false
	for (let index = 0; index < MOBILE_CAPABILITY_CATALOG.length; index++) {
		if (MOBILE_CAPABILITY_CATALOG[index].id === value) return true
	}
	return false
}

export function getMobileCapabilityInfo(value: string): MobileCapabilityInfo | null {
	for (let index = 0; index < MOBILE_CAPABILITY_CATALOG.length; index++) {
		const info = MOBILE_CAPABILITY_CATALOG[index]
		if (info.id === value) return info
	}
	return null
}

export function parseCapabilityList(value: unknown, requireInherent: boolean): MobileCapability[] | null {
	if (!Array.isArray(value) || value.length > MOBILE_CAPABILITY_CATALOG.length) return null
	const parsed: MobileCapability[] = []
	for (let index = 0; index < value.length; index++) {
		const item = value[index]
		if (!isMobileCapability(item)) return null
		if (parsed.indexOf(item) >= 0) return null
		parsed.push(item)
	}
	if (requireInherent &&
		(parsed.indexOf('device:read') < 0 || parsed.indexOf('device:revoke-self') < 0)) {
		return null
	}
	return parsed
}
