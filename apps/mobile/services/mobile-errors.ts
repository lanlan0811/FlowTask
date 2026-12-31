export type MobileFailureAction = 'rescan' | 'retry_verify' | 'edit_device' | 'none'

export interface MobileFailure {
	code: string
	title: string
	message: string
	requestId: string
	retryAfterSeconds: number
	recommendedAction: MobileFailureAction
}

export interface FailureOptions {
	requestId?: string
	retryAfterSeconds?: number
	recommendedAction?: MobileFailureAction
}

function retrySeconds(value: number | undefined): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) return 60
	const rounded = Math.ceil(value)
	return rounded > 86400 ? 86400 : rounded
}

/**
 * 只按稳定错误码生成用户可读文案，绝不回显服务端异常原文、请求体、Token、证书或密钥。
 */
export function describeFailure(code: string, options: FailureOptions = {}): MobileFailure {
	const seconds = retrySeconds(options.retryAfterSeconds)
	const requestId = options.requestId !== undefined ? options.requestId : ''
	const base = {
		requestId,
		retryAfterSeconds: seconds,
		recommendedAction: options.recommendedAction ?? ('rescan' as MobileFailureAction)
	}
	switch (code) {
		case 'INVALID_QR':
			return {
				...base,
				code,
				title: '二维码无效',
				message: '这不是有效的 FlowTask 配对二维码。请扫描桌面端“设置 → 移动端访问”中本地生成的二维码。'
			}
		case 'VERSION_UNSUPPORTED':
			return {
				...base,
				code,
				title: '版本不兼容',
				message: '手机与桌面端的移动接口版本不一致。请升级较旧的一端，再重新生成二维码并扫码。'
			}
		case 'TLS_PIN_MISMATCH':
			return {
				...base,
				code,
				title: '桌面身份校验失败',
				message: '证书与二维码固定的 CA 指纹不一致，已中止连接且未发送配对秘密。请确认二维码来自可信桌面端，并在桌面端重新生成后扫码。'
			}
		case 'TLS_HOSTNAME_MISMATCH':
			return {
				...base,
				code,
				title: '主机身份校验失败',
				message: '桌面证书与二维码中的主机地址不匹配，已中止连接。请确认连接的是同一私有网络中的主机，并重新生成二维码。'
			}
		case 'TLS_CERT_EXPIRED':
			return {
				...base,
				code,
				title: '桌面证书已失效',
				message: '桌面端证书已过期或尚未生效。请在桌面端重新开启移动端访问以签发新证书，再扫描新的二维码。'
			}
		case 'TLS_CHAIN_TOO_SHORT':
		case 'TLS_CA_NOT_CA':
		case 'TLS_CHAIN_INVALID':
		case 'TLS_LEAF_IS_CA':
		case 'TLS_EKU_INVALID':
			return {
				...base,
				code,
				title: '桌面证书链不受信任',
				message: '桌面端证书链校验失败，已中止连接。请确认使用的是 FlowTask 桌面端当前生成的二维码，并在桌面端检查本地安全状态。'
			}
		case 'TLS_HANDSHAKE_FAILED':
			return {
				...base,
				code,
				title: '安全连接建立失败',
				message: '无法完成桌面端证书校验。请确认两台设备在同一私有 Wi-Fi、时间设置正常，并在桌面端重新开启移动端访问。'
			}
		case 'TLS_VERSION_UNSUPPORTED':
			return {
				...base,
				code,
				title: 'TLS 版本不受支持',
				message: '连接未使用 TLS 1.2 或更高版本，已中止。请更新 Android 系统与 FlowTask 桌面端后重试。'
			}
		case 'INVALID_HOST':
		case 'INVALID_PORT':
		case 'INVALID_FINGERPRINT':
		case 'INVALID_METHOD':
		case 'INVALID_PATH':
		case 'INVALID_HEADERS':
		case 'SECURITY_BLOCKED':
			return {
				...base,
				code,
				title: '连接参数被安全网络层拒绝',
				message: '本机安全网络层不接受该连接参数，未发送配对秘密或设备凭证。请扫描桌面端新生成的二维码。'
			}
		case 'NETWORK_ERROR':
			return {
				...base,
				code,
				title: '无法连接桌面端',
				message: '请确认手机与 Windows 主机连接同一私有 Wi-Fi、桌面端移动访问已开启，并允许系统防火墙放行该端口。离线时不会执行写操作。'
			}
		case 'HOST_UNAVAILABLE':
			return {
				...base,
				code,
				title: '桌面端移动服务不可用',
				message: '请在桌面端确认“移动端访问”已开启并选定可用的私有 IPv4 网卡，然后重新验证连接。'
			}
		case 'RATE_LIMITED':
			return {
				...base,
				code,
				title: '请求过于频繁',
				message: `请在 ${seconds.toString()} 秒后让桌面端重新生成二维码，再继续操作；不要连续重试或重复领取。`
			}
		case 'PAIRING_REJECTED':
			return {
				...base,
				code,
				title: '桌面端已拒绝配对',
				message: '本次配对请求已结束，未签发设备凭证。请让桌面端重新生成二维码后再次扫码。'
			}
		case 'PAIRING_EXPIRED':
			return {
				...base,
				code,
				title: '配对请求已失效',
				message: '二维码或配对请求已过期、已使用或已失效。请让桌面端重新生成二维码后再扫码，不要复用旧二维码。'
			}
		case 'STATE_CONFLICT':
			return {
				...base,
				code,
				title: '配对状态已变化',
				message: '该配对请求已经处理或状态发生变化。请让桌面端重新生成二维码后再次扫码。'
			}
		case 'UNAUTHENTICATED':
			return {
				...base,
				code,
				title: '设备凭证无效',
				message: '设备凭证无效或已过有效期。本机已清除失效凭证，请重新扫码配对。'
			}
		case 'CONNECTION_REFRESHING':
			return {
				...base,
				code,
				title: '正在重新验证连接',
				message: '连接尚未完成认证与刷新，已禁止写入。请等待验证完成后再重试。'
			}
		case 'DEVICE_REVOKED':
			return {
				...base,
				code,
				title: '设备访问已被撤销',
				message: '桌面端已撤销这台设备的访问。本机凭证已清除，请重新扫码配对。'
			}
		case 'INSUFFICIENT_PERMISSION':
			return {
				...base,
				code,
				title: '设备权限不足',
				message: '当前设备没有执行该操作的权限。请在桌面端“设置 → 移动端访问”核对授权；手机端不会绕过权限。'
			}
		case 'IDENTITY_MISMATCH':
			return {
				...base,
				code,
				title: '桌面服务器身份不一致',
				message: '桌面端返回的服务器身份与本机记录不一致。本机凭证已清除，请在桌面端重新生成二维码并重新配对。'
			}
		case 'VAULT_UNAVAILABLE':
			return {
				...base,
				code,
				title: '无法安全保存设备凭证',
				message: 'Android Keystore 无法完成加密保存，配对已中止。请确认系统锁屏与密钥库可用后重新扫码；不会改用明文存储。'
			}
		case 'VAULT_CLEAR_FAILED':
			return {
				...base,
				code,
				title: '本机凭证清除失败',
				message: '未能清除本机加密凭证。请重试断开并清除；如仍失败，请停止使用该凭证并在桌面端撤销此设备。'
			}
		case 'VAULT_CORRUPTED':
			return {
				...base,
				code,
				title: '本机安全凭证不可用',
				message: '本机加密凭证无法解密或格式异常，已按 fail closed 清除。请重新扫描桌面端二维码完成配对。'
			}
		case 'UNEXPECTED_REDIRECT':
			return {
				...base,
				code,
				title: '桌面端返回了意外重定向',
				message: '移动端不会跟随 HTTPS 重定向或降级。请检查桌面端地址与二维码是否对应当前 FlowTask 移动服务。'
			}
		case 'VALIDATION_ERROR':
			return {
				...base,
				code,
				title: '请求未通过校验',
				message: '提交的数据不符合当前版本接口要求。请升级较旧的一端后重试。'
			}
		case 'NOT_FOUND':
			return {
				...base,
				code,
				title: '请求的资源不存在',
				message: '请求不存在或当前不可访问。请刷新后重试；若正在配对，请让桌面端重新生成二维码。'
			}
		case 'INVALID_RESPONSE':
			return {
				...base,
				code,
				title: '桌面端响应无法识别',
				message: '收到无法校验的数据，已中止本次操作。请确认手机与桌面端版本兼容后重试。'
			}
		case 'RESULT_UNCERTAIN':
			return {
				...base,
				code,
				title: '操作结果未确认',
				message: '无法确认桌面端是否完成操作。请先验证连接并刷新状态，再决定是否重试。'
			}
		case 'REQUEST_TOO_LARGE':
			return {
				...base,
				code,
				title: '请求超过安全上限',
				message: '请求内容超过移动接口上限，已中止。请更新应用后重试。'
			}
		case 'RESPONSE_TOO_LARGE':
			return {
				...base,
				code,
				title: '桌面端响应超过安全上限',
				message: '响应内容超出移动接口限制，已中止且未截断为成功。请更新较旧的一端后重试。'
			}
		case 'NO_SESSION':
			return {
				...base,
				code,
				title: '当前没有已配对设备',
				message: '本机没有可用的设备凭证。请扫描桌面端二维码完成配对。'
			}
		case 'CORE_OPERATION_FAILED':
		default:
			return {
				...base,
				code: code.length > 0 ? code : 'CORE_OPERATION_FAILED',
				title: '桌面端暂时无法完成操作',
				message: '请稍后重试；若持续失败，请到桌面端检查 FlowTask 运行状态与移动访问日志。'
			}
	}
}

