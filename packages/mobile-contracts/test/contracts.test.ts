import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as canonical from '../src/index'
import * as mobileMirror from '../../../apps/mobile/contracts/mobile-contracts'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(packageRoot, '..', '..')
const samplesDir = path.join(packageRoot, 'samples', 'v1')
type ContractModule = typeof canonical
interface SampleCase {
  validator: string
  name: string
  value: unknown
  expectedIssueCode?: string
  expectedIssuePath?: string
}
interface SampleFile {
  contractVersion: number
  apiVersion: number
  cases: SampleCase[]
}
function readSamples(name: string): SampleFile {
  return JSON.parse(fs.readFileSync(path.join(samplesDir, `${name}.json`), 'utf8')) as SampleFile
}
function validatorOf(
  contractModule: ContractModule,
  name: string
): ((value: unknown) => unknown) | undefined {
  const validators = contractModule.MOBILE_CONTRACT_VALIDATORS as unknown as Record<
    string,
    (value: unknown) => unknown
  >
  return validators[name]
}

describe('@flowtask/mobile-contracts 桌面与移动端共享契约', () => {
  it('桌面包与 uni-app x 镜像逐字节一致，且源文件无运行时导入', () => {
    const source = fs.readFileSync(path.join(packageRoot, 'src', 'index.ts'), 'utf8').replace(/\r\n/g, '\n')
    const mirror = fs.readFileSync(
      path.join(repoRoot, 'apps', 'mobile', 'contracts', 'mobile-contracts.ts'),
      'utf8'
    ).replace(/\r\n/g, '\n')
    expect(mirror).toBe(source)
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\brequire\s*\(/)
    expect(source).not.toContain('process.')
    expect(source).not.toContain('Buffer')
  })

  it('共享正例全部被契约包与手机端镜像接受，并覆盖每个校验器', () => {
    const positive = readSamples('positive')
    expect(positive.contractVersion).toBe(1)
    expect(positive.apiVersion).toBe(canonical.MOBILE_API_VERSION)
    const covered = new Set<string>()
    for (const testCase of positive.cases) {
      covered.add(testCase.validator)
      const canonicalValidator = validatorOf(canonical, testCase.validator)
      const mirrorValidator = validatorOf(mobileMirror, testCase.validator)
      expect(canonicalValidator, testCase.validator).toBeTypeOf('function')
      expect(mirrorValidator, testCase.validator).toBeTypeOf('function')
      const desktopResult = canonicalValidator!(testCase.value)
      const mobileResult = mirrorValidator!(testCase.value)
      expect((desktopResult as { ok: boolean }).ok, `${testCase.validator} / ${testCase.name}`).toBe(true)
      expect(mobileResult, `${testCase.validator} / ${testCase.name}`).toEqual(desktopResult)
    }
    expect([...covered].sort()).toEqual(Object.keys(canonical.MOBILE_CONTRACT_VALIDATORS).sort())
  })

  it('共享负例全部被拒绝，错误码/路径一致且不回显被拒绝的原始值', () => {
    const negative = readSamples('negative')
    for (const testCase of negative.cases) {
      const canonicalValidator = validatorOf(canonical, testCase.validator)
      const mirrorValidator = validatorOf(mobileMirror, testCase.validator)
      expect(canonicalValidator, testCase.validator).toBeTypeOf('function')
      expect(mirrorValidator, testCase.validator).toBeTypeOf('function')
      const desktopResult = canonicalValidator!(testCase.value) as
        | { ok: true; value: unknown }
        | { ok: false; issues: canonical.MobileValidationIssue[] }
      const mobileResult = mirrorValidator!(testCase.value) as typeof desktopResult
      expect(desktopResult.ok, `${testCase.validator} / ${testCase.name}`).toBe(false)
      expect(mobileResult, `${testCase.validator} / ${testCase.name}`).toEqual(desktopResult)
      if (desktopResult.ok) continue
      expect(desktopResult.issues.length).toBeGreaterThan(0)
      for (const issue of desktopResult.issues) {
        expect(typeof issue.path).toBe('string')
        expect(issue.message.length).toBeGreaterThan(0)
        // 校验结果不包含原始输入值；即便输入中带有秘密，也不能回显。
        expect(JSON.stringify(desktopResult)).not.toContain('TOP-SECRET-VALUE')
      }
      if (testCase.expectedIssueCode) {
        expect(
          desktopResult.issues.some(
            (issue) =>
              issue.code === testCase.expectedIssueCode &&
              (!testCase.expectedIssuePath || issue.path === testCase.expectedIssuePath)
          ),
          `${testCase.validator} / ${testCase.name} / ${JSON.stringify(desktopResult.issues)}`
        ).toBe(true)
      }
    }
  })

  it('校验失败信息不包含被拒绝的任意原始值', () => {
    const result = canonical.validateMobileCreateTaskRequest({
      title: '合法标题',
      position: 1,
      forgedExtra: 'TOP-SECRET-VALUE'
    })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('TOP-SECRET-VALUE')
    expect(JSON.stringify(result)).not.toContain('合法标题')
  })

  it('幂等键、修订号与协议向量由同一套共享校验逻辑执行', () => {
    const protocol = readSamples('protocol')
    expect(protocol.apiVersion).toBe(canonical.MOBILE_API_VERSION)
    for (const key of protocol.idempotencyKeys.valid) {
      expect(canonical.isValidMobileIdempotencyKey(key), JSON.stringify(key)).toBe(true)
    }
    for (const key of protocol.idempotencyKeys.invalid) {
      expect(canonical.isValidMobileIdempotencyKey(key), JSON.stringify(key)).toBe(false)
    }
    for (const revision of protocol.revisions.valid) {
      expect(canonical.isValidMobileRevision(revision), JSON.stringify(revision)).toBe(true)
    }
    for (const revision of protocol.revisions.invalid) {
      expect(canonical.isValidMobileRevision(revision), JSON.stringify(revision)).toBe(false)
    }
    expect(canonical.MOBILE_LIMITS.pageDefaultLimit).toBe(20)
    expect(canonical.MOBILE_LIMITS.pageMaxLimit).toBe(50)
    expect(canonical.MOBILE_LIMITS.treeDefaultMaxDepth).toBe(3)
    expect(canonical.MOBILE_LIMITS.treeMaxDepth).toBe(10)
    expect(canonical.MOBILE_LIMITS.treeMaxNodes).toBe(500)
    expect(canonical.MOBILE_LIMITS.gitCommitDefaultLimit).toBe(50)
    expect(canonical.MOBILE_LIMITS.gitCommitMaxLimit).toBe(100)
    expect(canonical.MOBILE_LIMITS.idempotencyKeyMinLength).toBe(16)
    expect(canonical.MOBILE_LIMITS.idempotencyKeyMaxLength).toBe(128)
    expect(canonical.MOBILE_LIMITS.idempotencyResultTtlMs).toBe(86_400_000)
    expect(canonical.MOBILE_LIMITS.requestBodyBytes).toBe(262_144)
    expect(canonical.MOBILE_LIMITS.responseBodyBytes).toBe(1_048_576)
  })

  it('端点目录冻结 28 条 REST 路由且不包含计划外领域/控制面', () => {
    expect(canonical.MOBILE_API_PREFIX).toBe('/mobile/v1')
    expect(canonical.MOBILE_API_VERSION).toBe(1)
    expect(canonical.MOBILE_ROUTES).toHaveLength(28)
    const routes = canonical.MOBILE_ROUTES.map((route) => `${route.method} ${route.path}`)
    expect(new Set(routes).size).toBe(routes.length)
    for (const forbidden of [
      'projects',
      'agents',
      'assignee',
      'devices',
      'verify',
      'upload',
      'download',
      'rollback',
      'retry',
      'cancel',
      'resume',
      'pause',
      'rearm',
      'policy'
    ]) {
      expect(routes.some((route) => route.toLowerCase().includes(forbidden)), forbidden).toBe(false)
    }
    for (const route of canonical.MOBILE_ROUTES) {
      expect(canonical.getMobileContractValidator(route.queryValidator), route.path).not.toBeNull()
      if (route.requestValidator) {
        expect(canonical.getMobileContractValidator(route.requestValidator), route.path).not.toBeNull()
      }
      if (route.responseValidator) {
        expect(canonical.getMobileContractValidator(route.responseValidator), route.path).not.toBeNull()
      }
      if (route.method === 'GET') {
        expect(['none', 'required']).toContain(route.idempotency)
        expect(route.method).not.toBe('PUT')
      }
    }
    const idempotentRoutes = canonical.MOBILE_ROUTES.filter((route) => route.idempotency === 'required')
    expect(idempotentRoutes.map((route) => `${route.method} ${route.path}`)).toEqual([
      'POST /tasks',
      'POST /tasks/{id}/progress',
      'POST /issues',
      'POST /tasks/{id}/evidence'
    ])
    const revisionRoutes = canonical.MOBILE_ROUTES.filter((route) => route.revision !== 'none')
    expect(revisionRoutes.map((route) => `${route.method} ${route.path}`)).toEqual([
      'POST /tasks',
      'PATCH /tasks/{id}',
      'POST /tasks/{id}/progress',
      'POST /issues',
      'POST /tasks/{id}/evidence'
    ])
  })

  it('15 项能力目录、17 个错误码与事件能力映射保持冻结', () => {
    expect(canonical.MOBILE_CAPABILITY_CATALOG).toHaveLength(15)
    expect(
      canonical.MOBILE_CAPABILITY_CATALOG.filter((item) => item.category === 'inherent').map((item) => item.id)
    ).toEqual(['device:read', 'device:revoke-self'])
    expect(canonical.MOBILE_CAPABILITIES).toEqual(canonical.MOBILE_CAPABILITY_CATALOG.map((item) => item.id))
    expect(canonical.MOBILE_ERROR_CODES).toHaveLength(17)
    const statuses = canonical.MOBILE_ERROR_CODES.map((code) => canonical.MOBILE_ERROR_STATUS_BY_CODE[code])
    expect(statuses.every((status) => Number.isInteger(status) && status >= 400 && status <= 599)).toBe(true)
    expect(canonical.mobileErrorStatusCode('REVISION_CONFLICT')).toBe(409)
    expect(canonical.mobileErrorStatusCode('RESULT_UNCERTAIN')).toBe(504)
    expect(canonical.mobileErrorStatusCode('not-a-code')).toBeNull()
    expect(canonical.isMobileErrorCode('RATE_LIMITED')).toBe(true)
    expect(canonical.isMobileErrorCode('UNKNOWN')).toBe(false)
    expect(canonical.MOBILE_EVENT_CAPABILITIES).toEqual({
      'task.changed': 'tasks:read',
      'issue.changed': 'issues:read',
      'evidence.changed': 'evidence:read',
      'git.changed': 'evidence:read',
      'cognitive.changed': 'runs:read',
      'delivery_gate.changed': 'gates:read',
      'dashboard.changed': 'dashboard:read',
      'activity.changed': 'activity:read'
    })
    expect(canonical.canReceiveMobileEvent(['tasks:read'], 'task.changed')).toBe(true)
    expect(canonical.canReceiveMobileEvent(['tasks:read'], 'issue.changed')).toBe(false)
    expect(canonical.canReceiveMobileEvent(['device:read'], 'constructor')).toBe(false)
    expect(canonical.MOBILE_WS_CLOSE_CODES).toEqual({
      revokedOrExpired: 4401,
      permissionsChanged: 4403,
      gatewayShutdown: 1012,
      protocolViolation: 1008
    })
  })

  it('能力解析默认拒绝、自动包含固有能力并按目录排序', () => {
    expect(canonical.resolveMobileGrantedCapabilities(undefined)).toEqual({
      ok: true,
      value: ['device:read', 'device:revoke-self']
    })
    expect(
      canonical.resolveMobileGrantedCapabilities(['tasks:update', 'tasks:read', 'tasks:read'])
    ).toEqual({
      ok: true,
      value: ['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update']
    })
    expect(canonical.resolveMobileGrantedCapabilities(['admin']).ok).toBe(false)
    expect(canonical.parseMobileCapabilityList(['device:read', 'device:revoke-self'], true)).toEqual([
      'device:read',
      'device:revoke-self'
    ])
    expect(canonical.parseMobileCapabilityList(['device:read'], true)).toBeNull()
    expect(canonical.parseMobileCapabilityList(['device:read', 'device:revoke-self', 'tasks:read', 'tasks:read'], true)).toBeNull()
    expect(canonical.parseMobileCapabilityList(['device:read', 'device:revoke-self', 'unknown'], true)).toBeNull()
    expect(canonical.canReceiveMobileEvent(['tasks:read'], 'task.changed.extra')).toBe(false)
  })

  it('二维码原始解析区分版本不兼容与格式无效', () => {
    const positive = readSamples('positive').cases.find((item) => item.validator === 'pairingQrString')!
    const base = JSON.parse(positive.value as string) as Record<string, unknown>
    const unsupported = canonical.validateMobilePairingQrString(JSON.stringify({ ...base, apiVersion: 2 }))
    expect(unsupported.ok).toBe(false)
    if (!unsupported.ok) {
      expect(unsupported.issues.some((issue) => issue.code === 'UNSUPPORTED_VERSION')).toBe(true)
    }
    const invalidJson = canonical.validateMobilePairingQrString('{bad')
    expect(invalidJson.ok).toBe(false)
    if (!invalidJson.ok) {
      expect(invalidJson.issues.some((issue) => issue.code === 'UNSUPPORTED_VERSION')).toBe(false)
    }
    expect(canonical.isUnsupportedMobileApiVersion({ apiVersion: 2 })).toBe(true)
    expect(canonical.isUnsupportedMobileApiVersion({ apiVersion: 1 })).toBe(false)
  })

  it('任务树严格限制节点总数，更新与进度语义不能被绕过', () => {
    const positive = readSamples('positive').cases.find((item) => item.validator === 'taskTree')!
    const base = positive.value as { items: Array<Record<string, unknown>>; maxNodes: number }
    const tooMany = {
      items: Array.from({ length: 501 }, () => ({ ...base.items[0], children: [] })),
      truncated: true,
      maxDepth: 3,
      maxNodes: 500
    }
    const treeResult = canonical.validateMobileTaskTreeResponse(tooMany)
    expect(treeResult.ok).toBe(false)
    expect(
      canonical.validateMobileUpdateTaskRequest({ expectedRevision: 1 }).ok
    ).toBe(false)
    expect(
      canonical.validateMobileUpdateTaskRequest({ expectedRevision: 1, title: '更新标题' }).ok
    ).toBe(true)
    expect(
      canonical.validateMobileTaskProgressRequest({ expectedRevision: 1, percent: 100, note: '完成' }).ok
    ).toBe(false)
    expect(
      canonical.validateMobileCreateTaskRequest({ title: '根任务', parentId: null }).ok
    ).toBe(true)
    expect(
      canonical.validateMobileCreateTaskRequest({ title: '子任务', parentId: base.items[0].id as string, expectedParentRevision: 2 }).ok
    ).toBe(true)
  })

  it('双端基础格式校验行为与 M1 一致', () => {
    expect(canonical.isMobileUuid('11111111-1111-4111-8111-111111111111')).toBe(true)
    expect(canonical.isMobileUuid('not-a-uuid')).toBe(false)
    expect(canonical.isMobileOpaqueSecret('A'.repeat(43))).toBe(true)
    expect(canonical.isMobileOpaqueSecret('A'.repeat(42))).toBe(false)
    expect(canonical.isMobileFingerprint(`sha256:${'a'.repeat(64)}`)).toBe(true)
    expect(canonical.isMobileFingerprint(`sha256:${'A'.repeat(64)}`)).toBe(false)
    expect(canonical.isMobilePrivateIPv4('192.168.1.20')).toBe(true)
    expect(canonical.isMobilePrivateIPv4('172.20.1.1')).toBe(true)
    expect(canonical.isMobilePrivateIPv4('172.32.1.1')).toBe(false)
    expect(canonical.isMobilePrivateIPv4('127.0.0.1')).toBe(false)
    expect(canonical.isMobilePrivateIPv4('192.168.001.1')).toBe(false)
    expect(canonical.isMobileIsoDateTime('2026-12-28T10:00:00.000Z')).toBe(true)
    expect(canonical.isMobileIsoDateTime('2026-12-28T10:00:00+08:00')).toBe(false)
    expect(canonical.isMobileSafeText('Vivo Y37', 1, 80)).toBe(true)
    expect(canonical.isMobileSafeText('Vivo\nY37', 1, 80)).toBe(false)
    expect(canonical.normalizeMobileDeviceName('  Vivo\nY37  ')).toBe('VivoY37')
    expect(canonical.validateMobileDeviceIdentity({ name: '  Vivo Y37  ', platform: 'android', appVersion: '1.0.0' })).toEqual({
      ok: true,
      value: { name: 'Vivo Y37', platform: 'android', appVersion: '1.0.0' }
    })
  })
})
