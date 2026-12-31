type BackHandler = () => boolean

const backHandlers: BackHandler[] = []

/**
 * Sheet/Dialog 打开时登记系统返回键处理器，后打开者优先。
 * 返回的注销函数由组件关闭或卸载时调用，避免页面切换后残留。
 */
export function registerMobileBackHandler(handler: BackHandler): () => void {
	backHandlers.push(handler)
	let active = true
	return () => {
		if (!active) return
		active = false
		const index = backHandlers.indexOf(handler)
		if (index >= 0) backHandlers.splice(index, 1)
	}
}

export function handleMobileBack(): boolean {
	for (let index = backHandlers.length - 1; index >= 0; index--) {
		if (backHandlers[index]()) return true
	}
	return false
}
