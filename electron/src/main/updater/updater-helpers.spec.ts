import { validateManifest } from './manifest'
import {
  buildInstallerArgs,
  isSafeInstallerVersion,
  validatePendingInstaller
} from './installer'

const validManifest = {
  version: '1.2.0',
  releaseDate: '2026-07-04T10:00:00Z',
  url: 'https://updates.example.com/releases/FlowTask-Setup-v1.2.0.exe',
  sha256: 'a'.repeat(64),
  releaseNotes: '更新说明',
  isCritical: false
}

describe('validateManifest', () => {
  test('合法清单通过', () => {
    expect(validateManifest(validManifest)).toEqual({ valid: true })
  })

  test('拒绝非 HTTPS 下载地址、非法 sha256、缺少字段', () => {
    expect(validateManifest({ ...validManifest, url: 'http://x/a.exe' }).valid).toBe(false)
    expect(validateManifest({ ...validManifest, sha256: 'ABC' }).valid).toBe(false)
    expect(validateManifest({ ...validManifest, title: undefined, releaseNotes: '' }).valid).toBe(false)
    expect(validateManifest({ ...validManifest, isCritical: 'no' }).valid).toBe(false)
    expect(validateManifest(null).valid).toBe(false)
  })
})

describe('安装辅助函数', () => {
  const record = { version: '1.2.0', sha256: 'b'.repeat(64) }

  test('版本号白名单阻止路径穿越', () => {
    expect(isSafeInstallerVersion('1.2.0-beta.1')).toBe(true)
    expect(isSafeInstallerVersion('../evil')).toBe(false)
    expect(isSafeInstallerVersion('')).toBe(false)
    expect(isSafeInstallerVersion('1.0.0/../../x')).toBe(false)
  })

  test('NSIS 静默安装参数', () => {
    expect(buildInstallerArgs()).toEqual(['/S', '--updated', '--force-run'])
  })

  test('待安装记录校验：缺失/非法/文件不存在/哈希不一致均失败', () => {
    expect(validatePendingInstaller(null, true, () => record.sha256).success).toBe(false)
    expect(
      validatePendingInstaller({ ...record, version: '../x' }, true, () => record.sha256).success
    ).toBe(false)
    expect(validatePendingInstaller(record, false, null).success).toBe(false)
    expect(validatePendingInstaller(record, true, () => 'c'.repeat(64)).success).toBe(false)
    expect(validatePendingInstaller(record, true, () => record.sha256).success).toBe(true)
  })
})
