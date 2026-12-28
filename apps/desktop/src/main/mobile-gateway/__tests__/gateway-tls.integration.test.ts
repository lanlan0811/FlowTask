import fs from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MobileGatewayManager } from '../gateway'
import { listPrivateIPv4Interfaces } from '../network'
import type { SecretProtector } from '../dpapi'
import { MobileGatewayTlsService } from '../tls'

class MemoryProtector implements SecretProtector {
  async protect(plaintext: Buffer): Promise<Buffer> {
    return Buffer.concat([Buffer.from('test-sealed:'), plaintext])
  }

  async unprotect(sealed: Buffer): Promise<Buffer> {
    const prefix = Buffer.from('test-sealed:')
    if (!sealed.subarray(0, prefix.length).equals(prefix)) throw new Error('invalid seal')
    return sealed.subarray(prefix.length)
  }
}

const temporaryDirs: string[] = []
const managers: MobileGatewayManager[] = []

afterEach(async () => {
  for (const manager of managers.splice(0)) {
    await manager.shutdown().catch(() => undefined)
  }
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

const localPrivateInterface = listPrivateIPv4Interfaces()[0] ?? null

describe('Mobile Gateway + Fastify HTTPS 集成', () => {
  const integrationIt = localPrivateInterface ? it : it.skip
  integrationIt(
    '仅绑定选定私有 IPv4，真实 TLS 握手通过；disable 后停止监听',
    async () => {
      const iface = localPrivateInterface!
      const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-integration-'))
      temporaryDirs.push(stateDir)
      const tlsService = new MobileGatewayTlsService({
        stateDir,
        protector: new MemoryProtector(),
        now: () => new Date()
      })
      const identity = await tlsService.ensureIdentity()
      const manager = new MobileGatewayManager({
        dataDir: stateDir,
        port: 0,
        getTlsMaterial: (binding) => tlsService.getTlsMaterial(binding.address),
        getNetworkInterfaces: () => os.networkInterfaces(),
        logFilePath: null,
        monitorIntervalMs: 0
      })
      managers.push(manager)
      const status = await manager.enable({ interfaceName: iface.name, address: iface.address })
      expect(status.running).toBe(true)
      expect(status.address).toBe(iface.address)
      expect(status.port).toBeGreaterThan(0)

      const result = await new Promise<{ status: number; caHeader: string | undefined; errorCode?: string }>(
        (resolve) => {
          const request = https.request(
            {
              host: iface.address,
              port: status.port!,
              path: '/not-found',
              method: 'GET',
              ca: identity.caCertificatePem,
              rejectUnauthorized: true
            },
            (response) => {
              response.resume()
              response.on('end', () => {
                resolve({
                  status: response.statusCode ?? 0,
                  caHeader: response.headers['x-content-type-options'] as string | undefined
                })
              })
            }
          )
          request.on('error', (error: NodeJS.ErrnoException) => {
            resolve({ status: 0, caHeader: undefined, errorCode: error.code ?? 'UNKNOWN' })
          })
          request.end()
        }
      )
      expect(result).toEqual({ status: 404, caHeader: 'nosniff' })

      await manager.disable()
      const afterDisable = await new Promise<string>((resolve) => {
        const request = https.request(
          {
            host: iface.address,
            port: status.port!,
            path: '/not-found',
            method: 'GET',
            ca: identity.caCertificatePem,
            rejectUnauthorized: true,
            timeout: 2000
          },
          (response) => {
            response.resume()
            resolve(`unexpected-${response.statusCode}`)
          }
        )
        request.on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'UNKNOWN'))
        request.on('timeout', () => {
          request.destroy()
          resolve('TIMEOUT')
        })
        request.end()
      })
      expect(afterDisable).not.toContain('unexpected')
    },
    20_000
  )
})
