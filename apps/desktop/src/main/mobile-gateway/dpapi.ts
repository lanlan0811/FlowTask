import { spawn } from 'node:child_process'
import { MobileGatewayError } from './types'

export interface SecretProtector {
  protect(plaintext: Buffer): Promise<Buffer>
  unprotect(sealed: Buffer): Promise<Buffer>
}

const PROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$inputText = [Console]::In.ReadToEnd().Trim()',
  '$plain = [Convert]::FromBase64String($inputText)',
  '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  '$sealed = [System.Security.Cryptography.ProtectedData]::Protect($plain, $null, $scope)',
  '[Console]::Out.Write([Convert]::ToBase64String($sealed))'
].join('\n')

const UNPROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$inputText = [Console]::In.ReadToEnd().Trim()',
  '$sealed = [Convert]::FromBase64String($inputText)',
  '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  '$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($sealed, $null, $scope)',
  '[Console]::Out.Write([Convert]::ToBase64String($plain))'
].join('\n')

function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function runDpapiPowerShell(script: string, input: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShellCommand(script)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let settled = false
    const finish = (error: Error | null, output?: Buffer): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(output ?? Buffer.alloc(0))
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 操作超时'))
    }, 15_000)
    timer.unref?.()
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutChunks.push(Buffer.from(chunk))
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) stderrChunks.push(Buffer.from(chunk))
    })
    child.on('error', () => {
      finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 不可用'))
    })
    child.on('close', (code) => {
      if (settled) return
      if (code !== 0) {
        finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 操作失败'))
        return
      }
      const encoded = Buffer.concat(stdoutChunks).toString('ascii').trim()
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length === 0) {
        finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 返回无效数据'))
        return
      }
      try {
        finish(null, Buffer.from(encoded, 'base64'))
      } catch {
        finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 返回无效数据'))
      }
    })
    try {
      child.stdin.end(input.toString('base64'), 'ascii')
    } catch {
      finish(new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 输入失败'))
    }
  })
}

/**
 * 每台桌面用户的 CA 私钥由 Windows DPAPI（CurrentUser）保护。
 * 明文只经子进程 stdin 传递，不出现在命令行、环境变量或日志中。
 */
export class WindowsDpapiProtector implements SecretProtector {
  async protect(plaintext: Buffer): Promise<Buffer> {
    if (process.platform !== 'win32') {
      throw new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 仅在 Windows 可用')
    }
    return runDpapiPowerShell(PROTECT_SCRIPT, plaintext)
  }

  async unprotect(sealed: Buffer): Promise<Buffer> {
    if (process.platform !== 'win32') {
      throw new MobileGatewayError('TLS_UNAVAILABLE', 'Windows DPAPI 仅在 Windows 可用')
    }
    return runDpapiPowerShell(UNPROTECT_SCRIPT, sealed)
  }
}

/** 非 Windows 或缺少 DPAPI 时不允许回退到明文，直接 fail closed。 */
export class FailClosedSecretProtector implements SecretProtector {
  async protect(_plaintext: Buffer): Promise<Buffer> {
    throw new MobileGatewayError('TLS_UNAVAILABLE', '当前平台不支持 Windows DPAPI，拒绝保存 CA 私钥')
  }

  async unprotect(_sealed: Buffer): Promise<Buffer> {
    throw new MobileGatewayError('TLS_UNAVAILABLE', '当前平台不支持 Windows DPAPI，拒绝读取 CA 私钥')
  }
}

export function createDefaultSecretProtector(): SecretProtector {
  return process.platform === 'win32'
    ? new WindowsDpapiProtector()
    : new FailClosedSecretProtector()
}
