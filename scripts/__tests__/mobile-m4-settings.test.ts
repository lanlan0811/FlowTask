import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
describe('M4-05 设置 Tab', () => {
	it('设置 Tab 含主机/设备/权限、重新配对、清除凭证、诊断、关于、减少动效；无 P2 空壳', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'settings', 'SettingsTab.uvue'), 'utf8')
		for (const t of ['当前主机与设备', '权限', '重新验证连接', '重新扫码配对', '断开并清除本机凭证', '诊断摘要', 'CA 指纹', '减少动效', '关于', '其他已配对设备']) expect(ui, t).toContain(t)
		for (const banned of ['多主机', '生物识别', '本地通知', '通知设置']) expect(ui).not.toContain(banned)
		expect(ui).toContain('clearSavedSession')
		expect(ui).toContain("'/pages/connect/index'")
		expect(ui).toContain('setReduceMotion')
		expect(fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')).toContain('<SettingsTab />')
	})
})
