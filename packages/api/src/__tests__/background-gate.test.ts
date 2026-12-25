import { afterEach, describe, expect, it } from 'vitest'
import { createApiContext, type ApiTestContext } from './helpers'

const contexts: ApiTestContext[] = []

async function waitFor(check: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()?.cleanup()
})

describe('API 后台门控', () => {
  it('API 请求进入后台门控，/health 不进入门控；响应完成时 release 被调用', async () => {
    const pending: Array<{
      label: string
      signal?: AbortSignal
      open: () => void
    }> = []
    let released = 0
    const context = createApiContext({
      backgroundGate: {
        acquire: (label, signal) =>
          new Promise<() => void>((resolve) => {
            pending.push({
              label,
              signal,
              open: () => resolve(() => {
                released += 1
              })
            })
          })
      }
    })
    contexts.push(context)

    const apiRequest = context.app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: context.auth
    })
    await waitFor(() => pending.length === 1)
    expect(pending[0]?.label).toBe('GET /api/tasks')
    expect(pending[0]?.signal?.aborted).toBe(false)

    const health = await context.app.inject({ method: 'GET', url: '/health' })
    expect(health.statusCode).toBe(200)
    expect(pending).toHaveLength(1)

    pending[0]!.open()
    const response = await apiRequest
    expect(response.statusCode).toBe(200)
    await waitFor(() => released === 1)
    expect(released).toBe(1)
  })
})
