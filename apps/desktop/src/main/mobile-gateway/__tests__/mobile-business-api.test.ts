import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { DELIVERY_BASE_CHECKS } from '@flowtask/contracts'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import {
  MOBILE_CAPABILITIES,
  MOBILE_ROUTES,
  getMobileContractValidator,
  type MobileCapability,
  type MobileTaskPage,
  type MobileTaskSummary
} from '@flowtask/mobile-contracts'
import { createMobileCoreClient } from '../../mobile-core-adapter'
import { MobileDeviceAccessService } from '../access'
import {
  MobileCoreUnavailableError,
  type MobileCoreClient
} from '../core-client'
import { MobileDeviceStore } from '../device-store'
import { MobileGatewayLogger } from '../logger'
import { registerMobileApiRoutes } from '../mobile-api'
import { MobilePairingService } from '../pairing'

const cleanups: Array<() => Promise<void> | void> = []
const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}
const DEVICE = { name: 'Vivo Y37', platform: 'android' as const, appVersion: '1.0.0' }
const CHALLENGE_INPUT = { host: '192.168.1.20', port: 47443 }
const CLIENT_IP = '192.168.1.50'
const UI_WC = { source: 'ui' as const, actor: 'gateway-test' }
const FCVM_WC = { source: 'fcvm' as const, actor: 'gateway-test' }
const READ_CAPABILITIES: MobileCapability[] = [
  'dashboard:read',
  'activity:read',
  'tasks:read',
  'issues:read',
  'evidence:read',
  'runs:read',
  'gates:read',
  'audit:read'
]

interface Harness {
  app: FastifyInstance
  core: FlowTaskCore
  access: MobileDeviceAccessService
  pairing: MobilePairingService
  clock: { current: Date }
  logs: string[]
  routes: Array<{ method: string; url: string }>
  pair(permissions?: string[]): Promise<{ token: string; deviceId: string; deviceName: string }>
  inject(
    method: string,
    url: string,
    token?: string,
    payload?: unknown,
    headers?: Record<string, string>
  ): Promise<{
    statusCode: number
    headers: Record<string, unknown>
    body: string
    json<T = unknown>(): T
  }>
}

interface HarnessOptions {
  withCore?: boolean
  coreTimeoutMs?: number
  rateLimit?: { maxRequests?: number; windowMs?: number }
  wrapCore?: (base: MobileCoreClient) => MobileCoreClient
}

async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-business-'))
  const securityDir = path.join(rootDir, 'security')
  const dataDir = path.join(rootDir, 'data')
  const workspaceDir = path.join(rootDir, 'workspace')
  fs.mkdirSync(securityDir, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(path.join(workspaceDir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(workspaceDir, 'src', 'a.txt'), 'v1', 'utf8')
  const clock = { current: new Date('2026-12-28T10:00:00.000Z') }
  const now = () => clock.current
  const core = createCore({ dataDir, now })
  const logs: string[] = []
  const logger = new MobileGatewayLogger({ sink: (line) => logs.push(line), now })
  const store = new MobileDeviceStore({ securityDir })
  const access = new MobileDeviceAccessService({ store, now, logger })
  const pairing = new MobilePairingService({
    deviceStore: store,
    getIdentity: async () => IDENTITY,
    now,
    logger
  })
  const baseCore = createMobileCoreClient(core)
  const effectiveCore = options.wrapCore ? options.wrapCore(baseCore) : baseCore
  const app: FastifyInstance = Fastify({ logger: false, bodyLimit: 256 * 1024 })
  const routes: Array<{ method: string; url: string }> = []
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method]
    for (const method of methods) {
      if (method !== 'HEAD') routes.push({ method, url: route.url })
    }
  })
  registerMobileApiRoutes(app, {
    pairing,
    access,
    getIdentity: async () => IDENTITY,
    desktopVersion: '2.6.6',
    serverName: 'FlowTask Test',
    logger,
    now,
    rateLimit: options.rateLimit ?? { maxRequests: 1000, windowMs: 60_000 },
    ...(options.coreTimeoutMs === undefined ? {} : { coreTimeoutMs: options.coreTimeoutMs }),
    ...(options.withCore === false ? {} : { core: effectiveCore })
  })
  await app.ready()
  cleanups.push(async () => {
    await app.close()
    access.shutdown()
    core.close()
    fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  const pair: Harness['pair'] = async (permissions = []) => {
    const challenge = await pairing.createChallenge(CHALLENGE_INPUT)
    const request = await pairing.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    })
    await pairing.approveRequest(request.requestId, { permissions })
    const claimed = await pairing.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('pairing did not issue a token')
    return {
      token: claimed.token,
      deviceId: claimed.deviceId,
      deviceName: claimed.device.name
    }
  }
  const inject: Harness['inject'] = (method, url, token, payload, headers = {}) =>
    app.inject({
      method: method as 'GET' | 'POST' | 'PATCH' | 'DELETE',
      url,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) })
    })
  return { app, core, access, pairing, clock, logs, routes, pair, inject }
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()?.()
    } catch {
      // 清理尽力而为
    }
  }
})

