import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import type { WriteContext } from '@flowtask/contracts'
import { createApiApp, type ApiBackgroundGate } from '../index'

export interface ApiTestContext {
  core: FlowTaskCore
  app: FastifyInstance
  dir: string
  token: string
  auth: Record<string, string>
  cleanup: () => Promise<void>
}

export function createApiContext(
  options: { version?: string; backgroundGate?: ApiBackgroundGate } = {}
): ApiTestContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-api-test-'))
  const core = createCore({ dataDir: dir })
  const app = createApiApp({
    core,
    configStore: core.configStore,
    version: options.version,
    ...(options.backgroundGate ? { backgroundGate: options.backgroundGate } : {})
  })
  const token = core.configStore.get().apiToken
  const auth = { authorization: `Bearer ${token}`, 'x-flowtask-client': 'api-test' }
  return {
    core,
    app,
    dir,
    token,
    auth,
    cleanup: async () => {
      await app.close()
      core.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}

export const ui = (): WriteContext => ({ source: 'ui', actor: 'test-user' })
