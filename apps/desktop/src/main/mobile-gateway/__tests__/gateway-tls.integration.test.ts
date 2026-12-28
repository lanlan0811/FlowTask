import fs from 'node:fs'
import https from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import type { DomainEvent } from '@flowtask/contracts'
import type { MobileEventNotification } from '@flowtask/mobile-contracts'
import { MobileGatewayManager } from '../gateway'
import { MobileDeviceAccessService } from '../access'
import { MobileDeviceStore } from '../device-store'
import type { MobileEventHub } from '../events'
import { MobileGatewayLogger } from '../logger'
import { registerMobileApiRoutes } from '../mobile-api'
import { MobilePairingService } from '../pairing'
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
const cleanups: Array<() => void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  for (const manager of managers.splice(0)) {
    await manager.shutdown().catch(() => undefined)
  }
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

const localPrivateInterface = listPrivateIPv4Interfaces()[0] ?? null

interface HttpsJsonResponse {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

function httpsJson(options: {
  host: string
  port: number
  ca: string
  method: string
  path: string
  headers?: Record<string, string>
  body?: string
}): Promise<HttpsJsonResponse> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: options.host,
        port: options.port,
        path: options.path,
        method: options.method,
        ca: options.ca,
        rejectUnauthorized: true,
        headers: {
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.headers ?? {})
        }
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    request.on('error', reject)
    if (options.body !== undefined) request.write(options.body)
    request.end()
  })
}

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

      const untrustedWss = await new Promise<string>((resolve) => {
        const socket = new WebSocket(`wss://${iface.address}:${status.port}/mobile/v1/events`, {
          rejectUnauthorized: true
        })
        socket.once('open', () => {
          socket.terminate()
          resolve('open')
        })
        socket.once('error', (error) => resolve(error.message))
      })
      expect(untrustedWss).not.toBe('open')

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

  integrationIt(
    '真实 HTTPS 监听上挂载 /mobile/v1：二维码提交→桌面批准→领取 Token→/connection→/device→DELETE 自撤',
    async () => {
      const iface = localPrivateInterface!
      const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-api-integration-'))
      temporaryDirs.push(stateDir)
      const tlsService = new MobileGatewayTlsService({
        stateDir,
        protector: new MemoryProtector(),
        now: () => new Date()
      })
      const logLines: string[] = []
      const logger = new MobileGatewayLogger({ sink: (line) => logLines.push(line) })
      const store = new MobileDeviceStore({ securityDir: stateDir })
      const access = new MobileDeviceAccessService({ store, logger })
      cleanups.push(() => access.shutdown())
      const pairing = new MobilePairingService({
        deviceStore: store,
        getIdentity: () => tlsService.ensureIdentity(),
        logger
      })
      const eventHub: { current: MobileEventHub | null } = { current: null }
      const manager = new MobileGatewayManager({
        dataDir: stateDir,
        port: 0,
        getTlsMaterial: (binding) => tlsService.getTlsMaterial(binding.address),
        getNetworkInterfaces: () => os.networkInterfaces(),
        logFilePath: null,
        monitorIntervalMs: 0,
        configureApp: (app) => {
          eventHub.current = registerMobileApiRoutes(app, {
            pairing,
            access,
            getIdentity: () => tlsService.ensureIdentity(),
            desktopVersion: '2.6.6',
            serverName: 'FlowTask Integration'
          })
        }
      })
      managers.push(manager)
      const identity = await tlsService.ensureIdentity()
      const status = await manager.enable({ interfaceName: iface.name, address: iface.address })
      expect(status.running).toBe(true)
      const port = status.port!
      const challenge = await pairing.createChallenge({ host: iface.address, port })
      const submitted = await httpsJson({
        host: iface.address,
        port,
        ca: identity.caCertificatePem,
        method: 'POST',
        path: '/mobile/v1/pairing/requests',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          challengeSecret: challenge.payload.challengeSecret,
          device: { name: 'Vivo Y37', platform: 'android', appVersion: '1.0.0' }
        })
      })
      expect(submitted.status).toBe(202)
      expect(submitted.headers['cache-control']).toBe('no-store')
      expect(String(submitted.headers['x-request-id'])).toMatch(/^req_/)
      const request = JSON.parse(submitted.body) as { requestId: string; pollSecret: string }
      const pending = await httpsJson({
        host: iface.address,
        port,
        ca: identity.caCertificatePem,
        method: 'POST',
        path: `/mobile/v1/pairing/requests/${request.requestId}/claim`,
        body: JSON.stringify({ pollSecret: request.pollSecret })
      })
      expect(pending.status).toBe(202)
      expect(JSON.parse(pending.body)).toMatchObject({ status: 'pending_approval' })
      expect(pending.body).not.toContain('token')
      await pairing.approveRequest(request.requestId, { permissions: ['tasks:read'] })
      const claimed = await httpsJson({
        host: iface.address,
        port,
        ca: identity.caCertificatePem,
        method: 'POST',
        path: `/mobile/v1/pairing/requests/${request.requestId}/claim`,
        body: JSON.stringify({ pollSecret: request.pollSecret })
      })
      expect(claimed.status).toBe(200)
      const issued = JSON.parse(claimed.body) as {
        status: string
        deviceId: string
        token: string
      }
      expect(issued.status).toBe('approved')
      expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/)

      const connection = await httpsJson({
        host: iface.address,
        port,
        ca: identity.caCertificatePem,
        method: 'GET',
        path: '/mobile/v1/connection',
        headers: { authorization: `Bearer ${issued.token}` }
      })
      expect(connection.status).toBe(200)
      expect(JSON.parse(connection.body)).toMatchObject({
        status: 'connected',
        serverId: identity.serverId,
        apiVersion: 1,
        desktopVersion: '2.6.6',
        capabilities: ['device:read', 'device:revoke-self', 'tasks:read']
      })
      const device = await httpsJson({
        host: iface.address,
        port,
        ca: identity.caCertificatePem,
        method: 'GET',
        path: '/mobile/v1/device',
        headers: { authorization: `Bearer ${issued.token}` }
      })
      expect(device.status).toBe(200)
      expect(device.body).not.toContain(issued.token)
      expect(device.body).not.toContain('tokenHash')

      const wss = new WebSocket(`wss://${iface.address}:${port}/mobile/v1/events`, {
        ca: identity.caCertificatePem,
        rejectUnauthorized: true,
        headers: { authorization: `Bearer ${issued.token}` }
      })
      cleanups.push(() => {
        try {
          wss.terminate()
        } catch {
          // 清理尽力而为
        }
      })
      await new Promise<void>((resolve, reject) => {
        wss.once('open', () => resolve())
        wss.once('error', reject)
        wss.once('unexpected-response', (_request, response) => {
          reject(new Error(`WSS 握手被拒绝：HTTP ${response.statusCode}`))
        })
      })
      const notificationPromise = new Promise<MobileEventNotification>((resolve, reject) => {
        wss.once('message', (data) => {
          resolve(JSON.parse(data.toString()) as MobileEventNotification)
        })
        wss.once('error', reject)
      })
      const taskId = '11111111-1111-4111-8111-111111111111'
      const domainEvent: DomainEvent = {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'tasks.changed',
        action: 'task.update',
        entityId: taskId,
        source: 'ui',
        createdAt: '2026-12-28T10:00:00.000Z',
        scopeTaskIds: [taskId]
      }
      const hub = eventHub.current
      if (!hub) throw new Error('mobile event hub was not attached')
      hub.publishDomainEvent(domainEvent)
      const notification = await notificationPromise
      expect(notification).toMatchObject({
        type: 'task.changed',
        resourceType: 'task',
        resourceId: taskId,
        occurredAt: domainEvent.createdAt
      })
      expect(Object.keys(notification).sort()).toEqual([
        'eventId',
        'occurredAt',
        'resourceId',
        'resourceType',
        'type'
      ])
      const disableClose = new Promise<{ code: number; reason: string }>((resolve) => {
        wss.once('close', (code, reason) => resolve({ code, reason: reason.toString() }))
      })
      await manager.disable()
      expect(await disableClose).toEqual({ code: 1012, reason: 'gateway_shutdown' })
      const restarted = await manager.enable({
        interfaceName: iface.name,
        address: iface.address
      })
      expect(restarted.running).toBe(true)
      const restartedPort = restarted.port!
      const wssAfterRestart = new WebSocket(
        `wss://${iface.address}:${restartedPort}/mobile/v1/events`,
        {
          ca: identity.caCertificatePem,
          rejectUnauthorized: true,
          headers: { authorization: `Bearer ${issued.token}` }
        }
      )
      cleanups.push(() => {
        try {
          wssAfterRestart.terminate()
        } catch {
          // 清理尽力而为
        }
      })
      await new Promise<void>((resolve, reject) => {
        wssAfterRestart.once('open', () => resolve())
        wssAfterRestart.once('error', reject)
      })
      const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
        wssAfterRestart.once('close', (code, reason) =>
          resolve({ code, reason: reason.toString() })
        )
      })
      const revoked = await httpsJson({
        host: iface.address,
        port: restartedPort,
        ca: identity.caCertificatePem,
        method: 'DELETE',
        path: '/mobile/v1/device',
        headers: { authorization: `Bearer ${issued.token}` }
      })
      expect(revoked.status).toBe(204)
      expect(await closePromise).toEqual({ code: 4401, reason: 'device_revoked' })
      const afterRevoke = await httpsJson({
        host: iface.address,
        port: restartedPort,
        ca: identity.caCertificatePem,
        method: 'GET',
        path: '/mobile/v1/connection',
        headers: { authorization: `Bearer ${issued.token}` }
      })
      expect(afterRevoke.status).toBe(401)
      expect(JSON.parse(afterRevoke.body)).toMatchObject({ error: { code: 'DEVICE_REVOKED' } })
      expect(store.getDevice(issued.deviceId)?.revokedAt).not.toBeNull()
      expect(logLines.join('\n')).not.toContain(issued.token)
      expect(logLines.join('\n')).not.toContain(request.pollSecret)
    },
    30_000
  )
})
