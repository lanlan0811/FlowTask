import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MobileGatewayLogger } from '../logger'

const temporaryDirs: string[] = []

afterEach(() => {
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

describe('Mobile Gateway 结构化安全日志', () => {
  it('只写白名单字段，丢弃令牌/口令类字段与嵌套对象，并清理换行', () => {
    const sinkLines: string[] = []
    const logger = new MobileGatewayLogger({
      sink: (line) => sinkLines.push(line),
      now: () => new Date('2026-12-28T00:00:00.000Z')
    })
    logger.log('gateway.start.requested', {
      interfaceName: 'Wi-Fi\nforged',
      address: '192.168.1.20',
      port: 47443,
      token: 'secret-token-value',
      password: 'secret-password-value',
      authorization: 'Bearer secret-authorization-value',
      privateKey: 'secret-private-key-value',
      challenge: 'secret-challenge-value',
      enabled: true,
      nested: { secret: 'secret-nested-value' }
    } as unknown as Parameters<MobileGatewayLogger['log']>[1])
    logger.log('gateway.stopped', { reason: 'disabled', errorCode: null })

    expect(sinkLines).toHaveLength(2)
    const joined = sinkLines.join('\n')
    for (const forbidden of [
      'secret-token-value',
      'secret-password-value',
      'secret-authorization-value',
      'secret-private-key-value',
      'secret-challenge-value',
      'secret-nested-value',
      'token',
      'password',
      'authorization',
      'privateKey',
      'challenge',
      'nested'
    ]) {
      expect(joined).not.toContain(forbidden)
    }
    const first = JSON.parse(sinkLines[0]!) as Record<string, unknown>
    expect(first).toMatchObject({
      ts: '2026-12-28T00:00:00.000Z',
      event: 'gateway.start.requested',
      interfaceName: 'Wi-Fi forged',
      address: '192.168.1.20',
      port: 47443,
      enabled: true
    })
    expect(Object.keys(first).sort()).toEqual(
      ['address', 'enabled', 'event', 'interfaceName', 'port', 'ts'].sort()
    )
  })

  it('落盘日志是合法 JSON 行，失败目录不影响调用方', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-gateway-log-'))
    temporaryDirs.push(tempDir)
    const filePath = path.join(tempDir, 'nested', 'logs', 'mobile-gateway.log')
    const logger = new MobileGatewayLogger({ filePath, now: () => new Date('2026-12-28T01:02:03.000Z') })
    logger.log('gateway.started', { interfaceName: 'Ethernet', address: '10.0.0.2', port: 47443 })
    const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({
      event: 'gateway.started',
      interfaceName: 'Ethernet',
      address: '10.0.0.2',
      port: 47443
    })

    const blockedLogger = new MobileGatewayLogger({
      filePath: path.join(tempDir, 'nested', 'logs', 'mobile-gateway.log', 'not-a-directory', 'x.log')
    })
    expect(() => blockedLogger.log('gateway.stopped', { reason: 'disabled' })).not.toThrow()
  })
})
