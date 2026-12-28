/**
 * 现有 WSS 连接的归属登记表。路由层在握手成功后登记连接，并在连接关闭时
 * 调用返回的注销函数；设备撤销、到期或权限变化时由鉴权服务按设备立即关闭全部连接。
 */
export interface MobileGatewayConnection {
  close(code: number, reason: string): void
}

export class MobileConnectionRegistry {
  private readonly connections = new Map<string, Set<MobileGatewayConnection>>()

  register(deviceId: string, connection: MobileGatewayConnection): () => void {
    if (typeof deviceId !== 'string' || deviceId.length === 0) {
      throw new Error('设备 ID 无效')
    }
    if (!connection || typeof connection.close !== 'function') {
      throw new Error('WSS 连接对象无效')
    }
    let group = this.connections.get(deviceId)
    if (!group) {
      group = new Set<MobileGatewayConnection>()
      this.connections.set(deviceId, group)
    }
    group.add(connection)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.unregister(deviceId, connection)
    }
  }

  unregister(deviceId: string, connection: MobileGatewayConnection): boolean {
    const group = this.connections.get(deviceId)
    if (!group) return false
    const removed = group.delete(connection)
    if (group.size === 0) this.connections.delete(deviceId)
    return removed
  }

  hasConnections(deviceId: string): boolean {
    return (this.connections.get(deviceId)?.size ?? 0) > 0
  }

  countForDevice(deviceId: string): number {
    return this.connections.get(deviceId)?.size ?? 0
  }

  total(): number {
    let total = 0
    for (const group of this.connections.values()) total += group.size
    return total
  }

  /** 关闭并移除某设备的全部连接；单个连接异常不影响其余连接被关闭。 */
  closeDevice(deviceId: string, code: number, reason: string): number {
    const group = this.connections.get(deviceId)
    if (!group) return 0
    this.connections.delete(deviceId)
    let attempted = 0
    for (const connection of [...group]) {
      attempted += 1
      try {
        connection.close(code, reason)
      } catch {
        // 继续关闭同一设备的其余连接；结果以尝试次数计入诊断。
      }
    }
    return attempted
  }

  closeAll(code: number, reason: string): number {
    let attempted = 0
    for (const deviceId of [...this.connections.keys()]) {
      attempted += this.closeDevice(deviceId, code, reason)
    }
    return attempted
  }
}
