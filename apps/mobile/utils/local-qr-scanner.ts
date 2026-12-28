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

type LocalQrScanResolver = (result: LocalQrScanResult) => void
let pendingScanResolver: LocalQrScanResolver | null = null

/**
 * 运行时已实测：HBuilderX 5.41 的内置扫码页在用户点击关闭或返回时不会触发 fail/complete。
 * 扫码页以 triggerParentHide 打开 dialogPage，因此调用方页面的 onShow 中必须调用本函数，
 * 将未完成的扫码请求稳定结束为 failed；如果 success 先到，这里不会覆盖成功结果。
 */
export function cancelPendingLocalScan(): void {
	const resolver = pendingScanResolver
	pendingScanResolver = null
	if (resolver != null) {
		resolver({ status: 'failed', value: '' })
	}
}

/** 打开内置扫码页并由 App 本地解码；取消、权限拒绝或识别失败统一返回 failed，不泄露底层错误原文。 */
export function scanLocalQrCode(): Promise<LocalQrScanResult> {
	return new Promise<LocalQrScanResult>((resolve) => {
		cancelPendingLocalScan()
		let settled = false
		const finish: LocalQrScanResolver = (result) => {
			if (settled) return
			settled = true
			if (pendingScanResolver === finish) pendingScanResolver = null
			resolve(result)
		}
		pendingScanResolver = finish
		try {
			uni.scanCode({
				onlyFromCamera: true,
				scanType: ['qrCode'],
				success: (res: ScanCodeSuccess) => {
					const value = res.result
					if (value.length == 0 || value.length > LOCAL_QR_MAX_PAYLOAD_LENGTH) {
						finish({ status: 'failed', value: '' })
						return
					}
					finish({ status: 'ok', value: value })
				},
				fail: (_res: ScanCodeFail) => {
					finish({ status: 'failed', value: '' })
				}
			})
		} catch (_error) {
			finish({ status: 'failed', value: '' })
		}
	})
}
