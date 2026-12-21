import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  DeliveryPolicySchema,
  getDeliveryCheckDefinition,
  type DeliveryCheckKey,
  type DeliveryCheckStatus,
  type DeliveryGateCheck,
  type DeliveryGateEvidence,
  type DeliveryGateRunnerExecution,
  type DeliveryPolicy
} from '@flowtask/contracts'
import {
  deriveCheckStatusFromEvidence,
  evaluateDeliveryGate
} from '../services/delivery-gate/evaluator'
import { hashJson } from '../services/delivery-gate/hash'
import { commandFingerprint } from '../services/delivery-gate/policy'
import { bugfixReport, reviewReport } from './delivery-gate-helpers'

const RUN_ID = '11111111-1111-4111-8111-111111111111'
const SNAP = 'a'.repeat(64)
const OTHER_SNAP = 'b'.repeat(64)
let tick = 0

function nextTime(): string {
  tick += 1
  return new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString()
}

function makePolicy(requiredChecks: DeliveryCheckKey[]): DeliveryPolicy {
  const set = new Set(requiredChecks)
  return DeliveryPolicySchema.parse({
    schemaVersion: 1,
    profile: 'custom',
    version: 1,
    requiredChecks,
    optionalChecks: [],
    requireTaskAcceptance: set.has('acceptance_coverage'),
    requireIssueClosure: set.has('issue_closure'),
    requireEvidenceCoverage: set.has('evidence_coverage'),
    requireManualReview: set.has('manual_review'),
    requireCodeReview: set.has('code_review'),
    requireRegressionTest: set.has('regression_test'),
    allowUnverifiedChecks: false,
    workspaceRoot: 'C:\\flowtask-test-workspace',
    snapshotIncludePaths: [],
    snapshotExcludePaths: [],
    commands: []
  })
}

function makeCheck(key: DeliveryCheckKey, status: DeliveryCheckStatus): DeliveryGateCheck {
  const definition = getDeliveryCheckDefinition(key)
  return {
    id: randomUUID(),
    runId: RUN_ID,
    checkKey: key,
    title: definition.title,
    required: true,
    kind: definition.kind,
    status,
    evidenceType: null,
    exitCode: null,
    startedAt: null,
    completedAt: null,
    summary: null,
    details: null,
    position: 0,
    revision: 0
  }
}

function makeEvidence(
  check: DeliveryGateCheck,
  evidenceType: DeliveryGateEvidence['evidenceType'],
  content: Record<string, unknown>,
  overrides: Partial<DeliveryGateEvidence> = {}
): DeliveryGateEvidence {
  return {
    id: randomUUID(),
    runId: RUN_ID,
    checkId: check.id,
    source:
      evidenceType === 'deterministic'
        ? 'delivery_runner'
        : evidenceType === 'acceptance'
          ? 'core'
          : evidenceType === 'manual'
            ? 'ui'
            : 'test',
    evidenceType,
    snapshotHash: SNAP,
    content,
    contentHash: hashJson(content),
    createdAt: nextTime(),
    valid: true,
    invalidatedAt: null,
    invalidatedReason: null,
    createdBy: 'test',
    idempotencyKey: null,
    ...overrides
  }
}

function evaluate(
  requiredChecks: DeliveryCheckKey[],
  checks: DeliveryGateCheck[],
  evidence: DeliveryGateEvidence[],
  overrides: Partial<{
    currentSnapshotHash: string | null
    workspaceAvailable: boolean
    currentPolicyVersion: number
  }> = {}
) {
  const policy = makePolicy(requiredChecks)
  return evaluateDeliveryGate({
    policy,
    checks,
    evidence,
    snapshotHash: SNAP,
    currentSnapshotHash: overrides.currentSnapshotHash === undefined ? SNAP : overrides.currentSnapshotHash,
    policyVersion: 1,
    currentPolicyVersion: overrides.currentPolicyVersion ?? 1,
    workspaceAvailable: overrides.workspaceAvailable ?? true
  })
}

function coreEvidence(check: DeliveryGateCheck): DeliveryGateEvidence {
  return makeEvidence(check, 'acceptance', { result: 'passed', summary: '通过' })
}

