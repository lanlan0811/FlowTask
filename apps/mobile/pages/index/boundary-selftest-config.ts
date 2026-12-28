/**
 * 原生安全边界诊断页的受控本机测试配置。
 * 仓库默认关闭，不连接任何地址；仅在本机测试包中临时覆写为受控测试夹具参数。
 * 字段只包含私有 IPv4、端口与公开的测试 CA 指纹，不包含证书私钥或设备凭证。
 */
export type BoundarySelfTestConfig = {
	enabled: boolean
	host: string
	goodPin: string
	wrongPin: string
	goodPort: number
	wrongCaPort: number
	wrongHostPort: number
	expiredPort: number
	plainPort: number
}

export const boundarySelfTestConfig: BoundarySelfTestConfig = {
	enabled: false,
	host: '',
	goodPin: '',
	wrongPin: '',
	goodPort: 0,
	wrongCaPort: 0,
	wrongHostPort: 0,
	expiredPort: 0,
	plainPort: 0
}
