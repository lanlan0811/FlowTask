import { afterEach, describe, expect, it } from 'vitest'
import { createApiContext, type ApiTestContext } from './helpers'

const contexts: ApiTestContext[] = []

function setup(): ApiTestContext {
  const context = createApiContext()
  contexts.push(context)
  return context
}

afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()?.cleanup()
})

describe('REST 鉴权、校验与错误映射', () => {
  it('/health 使用启动时传入的应用版本', async () => {
    const context = createApiContext({ version: '9.9.9-test' })
    contexts.push(context)
    const response = await context.app.inject({ method: 'GET', url: '/health' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ name: 'FlowTask', version: '9.9.9-test' })
  })

  it('/health 免鉴权，其他 /api 与 /mcp 需要 Bearer 或 x-flowtask-token', async () => {
    const { app, auth, token, core } = setup()
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
    for (const request of [
      { method: 'GET' as const, url: '/api/tasks' },
      { method: 'POST' as const, url: '/mcp', payload: {} },
      { method: 'POST' as const, url: '/api/tasks', payload: { title: 'x' } }
    ]) {
      const response = await app.inject(request)
      expect(response.statusCode).toBe(401)
      expect(response.json().error.code).toBe('UNAUTHORIZED')
    }
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/tasks',
          headers: { authorization: 'Bearer wrong' }
        })
      ).statusCode
    ).toBe(401)
    expect(
      (await app.inject({ method: 'GET', url: '/api/tasks', headers: { authorization: `Bearer ${token}` } }))
        .statusCode
    ).toBe(200)
    expect(
      (await app.inject({ method: 'GET', url: '/api/tasks', headers: { 'x-flowtask-token': token } }))
        .statusCode
    ).toBe(200)

    // 轮换令牌后旧令牌立即失效
    const oldToken = token
    const newToken = core.configStore.rotateToken().apiToken
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/tasks',
          headers: { authorization: `Bearer ${oldToken}` }
        })
      ).statusCode
    ).toBe(401)
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/tasks',
          headers: { authorization: `Bearer ${newToken}`, 'x-flowtask-client': 'api-test' }
        })
      ).statusCode
    ).toBe(200)
    void auth
  })

  it('校验失败、资源不存在、状态冲突与人工验收禁止使用统一错误格式', async () => {
    const { app, auth } = setup()
    let response = await app.inject({ method: 'POST', url: '/api/tasks', headers: auth, payload: {} })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('VALIDATION_FAILED')
    expect(response.json().error.details).toBeTruthy()

    const missing = await app.inject({
      method: 'GET',
      url: '/api/tasks/00000000-0000-4000-8000-000000000000',
      headers: auth
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('NOT_FOUND')

    const created = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: auth,
      payload: {
        title: '需要人工验收',
        acceptanceCriteria: [{ content: '人工检查', requireManualReview: true }]
      }
    })
    const task = created.json()
    response = await app.inject({
      method: 'PATCH',
      url: `/api/tasks/${task.id}`,
      headers: auth,
      payload: { status: 'completed' }
    })
    expect(response.statusCode).toBe(409)
    expect(response.json().error.code).toBe('STATE_CONFLICT')

    const detail = await app.inject({ method: 'GET', url: `/api/tasks/${task.id}`, headers: auth })
    const criterionId = detail.json().criteria[0].id
    response = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/acceptance`,
      headers: auth,
      payload: {
        passed: true,
        mode: 'user_manual',
        criteriaResults: [{ criterionId, result: 'passed' }]
      }
    })
    expect(response.statusCode).toBe(403)
    expect(response.json().error.code).toBe('MANUAL_REVIEW_FORBIDDEN')

    const notFound = await app.inject({ method: 'GET', url: '/api/not-exists', headers: auth })
    expect(notFound.statusCode).toBe(404)
    expect(notFound.json().error.code).toBe('NOT_FOUND')
  })

  it('请求体超过上限时返回 BODY_TOO_LARGE', async () => {
    const { app, auth } = setup()
    const response = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'large', description: 'x'.repeat(1_200_000) })
    })
    expect(response.statusCode).toBe(413)
    expect(response.json().error.code).toBe('BODY_TOO_LARGE')
  })
})

describe('头脑风暴整条软删除的 REST/MCP 边界', () => {
  it('已删除风暴不再可读，MCP 工具仍固定 8 个且没有删除工具', async () => {
    const { app, auth, core, token } = setup()
    const detail = core.brainstorms.create(
      { title: 'REST 待删风暴', seedIdea: '种子' },
      { source: 'ui', actor: 'api-test' }
    )
    const id = detail.brainstorm.id
    core.brainstorms.deleteStorm(
      { brainstormId: id, expectedRevision: detail.brainstorm.revision },
      { source: 'ui', actor: 'api-test' }
    )
    const response = await app.inject({
      method: 'GET',
      url: `/api/brainstorms/${id}`,
      headers: { authorization: `Bearer ${token}` }
    })
    expect(response.statusCode).toBe(404)
    const tools = await app.inject({ method: 'GET', url: '/api/mcp/tools', headers: auth })
    const names = (tools.json().tools as Array<{ name: string }>).map((tool) => tool.name)
    expect(names).toHaveLength(8)
    expect(names).not.toContain('delete_brainstorm')
  })
})

describe('REST 任务闭环、分页与调用日志', () => {
  it('任务 CRUD、游标分页与级联删除', async () => {
    const { app, auth } = setup()
    const titles = ['一', '二', '三']
    const ids: string[] = []
    for (const title of titles) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: auth,
        payload: { title }
      })
      expect(response.statusCode).toBe(200)
      ids.push(response.json().id)
    }
    const page1 = await app.inject({ method: 'GET', url: '/api/tasks?limit=2', headers: auth })
    expect(page1.statusCode).toBe(200)
    expect(page1.json().items).toHaveLength(2)
    expect(page1.json().nextCursor).toBeTruthy()
    const page2 = await app.inject({
      method: 'GET',
      url: `/api/tasks?limit=2&cursor=${encodeURIComponent(page1.json().nextCursor)}`,
      headers: auth
    })
    expect(page2.json().items).toHaveLength(1)
    expect(page2.json().nextCursor).toBeNull()
    const allIds = [...page1.json().items, ...page2.json().items].map((task: { id: string }) => task.id)
    expect(new Set(allIds)).toEqual(new Set(ids))

    const child = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: auth,
      payload: { title: '子任务', parentId: ids[0] }
    })
    expect(child.statusCode).toBe(200)
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/tasks/${ids[0]}`,
          headers: auth
        })
      ).statusCode
    ).toBe(409)
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/tasks/${ids[0]}?cascade=true`,
      headers: auth
    })
    expect(deleted.statusCode).toBe(200)
    expect(deleted.json().deletedTaskIds).toHaveLength(2)
  })

  it('通过 REST 完成任务→失败验收→问题闭环→重新验收', async () => {
    const { app, auth } = setup()
    const created = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: auth,
      payload: { title: '闭环任务', acceptanceCriteria: [{ content: '标准一' }] }
    })
    const task = created.json()
    const detail = (await app.inject({ method: 'GET', url: `/api/tasks/${task.id}`, headers: auth })).json()
    const criterionId = detail.criteria[0].id
    const failed = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/acceptance`,
      headers: auth,
      payload: {
        passed: false,
        mode: 'ai_self',
        notes: '未通过',
        criteriaResults: [{ criterionId, result: 'rejected' }]
      }
    })
    expect(failed.statusCode).toBe(200)
    expect(failed.json().task.status).toBe('in_progress')
    expect(failed.json().issues).toHaveLength(1)
    const issue = failed.json().issues[0]
    const issueCriterionId = issue.criteria[0].id
    const verified = await app.inject({
      method: 'POST',
      url: `/api/issues/${issue.id}/verify`,
      headers: auth,
      payload: {
        passed: true,
        mode: 'ai_self',
        results: [{ criterionId: issueCriterionId, result: 'passed' }]
      }
    })
    expect(verified.statusCode).toBe(200)
    expect(verified.json().status).toBe('resolved')
    const passed = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/acceptance`,
      headers: auth,
      payload: {
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId, result: 'passed' }]
      }
    })
    expect(passed.statusCode).toBe(200)
    expect(passed.json().task.status).toBe('completed')

    const submissions = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/acceptance-submissions?limit=10`,
      headers: auth
    })
    expect(submissions.statusCode).toBe(200)
    expect(submissions.json().items).toHaveLength(2)
    const issues = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/issues?status=resolved`,
      headers: auth
    })
    expect(issues.json().items).toHaveLength(1)
    const tree = await app.inject({ method: 'GET', url: '/api/tasks/tree', headers: auth })
    expect(tree.json()[0].title).toBe('闭环任务')
  })

  it('REST 与 MCP 桥调用都会写入外部调用日志', async () => {
    const { app, auth } = setup()
    await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { ...auth, 'x-flowtask-client': 'rest-client-a' },
      payload: { title: '日志任务' }
    })
    const toolsResponse = await app.inject({ method: 'GET', url: '/api/mcp/tools', headers: auth })
    expect(toolsResponse.json().tools).toHaveLength(8)
    const call = await app.inject({
      method: 'POST',
      url: '/api/mcp/call',
      headers: { ...auth, 'x-flowtask-client': 'bridge-client' },
      payload: { name: 'get_next_task', arguments: {} }
    })
    expect(call.statusCode).toBe(200)
    expect(call.json().isError).not.toBe(true)

    const logs = (
      await app.inject({
        method: 'GET',
        url: '/api/logs/integrations?limit=20',
        headers: auth
      })
    ).json()
    expect(logs.items.some((log: { kind: string }) => log.kind === 'rest')).toBe(true)
    const mcpLog = logs.items.find((log: { kind: string; toolOrRoute: string }) => log.kind === 'mcp' && log.toolOrRoute === 'get_next_task')
    expect(mcpLog).toBeTruthy()
    expect(mcpLog.client).toBe('bridge-client')
    expect(mcpLog.ok).toBe(true)

    const audit = (
      await app.inject({ method: 'GET', url: '/api/logs/audit?entityType=task&limit=5', headers: auth })
    ).json()
    expect(audit.items.length).toBeGreaterThan(0)
  })
})