describe('交付门禁 evaluator', () => {
  it('全部必检项有有效证据时为 passed，缺少必检结构时不得通过', () => {
    const tree = makeCheck('task_tree', 'passed')
    const review = makeCheck('code_review', 'passed')
    const passed = evaluate(
      ['task_tree', 'code_review'],
      [tree, review],
      [coreEvidence(tree), makeEvidence(review, 'ai_review', { report: reviewReport() })]
    )
    expect(passed.result).toBe('passed')
    expect(passed.failedChecks).toEqual([])

    const missing = evaluate(['task_tree', 'code_review'], [tree], [coreEvidence(tree)])
    expect(missing.result).toBe('blocked')
    expect(missing.missingChecks).toEqual(['code_review'])
    expect(missing.blockingReasons.some((reason) => reason.code === 'required_check_missing')).toBe(true)

    const pending = makeCheck('typecheck', 'pending')
    const incomplete = evaluate(['task_tree', 'typecheck'], [tree, pending], [coreEvidence(tree)])
    expect(incomplete.result).toBe('incomplete')
    expect(incomplete.pendingChecks).toEqual(['typecheck'])
  })

  it('强制项 skipped、blocked、failed 都不能通过；failed 优先于 blocked', () => {
    const tree = makeCheck('task_tree', 'passed')
    const typecheck = makeCheck('typecheck', 'skipped')
    const skipped = evaluate(['task_tree', 'typecheck'], [tree, typecheck], [coreEvidence(tree)])
    expect(skipped.result).toBe('blocked')
    expect(skipped.blockedChecks).toEqual(['typecheck'])
    expect(skipped.blockingReasons.some((reason) => reason.code === 'required_check_skipped')).toBe(true)

    const blocked = makeCheck('typecheck', 'blocked')
    expect(evaluate(['task_tree', 'typecheck'], [tree, blocked], [coreEvidence(tree)]).result).toBe('blocked')

    const failed = makeCheck('unit_test', 'failed')
    const blocked2 = makeCheck('build', 'blocked')
    const precedence = evaluate(
      ['task_tree', 'unit_test', 'build'],
      [tree, failed, blocked2],
      [coreEvidence(tree), makeEvidence(failed, 'deterministic', { executionId: 'x', status: 'exited', exitCode: 2 })]
    )
    expect(precedence.result).toBe('failed')
    expect(precedence.failedChecks).toEqual(['unit_test'])
    expect(precedence.blockedChecks).toEqual(['build'])
    expect(precedence.blockingReasons.some((reason) => reason.code === 'check_blocked')).toBe(true)
  })

  it('缺有效证据、证据过期/散列错误、无效证据不能让 passed 成立', () => {
    const tree = makeCheck('task_tree', 'passed')
    const runner = makeCheck('unit_test', 'passed')
    const noEvidence = evaluate(['task_tree', 'unit_test'], [tree, runner], [coreEvidence(tree)])
    expect(noEvidence.result).toBe('blocked')
    expect(noEvidence.blockingReasons.some((reason) => reason.code === 'evidence_invalid')).toBe(true)

    const good = makeEvidence(runner, 'deterministic', {
      executionId: 'exec-1',
      status: 'exited',
      exitCode: 0,
      timedOut: false,
      cancelled: false
    })
    const wrongSnapshot = { ...good, snapshotHash: OTHER_SNAP }
    const stale = evaluate(['task_tree', 'unit_test'], [tree, runner], [coreEvidence(tree), wrongSnapshot])
    expect(stale.result).toBe('blocked')
    expect(stale.invalidEvidenceIds).toContain(good.id)

    const badHash = { ...good, contentHash: 'c'.repeat(64) }
    const hashMismatch = evaluate(['task_tree', 'unit_test'], [tree, runner], [coreEvidence(tree), badHash])
    expect(hashMismatch.result).toBe('blocked')
    expect(hashMismatch.invalidEvidenceIds).toContain(good.id)

    const expired = { ...good, valid: false }
    expect(evaluate(['task_tree', 'unit_test'], [tree, runner], [coreEvidence(tree), expired]).result).toBe('blocked')
  })

  it('AI 自报 PASS 但报告不合规或声明失败时不能通过', () => {
    const review = makeCheck('code_review', 'passed')
    const failedReport = reviewReport({
      conclusion: 'fail',
      findings: [
        { title: '阻断缺陷', severity: 'blocker', location: 'src/main.ts:1', rationale: '功能未实现', suggestedFix: '实现' }
      ]
    })
    const result = evaluate(
      ['code_review'],
      [review],
      [makeEvidence(review, 'ai_review', { report: failedReport, reportedStatus: 'passed' })]
    )
    expect(result.result).toBe('blocked')
    expect(result.blockingReasons.some((reason) => reason.code === 'evidence_invalid')).toBe(true)

    const requirement = makeCheck('requirement_coverage', 'passed')
    const missing = reviewReport({ requirements: [{ requirement: '遗漏', status: 'missing', note: '未实现' }] })
    const requirements = evaluate(
      ['requirement_coverage'],
      [requirement],
      [makeEvidence(requirement, 'ai_review', { report: missing })]
    )
    expect(requirements.result).toBe('blocked')
  })

  it('人工审核必须由有效 manual 证据通过；未通过、缺证据均不能放行', () => {
    const manual = makeCheck('manual_review', 'pending')
    expect(evaluate(['manual_review'], [manual], []).result).toBe('blocked')

    manual.status = 'passed'
    expect(evaluate(['manual_review'], [manual], []).result).toBe('blocked')
    const rejected = evaluate(
      ['manual_review'],
      [{ ...manual, status: 'failed' }],
      [makeEvidence(manual, 'manual', { decision: 'rejected', note: '未接受' })]
    )
    expect(rejected.result).toBe('failed')

    const approved = makeEvidence(manual, 'manual', { decision: 'approved', note: '用户已核对' })
    expect(evaluate(['manual_review'], [manual], [approved]).result).toBe('passed')
  })

  it('快照/策略不一致、工作区不可读、非当前快照均阻断', () => {
    const tree = makeCheck('task_tree', 'passed')
    const ev = coreEvidence(tree)
    expect(evaluate(['task_tree'], [tree], [ev], { currentSnapshotHash: OTHER_SNAP }).result).toBe('blocked')
    expect(evaluate(['task_tree'], [tree], [ev], { currentPolicyVersion: 2 }).result).toBe('blocked')
    expect(evaluate(['task_tree'], [tree], [ev], { workspaceAvailable: false }).result).toBe('blocked')
    expect(evaluate(['task_tree'], [tree], [ev], { currentSnapshotHash: null }).result).toBe('blocked')
  })

  it('Runner 证据按真实退出码/终态推导 passed、failed、blocked', () => {
    const unit = makeCheck('unit_test', 'pending')
    const pass = deriveCheckStatusFromEvidence('unit_test', [
      makeEvidence(unit, 'deterministic', { executionId: 'e1', status: 'exited', exitCode: 0, timedOut: false, cancelled: false })
    ])
    expect(pass.status).toBe('passed')
    const fail = deriveCheckStatusFromEvidence('unit_test', [
      makeEvidence(unit, 'deterministic', { executionId: 'e2', status: 'exited', exitCode: 7 })
    ])
    expect(fail.status).toBe('failed')
    for (const status of ['timed_out', 'cancelled', 'interrupted', 'spawn_failed', 'output_limit']) {
      const blocked = deriveCheckStatusFromEvidence('unit_test', [
        makeEvidence(unit, 'deterministic', { executionId: 'e3', status, exitCode: null })
      ])
      expect(blocked.status).toBe('blocked')
    }
    expect(deriveCheckStatusFromEvidence('unit_test', []).status).toBe('pending')
  })

  it('AI 审查与 bugfix 报告按结论/严重度/需求覆盖/修复前限制推导；bugfix 仍需真实命令证据', () => {
    const review = makeCheck('code_review', 'pending')
    expect(
      deriveCheckStatusFromEvidence('code_review', [
        makeEvidence(review, 'ai_review', {
          report: reviewReport({
            findings: [
              { title: '重要问题', severity: 'major', location: 'a.ts', rationale: '缺异常处理', suggestedFix: '补充' }
            ]
          })
        })
      ]).status
    ).toBe('failed')
    expect(
      deriveCheckStatusFromEvidence('code_review', [
        makeEvidence(review, 'ai_review', { report: reviewReport({ conclusion: 'blocked' }) })
      ]).status
    ).toBe('blocked')

    const regression = makeCheck('regression_test', 'pending')
    const report = makeEvidence(regression, 'regression', { report: bugfixReport() })
    expect(deriveCheckStatusFromEvidence('regression_test', [report]).status).toBe('pending')
    const command = makeEvidence(regression, 'deterministic', {
      executionId: 'e-reg',
      status: 'exited',
      exitCode: 0
    })
    expect(deriveCheckStatusFromEvidence('regression_test', [report, command]).status).toBe('passed')
    const commandFailed = { ...command, content: { executionId: 'e-reg2', status: 'exited', exitCode: 1 }, contentHash: hashJson({ executionId: 'e-reg2', status: 'exited', exitCode: 1 }) }
    expect(deriveCheckStatusFromEvidence('regression_test', [report, commandFailed]).status).toBe('failed')
  })

  it('Runner 证据必须绑定真实 execution、冻结策略命令指纹与 runner 来源', () => {
    const command = {
      checkKey: 'unit_test' as const,
      executable: 'C:\\flowtask-audit\\node.exe',
      args: ['-e', 'process.exit(0)'],
      cwd: '.',
      timeoutMs: 5000,
      maxOutputBytes: 4096
    }
    const policy: DeliveryPolicy = { ...makePolicy(['unit_test']), commands: [command] }
    const check = makeCheck('unit_test', 'passed')
    const fingerprint = commandFingerprint(command)
    const content = {
      executionId: 'exec-proof-1',
      commandFingerprint: fingerprint,
      snapshotHash: SNAP,
      status: 'exited',
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      stdoutHash: 'a'.repeat(64),
      stderrHash: 'b'.repeat(64),
      stdoutBytes: 0,
      stderrBytes: 0
    }
    const evidence = makeEvidence(check, 'deterministic', content)
    const execution: DeliveryGateRunnerExecution = {
      id: 'exec-proof-1',
      runId: RUN_ID,
      checkId: check.id,
      snapshotHash: SNAP,
      commandFingerprint: fingerprint,
      status: 'exited',
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      stdoutHash: 'a'.repeat(64),
      stderrHash: 'b'.repeat(64),
      stdoutBytes: 0,
      stderrBytes: 0,
      outputLocation: null,
      environment: {},
      errorSummary: null,
      startedAt: '2026-01-01T00:00:00.000Z',
      completedAt: '2026-01-01T00:00:01.000Z',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const evaluateProof = (items: DeliveryGateRunnerExecution[], proof = evidence) =>
      evaluateDeliveryGate({
        policy,
        checks: [check],
        evidence: [proof],
        snapshotHash: SNAP,
        currentSnapshotHash: SNAP,
        policyVersion: 1,
        currentPolicyVersion: 1,
        workspaceAvailable: true,
        executions: items
      })

    expect(evaluateProof([execution]).result).toBe('passed')
    expect(evaluateProof([]).result).toBe('blocked')
    expect(
      evaluateProof([{ ...execution, commandFingerprint: 'c'.repeat(64) }]).result
    ).toBe('blocked')
    expect(evaluateProof([execution], { ...evidence, source: 'mcp' }).result).toBe('blocked')
    expect(evaluateProof([{ ...execution, status: 'timed_out', timedOut: true }]).result).toBe(
      'blocked'
    )
  })

  it('需求覆盖审计缺失即失败，并由派生检查读取', () => {
    const check = makeCheck('requirement_coverage', 'pending')
    const evidence = makeEvidence(check, 'ai_review', {
      report: reviewReport({
        requirements: [{ requirement: '无关项', status: 'not_applicable' }]
      }),
      requirementAudit: { passed: false, missing: ['验收标准可核验'] }
    })
    const outcome = deriveCheckStatusFromEvidence('requirement_coverage', [evidence])
    expect(outcome.status).toBe('failed')
    expect(outcome.summary).toContain('验收标准可核验')
  })
})