export function withFailureAction(failure: MobileFailure, action: MobileFailureAction): MobileFailure {
	return { ...failure, recommendedAction: action }
}

export function withFailureMessage(
	failure: MobileFailure,
	title: string,
	message: string,
	action?: MobileFailureAction
): MobileFailure {
	return {
		...failure,
		title,
		message,
		recommendedAction: action === undefined ? failure.recommendedAction : action
	}
}

/** 这些错误表示凭证或固定身份已不可继续信任：必须本地 fail closed，重新配对。 */
export function shouldClearCredentials(code: string): boolean {
	return code === 'UNAUTHENTICATED' ||
		code === 'DEVICE_REVOKED' ||
		code === 'TLS_PIN_MISMATCH' ||
		code === 'TLS_HOSTNAME_MISMATCH' ||
		code === 'TLS_CERT_EXPIRED' ||
		code === 'TLS_CHAIN_TOO_SHORT' ||
		code === 'TLS_CA_NOT_CA' ||
		code === 'TLS_CHAIN_INVALID' ||
		code === 'TLS_LEAF_IS_CA' ||
		code === 'TLS_EKU_INVALID' ||
		code === 'IDENTITY_MISMATCH'
}

/** 领取轮询遇到临时网络/服务端故障时，继续按退避等待到请求过期或用户取消。 */
export function isTransientPollingFailure(code: string): boolean {
	return code === 'NETWORK_ERROR' ||
		code === 'HOST_UNAVAILABLE' ||
		code === 'CORE_OPERATION_FAILED' ||
		code === 'RESULT_UNCERTAIN'
}
