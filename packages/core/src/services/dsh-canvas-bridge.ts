import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import type { CanvasBridgeClient } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { dshBridgeClients } from '../db/schema'

export interface IssuedCanvasBridgeClient {
  client: CanvasBridgeClient
  credential: string
}

function hashCredential(credential: string): string {
  return createHash('sha256').update(credential).digest('hex')
}

function rowToClient(row: typeof dshBridgeClients.$inferSelect): CanvasBridgeClient {
  return {
    id: row.id,
    label: row.label,
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt ?? null,
    revokedAt: row.revokedAt ?? null
  }
}

/**
 * 已配对画布客户端的凭据管理。明文凭据只在换发时返回一次，数据库只保存哈希。
 */
export class DshCanvasBridgeService {
  constructor(private readonly ctx: CoreContext) {}

  issueClient(label: string): IssuedCanvasBridgeClient {
    const now = this.ctx.nowIso()
    const id = randomUUID()
    const credential = `ftcb_${randomBytes(32).toString('base64url')}`
    const client: CanvasBridgeClient = {
      id,
      label,
      createdAt: now,
      lastSeenAt: null,
      revokedAt: null
    }
    this.ctx.db
      .insert(dshBridgeClients)
      .values({
        id,
        label,
        tokenHash: hashCredential(credential),
        createdAt: now,
        lastSeenAt: null,
        revokedAt: null
      })
      .run()
    return { client, credential }
  }

  authenticate(credential: string): CanvasBridgeClient | null {
    if (credential.length < 32 || credential.length > 200) return null
    const row = this.ctx.db
      .select()
      .from(dshBridgeClients)
      .where(
        and(
          eq(dshBridgeClients.tokenHash, hashCredential(credential)),
          isNull(dshBridgeClients.revokedAt)
        )
      )
      .get()
    return row ? rowToClient(row) : null
  }

  touchClient(clientId: string): void {
    const now = this.ctx.nowIso()
    this.ctx.db
      .update(dshBridgeClients)
      .set({ lastSeenAt: now })
      .where(and(eq(dshBridgeClients.id, clientId), isNull(dshBridgeClients.revokedAt)))
      .run()
  }

  listClients(): CanvasBridgeClient[] {
    return this.ctx.db
      .select()
      .from(dshBridgeClients)
      .orderBy(desc(dshBridgeClients.createdAt), desc(dshBridgeClients.id))
      .all()
      .map(rowToClient)
  }

  revokeClient(clientId: string): boolean {
    const existing = this.ctx.db
      .select()
      .from(dshBridgeClients)
      .where(eq(dshBridgeClients.id, clientId))
      .get()
    if (!existing) return false
    if (!existing.revokedAt) {
      this.ctx.db
        .update(dshBridgeClients)
        .set({ revokedAt: this.ctx.nowIso() })
        .where(eq(dshBridgeClients.id, clientId))
        .run()
    }
    return true
  }
}
