export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isUuid(value: unknown): value is string {
	return typeof value === 'string' &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

export function isOpaqueSecret(value: unknown): value is string {
	return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

export function isFingerprint(value: unknown): value is string {
	return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value)
}

export function isPrivateIPv4(value: unknown): value is string {
	if (typeof value !== 'string' || value.length < 7 || value.length > 15) return false
	const parts = value.split('.')
	if (parts.length !== 4) return false
	const octets: number[] = []
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index]
		if (part.length < 1 || part.length > 3) return false
		if (part.length > 1 && part.startsWith('0')) return false
		let parsed = 0
		for (let cursor = 0; cursor < part.length; cursor++) {
			const code = part.charCodeAt(cursor)
			if (code < 48 || code > 57) return false
			parsed = parsed * 10 + (code - 48)
		}
		if (parsed > 255) return false
		octets.push(parsed)
	}
	const first = octets[0]
	const second = octets[1]
	return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
		(first === 192 && second === 168)
}

export function isIsoDate(value: unknown): value is string {
	if (typeof value !== 'string' || value.length < 20 || value.length > 40) return false
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false
	return Number.isFinite(Date.parse(value))
}

export function isSafeText(value: unknown, minLength: number, maxLength: number): value is string {
	if (typeof value !== 'string' || value.length < minLength || value.length > maxLength) return false
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code <= 31 || code === 127) return false
	}
	return true
}

/** 去除设备名中的控制字符并限制长度；与管理端校验保持一致，不改动普通可见字符。 */
export function normalizeDeviceName(value: string): string {
	let cleaned = ''
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code <= 31 || code === 127) continue
		cleaned += value.charAt(index)
	}
	cleaned = cleaned.trim()
	return cleaned.length > 80 ? cleaned.substring(0, 80) : cleaned
}