function expectContract(name: string, value: unknown): void {
  const validator = getMobileContractValidator(name)
  expect(validator, name).not.toBeNull()
  const result = validator!(value)
  expect(result.ok, `${name}: ${JSON.stringify(result)}`).toBe(true)
}

function errorOf(response: { json(): unknown }): {
  code: string
  message: string
  requestId: string
  details?: Record<string, unknown>
} {
  return (response.json() as { error: { code: string; message: string; requestId: string; details?: Record<string, unknown> } }).error
}

interface Seed {
  rootId: string
  issueId: string
  sessionId: string
  runId: string
  auditId: string
}

function seedReadData(core: FlowTaskCore): Seed {
  const root = core.tasks.create(
    {
      title: '网关根任务',
      description: '用于移动查询集成测试',
      acceptanceCriteria: [{ content: '交付验收标准' }]
    },
    UI_WC
  )
  const criterion = core.tasks.detail(root.id).criteria[0]!
  core.evidence.add(
    { taskId: root.id, criterionId: criterion.id, kind: 'note', title: '验收证据', content: '已验证' },
    UI_WC
  )
  core.acceptance.submit(
    {
      taskId: root.id,
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
    },
    UI_WC
  )
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-gate-ws-'))
  fs.writeFileSync(path.join(workspaceRoot, 'a.txt'), 'v1', 'utf8')
  cleanups.push(() => {
    try {
      fs.chmodSync(path.join(workspaceRoot, 'a.txt'), 0o666)
    } catch {
      // 清理时忽略
    }
    fs.rmSync(workspaceRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  core.deliveryGate.savePolicy(
    {
      rootTaskId: root.id,
      profile: 'development',
      enforced: true,
      requiredChecks: [...DELIVERY_BASE_CHECKS],
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    },
    UI_WC
  )
  const run = core.deliveryGate.getOverview(root.id).currentRun
  if (!run) throw new Error('seed did not create a delivery gate run')
  core.tasks.create({ title: '子任务', parentId: root.id }, UI_WC)
  const issue = core.issues.create({ taskId: root.id, title: '集成问题', criteria: ['问题标准'] }, UI_WC)
  const sessionRoot = core.tasks.create({ title: '运行根任务', description: '只读运行' }, UI_WC)
  const session = core.cognitive.createSession({ rootTaskId: sessionRoot.id }, FCVM_WC)
  const audit = core.logs.audit({ entityType: 'task', limit: 1 }).items[0]
  if (!audit) throw new Error('seed did not create audit data')
  return {
    rootId: root.id,
    issueId: issue.id,
    sessionId: session.session.id,
    runId: run.id,
    auditId: audit.id
  }
}

const BUSINESS_CAPABILITY_IDS: readonly string[] = [
  'device:read',
  'device:revoke-self'
]

function concreteRoutePath(template: string, seed: Seed): string {
  return template
    .replace('{id}/delivery-gate', `${seed.rootId}/delivery-gate`)
    .replace('{id}/progress', `${seed.rootId}/progress`)
    .replace('{id}/evidence', `${seed.rootId}/evidence`)
    .replace('{id}/git-commits', `${seed.rootId}/git-commits`)
    .replace('{id}/cycles', `${seed.sessionId}/cycles`)
    .replace('/tasks/{id}', `/tasks/${seed.rootId}`)
    .replace('/issues/{id}', `/issues/${seed.issueId}`)
    .replace('/cognitive/sessions/{id}', `/cognitive/sessions/${seed.sessionId}`)
    .replace('/delivery-gates/runs/{runId}', `/delivery-gates/runs/${seed.runId}`)
    .replace('/audit/{id}', `/audit/${seed.auditId}`)
}

describe('M2-04 Gateway /mobile/v1 全量业务路由', () => {
  it('全部只读业务路由经 Core mobile 门面返回冻结 DTO 与 requestId', async () => {
    const harness = await createHarness()
    const seed = seedReadData(harness.core)
    const { token } = await harness.pair(MOBILE_CAPABILITIES.filter((capability) => capability !== 'device:revoke-self'))
    const reads = [
      ['/mobile/v1/dashboard', 'dashboard'],
      ['/mobile/v1/dashboard/attention?limit=20', 'attentionPage'],
      ['/mobile/v1/activity?limit=20', 'activityPage'],
      ['/mobile/v1/tasks?limit=20', 'taskPage'],
      ['/mobile/v1/tasks/tree?maxDepth=3', 'taskTree'],
      [`/mobile/v1/tasks/${seed.rootId}`, 'taskDetail'],
      [`/mobile/v1/issues?taskId=${seed.rootId}&limit=20`, 'issuePage'],
      [`/mobile/v1/issues/${seed.issueId}`, 'issueDetail'],
      [`/mobile/v1/tasks/${seed.rootId}/evidence?limit=20`, 'evidencePage'],
      [`/mobile/v1/tasks/${seed.rootId}/git-commits?limit=50`, 'gitCommits'],
      ['/mobile/v1/cognitive/sessions?limit=20', 'cognitiveSessionPage'],
      [`/mobile/v1/cognitive/sessions/${seed.sessionId}`, 'cognitiveSessionDetail'],
      [`/mobile/v1/cognitive/sessions/${seed.sessionId}/cycles?limit=20`, 'cognitiveCyclePage'],
      [`/mobile/v1/tasks/${seed.rootId}/delivery-gate`, 'gateOverview'],
      [`/mobile/v1/tasks/${seed.rootId}/delivery-gate/runs?limit=20`, 'gateRuns'],
      [`/mobile/v1/delivery-gates/runs/${seed.runId}`, 'gateRunDetail'],
      ['/mobile/v1/audit?limit=20', 'auditPage'],
      [`/mobile/v1/audit/${seed.auditId}`, 'auditItem'],
      ['/mobile/v1/connection', 'connection'],
      ['/mobile/v1/device', 'device']
    ] as const
    for (const [url, validatorName] of reads) {
      const response = await harness.inject('GET', url, token)
      expect(response.statusCode, url).toBe(200)
      expect(String(response.headers['x-request-id'])).toMatch(/^req_/)
      expect(response.headers['content-type']).toContain('application/json')
      expectContract(validatorName, response.json())
    }
  })

  it('冻结路由表全部注册，全部设备端点缺凭证即 401，未映射的项目/Agent/验证/文件证据/控制端点不存在', async () => {
    const harness = await createHarness()
    const seed = seedReadData(harness.core)
    expect(MOBILE_ROUTES).toHaveLength(28)
    for (const route of MOBILE_ROUTES) {
      const fastifyUrl = '/mobile/v1' + route.path.replace(/\{([^}]+)\}/g, ':$1')
      expect(
        harness.app.hasRoute({ method: route.method, url: fastifyUrl }),
        `${route.method} ${route.path}`
      ).toBe(true)
    }
    const actualRoutes = harness.routes
      .map((route) => `${route.method} ${route.url}`)
      .sort()
    const expectedRoutes = MOBILE_ROUTES.map(
      (route) => `${route.method} /mobile/v1${route.path.replace(/\{([^}]+)\}/g, ':$1')}`
    ).sort()
    expect(actualRoutes).toEqual(expectedRoutes)
    expect(actualRoutes).toHaveLength(28)

    const deviceRoutes = MOBILE_ROUTES.filter((route) => route.auth === 'device')
    expect(deviceRoutes).toHaveLength(26)
    for (const route of deviceRoutes) {
      const url = '/mobile/v1' + concreteRoutePath(route.path, seed)
      const response = await harness.inject(
        route.method,
        url,
        undefined,
        route.method === 'GET' || route.method === 'DELETE' ? undefined : {}
      )
      expect(response.statusCode, `${route.method} ${route.path}`).toBe(401)
      expect(errorOf(response).code).toBe('UNAUTHENTICATED')
    }

    const unsupported: Array<[string, string]> = [
      ['GET', '/mobile/v1/projects'],
      ['GET', '/mobile/v1/agents'],
      ['POST', `/mobile/v1/issues/${seed.issueId}/verify`],
      ['PATCH', `/mobile/v1/issues/${seed.issueId}`],
      ['POST', `/mobile/v1/tasks/${seed.rootId}/evidence/files`],
      ['POST', `/mobile/v1/tasks/${seed.rootId}/delivery-gate/run`],
      ['POST', `/mobile/v1/cognitive/sessions/${seed.sessionId}/control`]
    ]
    for (const [method, url] of unsupported) {
      const response = await harness.inject(method, url, undefined, method === 'GET' ? undefined : {})
      expect(response.statusCode, `${method} ${url}`).toBe(404)
      expect(errorOf(response).code).toBe('NOT_FOUND')
    }
  })

  it('权限默认拒绝且读写/敏感只读分开；撤销设备立即拒绝业务路由', async () => {
    const harness = await createHarness()
    const seed = seedReadData(harness.core)
    const noBusiness = await harness.pair([])
    const readOnly = await harness.pair(READ_CAPABILITIES)
    const businessRoutes = MOBILE_ROUTES.filter(
      (route) =>
        route.auth === 'device' &&
        route.capability !== null &&
        !BUSINESS_CAPABILITY_IDS.includes(route.capability)
    )
    expect(businessRoutes).toHaveLength(23)

    for (const route of businessRoutes) {
      const url = concreteRoutePath(route.path, seed)
      const response = await harness.inject(
        route.method,
        `/mobile/v1${url}`,
        noBusiness.token,
        route.method === 'GET' ? undefined : {}
      )
      expect(response.statusCode, `${route.method} ${url}`).toBe(403)
      expect(errorOf(response).code).toBe('INSUFFICIENT_PERMISSION')
      expect(String(response.headers['x-request-id'])).toBe(errorOf(response).requestId)
    }

    const connection = await harness.inject('GET', '/mobile/v1/connection', readOnly.token)
    expect(connection.statusCode).toBe(200)
    const capabilities = (connection.json() as { capabilities: string[] }).capabilities
    expect(capabilities).toEqual(
      MOBILE_CAPABILITIES.filter(
        (capability) =>
          capability === 'device:read' ||
          capability === 'device:revoke-self' ||
          READ_CAPABILITIES.includes(capability)
      )
    )

    for (const route of businessRoutes.filter((item) => item.method === 'GET')) {
      const url = concreteRoutePath(route.path, seed)
      const response = await harness.inject('GET', `/mobile/v1${url}`, readOnly.token)
      expect(response.statusCode, `GET ${url}`).toBe(200)
    }
    for (const route of businessRoutes.filter((item) => item.method !== 'GET')) {
      const response = await harness.inject(
        route.method,
        `/mobile/v1${concreteRoutePath(route.path, seed)}`,
        readOnly.token,
        {}
      )
      expect(response.statusCode, `${route.method} ${route.path}`).toBe(403)
      expect(errorOf(response).code).toBe('INSUFFICIENT_PERMISSION')
    }

    const unauth = await harness.inject('GET', '/mobile/v1/dashboard')
    expect(unauth.statusCode).toBe(401)
    expect(errorOf(unauth).code).toBe('UNAUTHENTICATED')

    await harness.access.revokeDevice(readOnly.deviceId)
    const revoked = await harness.inject('GET', '/mobile/v1/dashboard', readOnly.token)
    expect(revoked.statusCode).toBe(401)
    expect(errorOf(revoked).code).toBe('DEVICE_REVOKED')
  })

  it('写路由严格校验并经 Core 完成幂等、修订冲突、来源审计和只读边界', async () => {
    const harness = await createHarness()
    const device = await harness.pair([
      'tasks:read',
      'tasks:create',
      'tasks:update',
      'tasks:progress',
      'issues:create',
      'issues:read',
      'evidence:create',
      'evidence:read'
    ])
    const auth = device.token
    const key = 'gw-create-task-0001'
    const taskBody = {
      title: '网关创建任务',
      description: '通过移动 REST 创建',
      priority: 'high',
      tags: ['gateway'],
      parentId: null
    }
    const missingKey = await harness.inject('POST', '/mobile/v1/tasks', auth, taskBody)
    expect(missingKey.statusCode).toBe(400)
    expect(errorOf(missingKey).code).toBe('VALIDATION_ERROR')
    expect(errorOf(missingKey).message).not.toContain('Idempotency')

    const forbiddenFields = await harness.inject('POST', '/mobile/v1/tasks', auth, {
      ...taskBody,
      source: 'ui',
      actor: 'forged',
      deviceId: device.deviceId
    }, { 'idempotency-key': key })
    expect(forbiddenFields.statusCode).toBe(400)
    expect(errorOf(forbiddenFields).code).toBe('VALIDATION_ERROR')

    const created = await harness.inject('POST', '/mobile/v1/tasks', auth, taskBody, {
      'idempotency-key': key
    })
    expect(created.statusCode).toBe(201)
    expect(created.headers['idempotency-replayed']).toBeUndefined()
    const createdBody = created.json() as MobileTaskSummary
    expectContract('taskSummary', createdBody)
    expect(createdBody).toMatchObject({ title: '网关创建任务', revision: 1, parentId: null })
    const replay = await harness.inject('POST', '/mobile/v1/tasks', auth, taskBody, {
      'idempotency-key': key
    })
    expect(replay.statusCode).toBe(201)
    expect(replay.headers['idempotency-replayed']).toBe('true')
    expect(replay.json()).toEqual(createdBody)
    expect(harness.core.tasks.list().items).toHaveLength(1)
    const conflictKey = await harness.inject('POST', '/mobile/v1/tasks', auth, {
      ...taskBody,
      title: '另一个标题'
    }, { 'idempotency-key': key })
    expect(conflictKey.statusCode).toBe(409)
    expect(errorOf(conflictKey).code).toBe('IDEMPOTENCY_CONFLICT')
    expect(harness.core.tasks.list().items).toHaveLength(1)

    const patched = await harness.inject(
      'PATCH',
      `/mobile/v1/tasks/${createdBody.id}`,
      auth,
      { expectedRevision: 1, title: '网关更新任务', status: 'in_progress' }
    )
    expect(patched.statusCode).toBe(200)
    const patchedBody = patched.json() as MobileTaskSummary
    expectContract('taskSummary', patchedBody)
    expect(patchedBody).toMatchObject({ title: '网关更新任务', status: 'in_progress', revision: 2 })
    expect(
      errorOf(
        await harness.inject('PATCH', `/mobile/v1/tasks/${createdBody.id}`, auth, {
          expectedRevision: 1,
          title: '过期修订'
        })
      )
    ).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 2 } })
    expect(
      (await harness.inject('PATCH', `/mobile/v1/tasks/${createdBody.id}`, auth, {
        expectedRevision: 2,
        acceptance: { passed: true }
      })).statusCode
    ).toBe(400)
    expect(
      (await harness.inject('PATCH', `/mobile/v1/tasks/${createdBody.id}`, auth, {
        title: '缺少修订号'
      })).statusCode
    ).toBe(400)

    const progressKey = 'gw-progress-000001'
    const progressBody = { expectedRevision: 2, percent: 30, note: '网关进度' }
    const progressed = await harness.inject(
      'POST',
      `/mobile/v1/tasks/${createdBody.id}/progress`,
      auth,
      progressBody,
      { 'idempotency-key': progressKey }
    )
    expect(progressed.statusCode).toBe(200)
    expect(progressed.json()).toMatchObject({ revision: 3, progressPercent: 30 })
    const progressReplay = await harness.inject(
      'POST',
      `/mobile/v1/tasks/${createdBody.id}/progress`,
      auth,
      progressBody,
      { 'idempotency-key': progressKey }
    )
    expect(progressReplay.statusCode).toBe(200)
    expect(progressReplay.headers['idempotency-replayed']).toBe('true')
    expect(progressReplay.json()).toEqual(progressed.json())

    const issueKey = 'gw-issue-create-0001'
    const issueBody = {
      taskId: createdBody.id,
      expectedTaskRevision: 3,
      title: '网关问题',
      severity: 'normal'
    }
    const issue = await harness.inject('POST', '/mobile/v1/issues', auth, issueBody, {
      'idempotency-key': issueKey
    })
    expect(issue.statusCode).toBe(201)
    const issueBodyOut = issue.json() as Record<string, unknown>
    expectContract('issueDetail', issueBodyOut)
    expect(issueBodyOut).toMatchObject({ title: '网关问题', revision: 1, acceptanceMode: 'ai_self' })
    expect(JSON.stringify(issueBodyOut)).not.toContain('issueId')
    const issueReplay = await harness.inject('POST', '/mobile/v1/issues', auth, issueBody, {
      'idempotency-key': issueKey
    })
    expect(issueReplay.statusCode).toBe(201)
    expect(issueReplay.headers['idempotency-replayed']).toBe('true')
    expect(issueReplay.json()).toEqual(issueBodyOut)

    const evidenceKey = 'gw-evidence-00001'
    const evidenceBody = {
      expectedTaskRevision: 3,
      kind: 'note',
      title: '网关证据',
      content: '只经 Core 写入'
    }
    const evidence = await harness.inject(
      'POST',
      `/mobile/v1/tasks/${createdBody.id}/evidence`,
      auth,
      evidenceBody,
      { 'idempotency-key': evidenceKey }
    )
    expect(evidence.statusCode).toBe(201)
    const evidenceOut = evidence.json() as Record<string, unknown>
    expectContract('evidenceItem', evidenceOut)
    expect(evidenceOut).toMatchObject({ title: '网关证据', content: '只经 Core 写入', source: 'mobile' })
    expect(evidenceOut).not.toHaveProperty('artifactId')
    expect(evidenceOut).not.toHaveProperty('artifact')
    const evidenceReplay = await harness.inject(
      'POST',
      `/mobile/v1/tasks/${createdBody.id}/evidence`,
      auth,
      evidenceBody,
      { 'idempotency-key': evidenceKey }
    )
    expect(evidenceReplay.statusCode).toBe(201)
    expect(evidenceReplay.headers['idempotency-replayed']).toBe('true')

    const mobileAudits = harness.core.logs.audit({ source: 'mobile', limit: 50 }).items
    for (const action of ['task.create', 'task.update', 'task.progress', 'issue.create', 'evidence.create']) {
      expect(mobileAudits.some((audit) => audit.action === action), action).toBe(true)
    }
    expect(
      mobileAudits.every(
        (audit) => audit.source === 'mobile' && audit.deviceId === device.deviceId && audit.actor === device.deviceName
      )
    ).toBe(true)
  })

  it('请求/查询/路径/幂等键校验与请求体上限返回脱敏错误', async () => {
    const harness = await createHarness()
    const seed = seedReadData(harness.core)
    const { token } = await harness.pair(['tasks:read', 'tasks:create'])

    const invalidQuery = await harness.inject('GET', '/mobile/v1/tasks?limit=51', token)
    expect(invalidQuery.statusCode).toBe(400)
    expect(errorOf(invalidQuery).code).toBe('VALIDATION_ERROR')
    const unknownQuery = await harness.inject('GET', `/mobile/v1/tasks/${seed.rootId}?limit=20`, token)
    expect(unknownQuery.statusCode).toBe(400)
    expect(errorOf(unknownQuery).code).toBe('VALIDATION_ERROR')
    const badId = await harness.inject('GET', '/mobile/v1/tasks/not-a-uuid', token)
    expect(badId.statusCode).toBe(400)
    expect(errorOf(badId).code).toBe('VALIDATION_ERROR')
    const badKey = await harness.inject('POST', '/mobile/v1/tasks', token, { title: '合法标题' }, {
      'idempotency-key': 'short'
    })
    expect(badKey.statusCode).toBe(400)
    expect(errorOf(badKey).code).toBe('VALIDATION_ERROR')
    const badKeyChars = await harness.inject('POST', '/mobile/v1/tasks', token, { title: '合法标题' }, {
      'idempotency-key': 'bad key with spaces 123'
    })
    expect(badKeyChars.statusCode).toBe(400)
    expect(errorOf(badKeyChars).code).toBe('VALIDATION_ERROR')
    const unknownWriteQuery = await harness.inject(
      'POST',
      '/mobile/v1/tasks?source=ui',
      token,
      { title: '合法标题' },
      { 'idempotency-key': 'gw-query-test-0001' }
    )
    expect(unknownWriteQuery.statusCode).toBe(400)
    expect(errorOf(unknownWriteQuery).code).toBe('VALIDATION_ERROR')
    const malformed = await harness.inject('POST', '/mobile/v1/tasks', token, undefined, {
      'idempotency-key': 'gw-malformed-0001',
      'content-type': 'application/json'
    })
    expect(malformed.statusCode).toBe(400)
    expect(errorOf(malformed).code).toBe('VALIDATION_ERROR')

    const huge = await harness.inject(
      'POST',
      '/mobile/v1/tasks',
      token,
      { title: 'x', padding: 'x'.repeat(300 * 1024) },
      { 'idempotency-key': 'gw-oversize-0001' }
    )
    expect(huge.statusCode).toBe(413)
    expect(errorOf(huge).code).toBe('REQUEST_TOO_LARGE')
    expect(huge.body).not.toContain('padding')
  })

  it('Core 超时/不可用/异常/非法响应均脱敏；写超时返回 RESULT_UNCERTAIN；超大响应 413', async () => {
    const timeoutHarness = await createHarness({
      coreTimeoutMs: 20,
      wrapCore: (base) => ({
        ...base,
        getDashboard: () => new Promise(() => undefined),
        createTask: () => new Promise(() => undefined)
      })
    })
    const timeoutDevice = await timeoutHarness.pair(['dashboard:read', 'tasks:create'])
    const readTimeout = await timeoutHarness.inject(
      'GET',
      '/mobile/v1/dashboard',
      timeoutDevice.token
    )
    expect(readTimeout.statusCode).toBe(503)
    expect(errorOf(readTimeout).code).toBe('HOST_UNAVAILABLE')
    const writeTimeout = await timeoutHarness.inject(
      'POST',
      '/mobile/v1/tasks',
      timeoutDevice.token,
      { title: '超时写入' },
      { 'idempotency-key': 'gw-timeout-write-0001' }
    )
    expect(writeTimeout.statusCode).toBe(504)
    expect(errorOf(writeTimeout).code).toBe('RESULT_UNCERTAIN')

    const errorHarness = await createHarness({
      wrapCore: (base) => ({
        ...base,
        getDashboard: async () => ({ leaked: 'secret-response-field' }) as never,
        listTasks: async () => {
          throw new Error('SQLITE_ERROR: C:\\secret\\flowtask.db stack trace')
        },
        updateTask: async () => {
          throw { code: 'REVISION_CONFLICT', details: { currentRevision: 7, hidden: 'secret-detail' } }
        }
      })
    })
    const errorDevice = await errorHarness.pair([
      'dashboard:read',
      'tasks:read',
      'tasks:update'
    ])
    const invalidResponse = await errorHarness.inject(
      'GET',
      '/mobile/v1/dashboard',
      errorDevice.token
    )
    expect(invalidResponse.statusCode).toBe(500)
    expect(errorOf(invalidResponse).code).toBe('CORE_OPERATION_FAILED')
    expect(invalidResponse.body).not.toContain('secret-response-field')
    expect(invalidResponse.body).not.toContain('leaked')
    const sqlError = await errorHarness.inject('GET', '/mobile/v1/tasks', errorDevice.token)
    expect(sqlError.statusCode).toBe(500)
    expect(errorOf(sqlError).code).toBe('CORE_OPERATION_FAILED')
    expect(sqlError.body).not.toContain('SQLITE')
    expect(sqlError.body).not.toContain('secret')
    expect(sqlError.body).not.toContain('stack')
    expect(String(sqlError.headers['x-request-id'])).toBe(errorOf(sqlError).requestId)
    const revisionError = await errorHarness.inject(
      'PATCH',
      `/mobile/v1/tasks/${'11111111-1111-4111-8111-111111111111'}`,
      errorDevice.token,
      { expectedRevision: 1, title: '更新' }
    )
    expect(revisionError.statusCode).toBe(409)
    expect(errorOf(revisionError)).toMatchObject({
      code: 'REVISION_CONFLICT',
      details: { currentRevision: 7 }
    })
    expect(revisionError.body).not.toContain('secret-detail')

    const unavailableHarness = await createHarness({
      wrapCore: (base) => ({
        ...base,
        getDashboard: async () => {
          throw new MobileCoreUnavailableError()
        }
      })
    })
    const unavailableDevice = await unavailableHarness.pair(['dashboard:read'])
    const unavailable = await unavailableHarness.inject(
      'GET',
      '/mobile/v1/dashboard',
      unavailableDevice.token
    )
    expect(unavailable.statusCode).toBe(503)
    expect(errorOf(unavailable).code).toBe('HOST_UNAVAILABLE')

    const noCoreHarness = await createHarness({ withCore: false })
    const noCoreDevice = await noCoreHarness.pair(['dashboard:read'])
    const noCore = await noCoreHarness.inject('GET', '/mobile/v1/dashboard', noCoreDevice.token)
    expect(noCore.statusCode).toBe(503)
    expect(errorOf(noCore).code).toBe('HOST_UNAVAILABLE')

    const oversizedHarness = await createHarness({
      wrapCore: (base) => ({
        ...base,
        listTasks: async () => {
          const baseTask: MobileTaskSummary = {
            id: '22222222-2222-4222-8222-222222222222',
            parentId: null,
            title: '超大响应',
            description: '字'.repeat(20000),
            status: 'pending',
            priority: 'medium',
            dueAt: null,
            blockDeep: false,
            position: 0,
            tags: [],
            startedAt: null,
            completedAt: null,
            progressPercent: null,
            progressNote: null,
            progressUpdatedAt: null,
            createdAt: '2026-12-28T10:00:00.000Z',
            updatedAt: '2026-12-28T10:00:00.000Z',
            revision: 1
          }
          const page: MobileTaskPage = {
            items: Array.from({ length: 50 }, (_item, index) => ({
              ...baseTask,
              id: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000000`
            })),
            nextCursor: null
          }
          return page
        }
      })
    })
    const oversizedDevice = await oversizedHarness.pair(['tasks:read'])
    const oversized = await oversizedHarness.inject(
      'GET',
      '/mobile/v1/tasks?limit=50',
      oversizedDevice.token
    )
    expect(oversized.statusCode).toBe(413)
    expect(errorOf(oversized).code).toBe('RESPONSE_TOO_LARGE')
    expect(oversized.body).not.toContain('字字字')
  })

  it('认证业务路由按设备/IP 限流，429 带 Retry-After 且窗口过后恢复', async () => {
    const harness = await createHarness({
      rateLimit: { maxRequests: 2, windowMs: 1000 }
    })
    const { token } = await harness.pair(['dashboard:read'])
    expect((await harness.inject('GET', '/mobile/v1/dashboard', token)).statusCode).toBe(200)
    expect((await harness.inject('GET', '/mobile/v1/dashboard', token)).statusCode).toBe(200)
    const limited = await harness.inject('GET', '/mobile/v1/dashboard', token)
    expect(limited.statusCode).toBe(429)
    expect(errorOf(limited).code).toBe('RATE_LIMITED')
    const retryAfter = Number(limited.headers['retry-after'])
    expect(Number.isInteger(retryAfter)).toBe(true)
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    expect(errorOf(limited)).not.toHaveProperty('retryAfterSeconds')
    const rateLimitedLogs = harness.logs
      .map((line) => JSON.parse(line) as { event: string; result?: string })
      .filter((entry) => entry.event === 'gateway.rate_limited')
    expect(rateLimitedLogs).toHaveLength(1)
    expect(rateLimitedLogs[0]).toMatchObject({ result: 'denied' })
    expect(harness.logs.join('\n')).not.toContain(token)
    harness.clock.current = new Date(harness.clock.current.getTime() + 1500)
    expect((await harness.inject('GET', '/mobile/v1/dashboard', token)).statusCode).toBe(200)
  })
})
