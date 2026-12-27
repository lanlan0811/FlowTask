import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const windows = process.platform === 'win32'

describe('WPF 安装器外壳', () => {
  it.runIf(windows)(
    '参数转发、内嵌哈希、失败清理、真实退出码与 C# 5 编译回归通过',
    () => {
      const powershell = path.join(
        process.env.WINDIR ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      )
      const script = fileURLToPath(
        new URL('../../apps/desktop/installer-shell/tests/run-tests.ps1', import.meta.url)
      )
      const result = spawnSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
        {
          cwd: fileURLToPath(new URL('../..', import.meta.url)),
          encoding: 'utf8',
          timeout: 180_000,
          windowsHide: true
        }
      )
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      expect(result.error, output).toBeUndefined()
      expect(result.status, output).toBe(0)
      expect(output).toContain('All installer shell tests passed')
      expect(output).toContain('Installer shell tests (engine-badhash)')
    },
    200_000
  )
})
