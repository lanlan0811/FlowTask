import { describe, expect, it } from 'vitest'
import { createFastifyHttpsTransport } from '../fastify-transport'

const TLS_FIXTURE = {
  key: 'fixture-private-key-not-a-real-key',
  cert: 'fixture-certificate-not-a-real-cert'
}

describe('Fastify HTTPS 移动网关传输边界', () => {
  it('拒绝通配、回环、链路本地与公网地址，不创建监听器', async () => {
    for (const host of ['0.0.0.0', '127.0.0.1', '169.254.1.1', '8.8.8.8', '::']) {
      await expect(
        createFastifyHttpsTransport({ host, port: 0, tls: TLS_FIXTURE })
      ).rejects.toMatchObject({ code: 'INTERFACE_NOT_PRIVATE' })
    }
  })

  it('没有有效 TLS 证书与私钥时拒绝启动 HTTPS 监听', async () => {
    await expect(
      createFastifyHttpsTransport({
        host: '192.168.50.10',
        port: 0,
        tls: { key: '', cert: '' }
      })
    ).rejects.toMatchObject({ code: 'TLS_UNAVAILABLE' })
  })
})
