import fs from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { SecretProtector } from '../dpapi'
import type { MobileGatewayTlsMaterial } from '../types'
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
const servers: https.Server[] = []

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
    )
  )
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

function temporaryDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-tls-handshake-'))
  temporaryDirs.push(directory)
  return directory
}

async function startHttpsServer(material: MobileGatewayTlsMaterial): Promise<number> {
  const server = https.createServer(
    {
      key: material.key,
      cert: material.cert,
      ...(material.ca === undefined ? {} : { ca: material.ca }),
      minVersion: material.minVersion ?? 'TLSv1.2'
    },
    (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('ok')
    }
  )
  servers.push(server)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  return (server.address() as AddressInfo).port
}

interface RequestOutcome {
  status: number
  body: string
  errorCode: string | null
}

function httpsGet(
  expectedHost: string,
  port: number,
  ca: string | Buffer | Array<string | Buffer>
): Promise<RequestOutcome> {
  return new Promise((resolve) => {
    const request = https.request(
      {
        host: '127.0.0.1',
        port,
        path: '/',
        method: 'GET',
        ca,
        rejectUnauthorized: true,
        checkServerIdentity: (_hostname, cert) => tls.checkServerIdentity(expectedHost, cert)
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            errorCode: null
          })
        })
      }
    )
    request.on('error', (error: NodeJS.ErrnoException) => {
      resolve({ status: 0, body: '', errorCode: error.code ?? 'UNKNOWN' })
    })
    request.end()
  })
}

describe('Mobile Gateway TLS 证书链与身份校验（HTTPS/WSS 共用材料）', () => {
  it('正确 CA + IP SAN 地址可以通过真实 HTTPS 握手并返回响应', async () => {
    const service = new MobileGatewayTlsService({
      stateDir: temporaryDir(),
      protector: new MemoryProtector(),
      now: () => new Date()
    })
    const identity = await service.ensureIdentity()
    const material = await service.getTlsMaterial('192.168.50.10')
    const port = await startHttpsServer(material)
    const success = await httpsGet('192.168.50.10', port, identity.caCertificatePem)
    expect(success).toEqual({ status: 200, body: 'ok', errorCode: null })
  })

  it('错误 CA 指纹/信任锚或不匹配 IP SAN 的证书被拒绝', async () => {
    const now = new Date()
    const service = new MobileGatewayTlsService({
      stateDir: temporaryDir(),
      protector: new MemoryProtector(),
      now: () => now
    })
    const identity = await service.ensureIdentity()
    const material = await service.getTlsMaterial('192.168.50.10')
    const port = await startHttpsServer(material)

    const wrongIdentity = await new MobileGatewayTlsService({
      stateDir: temporaryDir(),
      protector: new MemoryProtector(),
      now: () => now
    }).ensureIdentity()
    const wrongCa = await httpsGet('192.168.50.10', port, wrongIdentity.caCertificatePem)
    expect(wrongCa.status).toBe(0)
    expect(wrongCa.errorCode).toBeTruthy()

    const wrongHost = await httpsGet('192.168.50.11', port, identity.caCertificatePem)
    expect(wrongHost.status).toBe(0)
    expect(wrongHost.errorCode).toBe('ERR_TLS_CERT_ALTNAME_INVALID')
  })

  it('过期叶证书被 TLS 客户端拒绝', async () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000)
    const service = new MobileGatewayTlsService({
      stateDir: temporaryDir(),
      protector: new MemoryProtector(),
      now: () => threeHoursAgo,
      leafValidityHours: 1
    })
    const identity = await service.ensureIdentity()
    const material = await service.getTlsMaterial('192.168.50.10')
    const port = await startHttpsServer(material)
    const outcome = await httpsGet('192.168.50.10', port, identity.caCertificatePem)
    expect(outcome.status).toBe(0)
    expect(outcome.errorCode).toBe('CERT_HAS_EXPIRED')
  })
})
