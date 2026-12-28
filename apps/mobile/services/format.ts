function pad2(value: number): string {
	return value < 10 ? '0' + value.toString() : value.toString()
}

export function formatLocalDateTime(value: string): string {
	if (value.length === 0) return '尚未同步'
	const milliseconds = Date.parse(value)
	if (!Number.isFinite(milliseconds)) return '时间未知'
	const date = new Date(milliseconds)
	return date.getFullYear().toString() + '-' + pad2(date.getMonth() + 1) + '-' +
		pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' +
		pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
}

export function formatLocalTime(value: string): string {
	const milliseconds = Date.parse(value)
	if (!Number.isFinite(milliseconds)) return '时间未知'
	const date = new Date(milliseconds)
	return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
}

export function formatExpiryRemaining(value: string, nowMs: number): string {
	const milliseconds = Date.parse(value)
	if (!Number.isFinite(milliseconds)) return '有效期未知'
	const remaining = milliseconds - nowMs
	if (remaining <= 0) return '已过期'
	const days = Math.ceil(remaining / 86400000)
	return '剩余 ' + days.toString() + ' 天'
}
