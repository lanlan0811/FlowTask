import Fastify from 'fastify'
import { MOBILE_LIMITS } from '@flowtask/mobile-contracts'
import { isPrivateIPv4 } from './network'
import {
  MobileGatewayError,
  type MobileGatewayListenOptions,
  type MobileGatewayTransport
} from './types'

/**
 * 移动网关唯一的 HTTPS 监听适配器。M1-01 只负责监听与关闭生命周期，
 * 业务路由/认证由后续任务注入；这里绝不回退到 HTTP 或通配监听地址。
 */
export async function createFastifyHttpsTransport(
  options: MobileGatewayListenOptions
): Promise<MobileGatewayTransport> {
  if (!isPrivateIPv4(options.host)) {
    throw new MobileGatewayError('INTERFACE_NOT_PRIVATE', '移动网关只允许绑定私有 IPv4 地址')
  }
  if (!options.tls || !options.tls.key || !options.tls.cert) {
    throw new MobileGatewayError('TLS_UNAVAILABLE', '移动网关需要有效的 TLS 证书与私钥')
  }
  const app = Fastify({
    logger: false,
    bodyLimit: MOBILE_LIMITS.requestBodyBytes,
    https: {
      key: options.tls.key,
      cert: options.tls.cert,
      ...(options.tls.ca === undefined ? {} : { ca: options.tls.ca }),
      minVersion: options.tls.minVersion ?? 'TLSv1.2'
    }
  })
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'no-store')
    return payload
  })
  if (options.configureApp) {
    try {
      await options.configureApp(app)
    } catch {
      try {
        await app.close()
      } catch {
        // 路由初始化失败时的清理是尽力而为
      }
      throw new MobileGatewayError('START_FAILED', '移动网关路由初始化失败')
    }
  }
  try {
    await app.listen({ host: options.host, port: options.port })
  } catch {
    try {
      await app.close()
    } catch {
      // 监听失败时的清理是尽力而为
    }
    throw new MobileGatewayError(
      'START_FAILED',
      '移动网关监听失败，请检查网卡地址与端口是否可用'
    )
  }
  const address = app.server.address()
  const actualPort =
    typeof address === 'object' && address !== null ? address.port : options.port
  return {
    port: actualPort,
    close: async () => {
      await app.close()
    }
  }
}
