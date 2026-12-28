/**
 * 业务页面唯一的二维码扫描入口。
 * 仅调用 App 内置的 uni.scanCode：只允许相机取景、仅识别二维码，由 App 端本地解码；
 * 不开放相册、文件上传、网络请求或第三方识别服务。结果只返回给调用方，不写日志和存储。
 */
export type LocalQrScanResult = {
	status: 'ok' | 'failed'
	value: string
}

const LOCAL_QR_MAX_PAYLOAD_LENGTH = 4096

/** 打开内置扫码页并由 App 本地解码；取消、权限拒绝或识别失败统一返回 failed，不泄露底层错误原文。 */
export function scanLocalQrCode(): Promise<LocalQrScanResult> {
	return new Promise<LocalQrScanResult>((resolve) => {
		try {
			uni.scanCode({
				onlyFromCamera: true,
				scanType: ['qrCode'],
				success: (res: ScanCodeSuccess) => {
					const value = res.result
					if (value.length == 0 || value.length > LOCAL_QR_MAX_PAYLOAD_LENGTH) {
						resolve({ status: 'failed', value: '' })
						return
					}
					resolve({ status: 'ok', value: value })
				},
				fail: (_res: ScanCodeFail) => {
					resolve({ status: 'failed', value: '' })
				}
			})
		} catch (_error) {
			resolve({ status: 'failed', value: '' })
		}
	})
}
