import {
  DeliveryGateBugfixReportSchema,
  DeliveryGateReviewReportSchema,
  getDeliveryCheckDefinition,
  type DeliveryCheckKey,
  type DeliveryCheckStatus,
  type DeliveryEvidenceType,
  type DeliveryGateCheck,
  type DeliveryGateEvaluation,
  type DeliveryGateEvidence,
  type DeliveryGateReviewReport,
  type DeliveryGateRunnerExecution,
  type DeliveryJsonObject,
  type DeliveryPolicy
} from '@flowtask/contracts'
import { hashJson } from './hash'
import { commandFingerprint } from './policy'

function orderEvidence(left: DeliveryGateEvidence, right: DeliveryGateEvidence): number {
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

function readReview(report: unknown): DeliveryGateReviewReport | null {
  const parsed = DeliveryGateReviewReportSchema.safeParse(report)
  return parsed.success ? parsed.data : null
}

function reviewOutcome(
  checkKey: 'code_review' | 'requirement_coverage',
  report: DeliveryGateReviewReport
): { status: DeliveryCheckStatus; summary: string } {
  const hasMajor = report.findings.some((finding) => finding.severity === 'blocker' || finding.severity === 'major')
  const hasMissing = report.requirements.some((item) => item.status === 'missing')
  if (checkKey === 'code_review') {
    if (report.conclusion === 'blocked') return { status: 'blocked', summary: 'AI 审查报告结论为阻塞' }
    if (report.conclusion === 'fail' || hasMajor) {
      return { status: 'failed', summary: '存在阻断级审查发现或审查结论为不通过' }
    }
    return { status: 'passed', summary: '审查通过，未发现未解决的 blocker/major 问题' }
  }
  if (report.conclusion === 'blocked') return { status: 'blocked', summary: '需求覆盖审查结论为阻塞' }
  if (report.conclusion === 'fail' || hasMissing) {
    return { status: 'failed', summary: '存在未覆盖的需求或审查结论为不通过' }
  }
  return { status: 'passed', summary: '需求清单均已覆盖或明确标注不适用' }
}

function issueOutcome(
  checkKey: DeliveryCheckKey,
  report: unknown
): { status: DeliveryCheckStatus; summary: string; details: DeliveryJsonObject } {
  if (checkKey === 'code_review' || checkKey === 'requirement_coverage') {
    const review = readReview(report)
    if (!review) {
      return { status: 'failed', summary: 'AI 审查报告结构不完整', details: { code: 'invalid_review_report' } }
    }
    return { ...reviewOutcome(checkKey, review), details: { report } }
  }
  const bug = DeliveryGateBugfixReportSchema.safeParse(report)
  if (!bug.success) {
    return { status: 'failed', summary: 'Bug 修复报告结构不完整', details: { code: 'invalid_bugfix_report' } }
  }
  if (bug.data.conclusion === 'blocked') {
    return { status: 'blocked', summary: 'Bug 修复报告结论为阻塞', details: { report } }
  }
  if (bug.data.conclusion === 'fail') {
    return { status: 'failed', summary: 'Bug 修复报告结论为未通过', details: { report } }
  }
  return { status: 'passed', summary: 'Bug 修复报告结构完整并声明通过', details: { report } }
}

export interface DerivedCheckOutcome {
  status: DeliveryCheckStatus
  evidenceType: DeliveryEvidenceType | null
  summary: string | null
  details: DeliveryJsonObject | null
}

/**
 * 只依据已落库证据推导检查候选结论；不访问数据库、不信任请求中的 reportedStatus。
 * Core 的派生检查由服务计算后写状态，这里对 core 返回 pending。
 */
export function deriveCheckStatusFromEvidence(
  checkKey: DeliveryCheckKey,
  evidence: DeliveryGateEvidence[]
): DerivedCheckOutcome {
  const definition = getDeliveryCheckDefinition(checkKey)
  const usable = evidence.filter(
    (item) => item.valid && item.evidenceType === definition.evidenceTypes[0]
  )
  if (checkKey === 'task_tree' || checkKey === 'acceptance_coverage' || checkKey === 'issue_closure' || checkKey === 'evidence_coverage') {
    return { status: 'pending', evidenceType: 'acceptance', summary: '由 Core 基于任务/验收/问题/证据事实计算', details: null }
  }
  if (checkKey === 'manual_review') {
    const item = evidence
      .filter((entry) => entry.valid && entry.evidenceType === 'manual')
      .sort(orderEvidence)[0]
    if (!item) {
      return {
        status: 'blocked',
        evidenceType: null,
        summary: '等待人工审核',
        details: { code: 'manual_review_pending' }
      }
    }
    if (item.content.decision === 'approved') {
      return { status: 'passed', evidenceType: 'manual', summary: '用户已通过人工审核', details: { evidenceId: item.id } }
    }
    if (item.content.decision === 'rejected') {
      return { status: 'failed', evidenceType: 'manual', summary: '用户已拒绝人工审核', details: { evidenceId: item.id } }
    }
    return { status: 'blocked', evidenceType: 'manual', summary: '人工审核证据缺少有效决定', details: { evidenceId: item.id } }
  }
  if (checkKey === 'regression_test') {
    const deterministic = evidence
      .filter((entry) => entry.valid && entry.evidenceType === 'deterministic')
      .sort(orderEvidence)[0]
    const reports = evidence
      .filter((entry) => entry.valid && entry.evidenceType === 'regression')
      .sort(orderEvidence)
    if (deterministic?.content.exitCode !== undefined && deterministic.content.status === 'exited' && deterministic.content.exitCode !== 0) {
      return { status: 'failed', evidenceType: 'deterministic', summary: '回归命令退出码非 0', details: { executionId: deterministic.content.executionId } }
    }
    if (!reports.length) {
      return {
        status: deterministic ? 'pending' : 'pending',
        evidenceType: null,
        summary: deterministic ? '回归命令已通过，等待 bugfix 结构化报告' : '等待回归命令与 bugfix 报告',
        details: { code: 'regression_report_missing' }
      }
    }
    const reportOutcome = issueOutcome('regression_test', reports[0]!.content.report)
    if (reportOutcome.status !== 'passed') return { ...reportOutcome, evidenceType: 'regression' }
    if (!deterministic) {
      return { status: 'pending', evidenceType: 'regression', summary: '已收到 Bug 报告，等待回归命令结果', details: { code: 'regression_command_pending' } }
    }
    if (deterministic.content.status === 'exited' && deterministic.content.exitCode === 0) {
      if (deterministic.content.timedOut === true || deterministic.content.cancelled === true) {
        return { status: 'blocked', evidenceType: 'deterministic', summary: '回归命令被中止', details: null }
      }
      return { status: 'passed', evidenceType: 'deterministic', summary: '回归命令真实退出码为 0，Bug 报告完整', details: { executionId: deterministic.content.executionId } }
    }
    const blockedStatuses = new Set(['timed_out', 'cancelled', 'interrupted', 'spawn_failed', 'output_limit'])
    if (typeof deterministic.content.status === 'string' && blockedStatuses.has(deterministic.content.status)) {
      return { status: 'blocked', evidenceType: 'deterministic', summary: '回归命令未正常完成', details: { executionId: deterministic.content.executionId } }
    }
    return { status: 'pending', evidenceType: 'deterministic', summary: '回归命令尚未结束', details: null }
  }
  if (checkKey === 'code_review' || checkKey === 'requirement_coverage') {
    const reports = evidence
      .filter((entry) => entry.valid && entry.evidenceType === 'ai_review')
      .sort(orderEvidence)
    if (!reports.length) return { status: 'pending', evidenceType: null, summary: '等待结构化审查报告', details: { code: 'review_missing' } }
    const latestReport = reports[0]!
    const outcome = issueOutcome(checkKey, latestReport.content.report)
    const audit = latestReport.content.requirementAudit as
      | { passed?: unknown; missing?: unknown }
      | undefined
    if (checkKey === 'requirement_coverage' && outcome.status === 'passed' && audit && audit.passed !== true) {
      const missing = Array.isArray(audit.missing)
        ? audit.missing.filter((item): item is string => typeof item === 'string').slice(0, 10)
        : []
      return {
        status: 'failed',
        evidenceType: 'ai_review',
        summary: `需求覆盖清单未覆盖实际验收要求${missing.length > 0 ? `：${missing.join('；')}` : ''}`,
        details: { code: 'requirement_coverage_incomplete', missing, audit }
      }
    }
    return { ...outcome, evidenceType: 'ai_review' }
  }
  // 工程命令检查：以最新一条合法 deterministic 证据为准。
  const deterministic = usable.sort(orderEvidence)[0]
  if (!deterministic) return { status: 'pending', evidenceType: null, summary: null, details: null }
  if (deterministic.content.status === 'exited' && deterministic.content.exitCode === 0 && deterministic.content.timedOut !== true && deterministic.content.cancelled !== true) {
    return { status: 'passed', evidenceType: 'deterministic', summary: '命令退出码为 0', details: { executionId: deterministic.content.executionId } }
  }
  if (deterministic.content.status === 'exited' && typeof deterministic.content.exitCode === 'number' && deterministic.content.exitCode !== 0) {
    return { status: 'failed', evidenceType: 'deterministic', summary: `命令退出码为 ${deterministic.content.exitCode}`, details: { executionId: deterministic.content.executionId } }
  }
  if (typeof deterministic.content.status === 'string' && deterministic.content.status !== 'exited') {
    return { status: 'blocked', evidenceType: 'deterministic', summary: `命令未正常完成：${deterministic.content.status}`, details: { executionId: deterministic.content.executionId } }
  }
  return { status: 'blocked', evidenceType: 'deterministic', summary: '命令证据缺少真实退出码', details: { executionId: deterministic.content.executionId } }
}

function validEvidenceForCheck(
  check: DeliveryGateCheck,
  usableEvidence: DeliveryGateEvidence[]
): DeliveryGateEvidence[] {
  return usableEvidence.filter((item) => item.checkId === check.id)
}

function verifyPassedEvidence(
  check: DeliveryGateCheck,
  evidence: DeliveryGateEvidence[],
  policy: DeliveryPolicy,
  executions: DeliveryGateRunnerExecution[]
): { ok: boolean; reason?: string } {
  const usable = validEvidenceForCheck(check, evidence)
  const definition = getDeliveryCheckDefinition(check.checkKey)
  if (check.kind === 'core') {
    const proof = usable.find((item) => item.evidenceType === 'acceptance')
    if (!proof) return { ok: false, reason: '缺少 Core 验收证据' }
    if (proof.source !== 'core') return { ok: false, reason: 'Core 验收证据来源无效' }
    if (proof.content.result !== 'passed') return { ok: false, reason: 'Core 验收证据未声明通过' }
    return { ok: true }
  }
  if (check.kind === 'manual') {
    const manualEvidence = usable
      .filter((item) => item.evidenceType === 'manual')
      .sort(orderEvidence)[0]
    if (!manualEvidence) return { ok: false, reason: '缺少人工审核证据' }
    if (manualEvidence.source !== 'ui') {
      return { ok: false, reason: '人工审核证据必须由桌面 UI 记录' }
    }
    const outcome = deriveCheckStatusFromEvidence(check.checkKey, usable)
    return outcome.status === 'passed' ? { ok: true } : { ok: false, reason: '人工审核未通过或缺少证据' }
  }
  if (check.kind === 'runner' || check.kind === 'regression' || check.kind === 'ai_review') {
    if (!usable.some((item) => definition.evidenceTypes.includes(item.evidenceType))) {
      return { ok: false, reason: '缺少允许类型的有效证据' }
    }
    const outcome = deriveCheckStatusFromEvidence(check.checkKey, usable)
    if (outcome.status !== 'passed') {
      return { ok: false, reason: outcome.summary ?? '检查证据不足以通过' }
    }
    if (check.kind === 'runner' || check.kind === 'regression') {
      const deterministic = usable
        .filter((item) => item.evidenceType === 'deterministic')
        .sort(orderEvidence)[0]
      if (!deterministic) return { ok: false, reason: '缺少确定性 Runner 证据' }
      return verifyRunnerEvidence(check, deterministic, policy, executions)
    }
    return { ok: true }
  }
  return { ok: false, reason: '未知检查类型' }
}

function verifyRunnerEvidence(
  check: DeliveryGateCheck,
  evidence: DeliveryGateEvidence,
  policy: DeliveryPolicy,
  executions: DeliveryGateRunnerExecution[]
): { ok: boolean; reason?: string } {
  if (evidence.source !== 'delivery_runner') {
    return { ok: false, reason: '确定性证据不是 DeliveryRunner 产生' }
  }
  const executionId = evidence.content.executionId
  if (typeof executionId !== 'string') return { ok: false, reason: '确定性证据缺少 executionId' }
  const execution = executions.find((item) => item.id === executionId)
  if (!execution) return { ok: false, reason: '缺少与证据绑定的 execution 记录' }
  if (execution.runId !== check.runId || execution.checkId !== check.id) {
    return { ok: false, reason: 'execution 与本 run/check 不匹配' }
  }
  if (execution.snapshotHash !== evidence.snapshotHash) {
    return { ok: false, reason: 'execution 与证据快照不一致' }
  }
  if (execution.status !== 'exited' || execution.exitCode !== 0 || execution.timedOut || execution.cancelled) {
    return { ok: false, reason: 'execution 未以真实退出码 0 正常结束' }
  }
  const content = evidence.content
  if (
    content.snapshotHash !== execution.snapshotHash ||
    content.status !== execution.status ||
    content.exitCode !== execution.exitCode ||
    content.timedOut !== execution.timedOut ||
    content.cancelled !== execution.cancelled ||
    content.commandFingerprint !== execution.commandFingerprint ||
    content.stdoutHash !== execution.stdoutHash ||
    content.stderrHash !== execution.stderrHash
  ) {
    return { ok: false, reason: '确定性证据与实际 execution 记录不一致' }
  }
  const command = policy.commands.find((item) => item.checkKey === check.checkKey)
  if (!command) return { ok: false, reason: '策略快照中没有该检查项的命令配置' }
  if (execution.commandFingerprint !== commandFingerprint(command)) {
    return { ok: false, reason: 'execution 命令指纹与冻结策略不一致' }
  }
  return { ok: true }
}

export interface EvaluateDeliveryGateInput {
  policy: DeliveryPolicy
  checks: DeliveryGateCheck[]
  evidence: DeliveryGateEvidence[]
  snapshotHash: string
  currentSnapshotHash: string | null
  policyVersion: number
  currentPolicyVersion: number
  workspaceAvailable?: boolean
  executions?: DeliveryGateRunnerExecution[]
}

/**
 * 纯判定函数。返回 passed 仅当全部必检项在当前快照/策略上有有效通过证据。
 * 不直接写数据库；由 Core 依据结果更新状态。
 */
export function evaluateDeliveryGate(input: EvaluateDeliveryGateInput): DeliveryGateEvaluation {
  const snapshotMatches = input.snapshotHash === input.currentSnapshotHash
  const policyMatches = input.policyVersion === input.currentPolicyVersion
  const invalidEvidenceIds: string[] = []
  const usableEvidence: DeliveryGateEvidence[] = []
  for (const item of input.evidence) {
    const hashOk = item.contentHash === hashJson(item.content)
    if (!item.valid || item.snapshotHash !== input.snapshotHash || !hashOk) {
      invalidEvidenceIds.push(item.id)
    } else {
      usableEvidence.push(item)
    }
  }

  const checksByKey = new Map(input.checks.map((check) => [check.checkKey, check]))
  const failedChecks: DeliveryCheckKey[] = []
  const missingChecks: DeliveryCheckKey[] = []
  const pendingChecks: DeliveryCheckKey[] = []
  const blockedChecks: DeliveryCheckKey[] = []
  const blockingReasons: DeliveryGateEvaluation['blockingReasons'] = []
  let invalidPassed = 0
  const workspaceAvailable = input.workspaceAvailable !== false
  const executions = input.executions ?? []

  if (!snapshotMatches) {
    blockingReasons.push({ code: 'snapshot_mismatch', message: '验证快照与当前交付快照不一致' })
  }
  if (!policyMatches) {
    blockingReasons.push({ code: 'policy_changed', message: '验证策略版本与当前策略不一致' })
  }
  if (!workspaceAvailable) {
    blockingReasons.push({ code: 'workspace_unavailable', message: '绑定工作区当前不可读取，不能判定通过' })
  }

  for (const key of input.policy.requiredChecks) {
    const check = checksByKey.get(key)
    if (!check) {
      missingChecks.push(key)
      blockingReasons.push({ code: 'required_check_missing', message: `缺少必检项：${key}`, checkKey: key })
      continue
    }
    if (check.status === 'passed') {
      const usable = usableEvidence.filter((item) => item.checkId === check.id)
      const verification = verifyPassedEvidence(check, usable, input.policy, executions)
      if (!verification.ok) {
        invalidPassed += 1
        blockingReasons.push({
          code: 'evidence_invalid',
          message: `${check.title} 标记为通过但证据无效：${verification.reason ?? '未知原因'}`,
          checkKey: key
        })
      }
      continue
    }
    if (check.status === 'failed') {
      failedChecks.push(key)
      blockingReasons.push({ code: 'check_failed', message: `${check.title} 失败：${check.summary ?? '未提供摘要'}`, checkKey: key })
      continue
    }
    if (check.status === 'blocked' || check.status === 'skipped') {
      blockedChecks.push(key)
      blockingReasons.push({
        code: check.status === 'skipped' ? 'required_check_skipped' : 'check_blocked',
        message:
          check.status === 'skipped'
            ? `必检项 ${check.title} 不能以 skipped 通过`
            : `${check.title} 被阻塞：${check.summary ?? '需要处理'}`,
        checkKey: key
      })
      continue
    }
    if (check.kind === 'manual') {
      blockedChecks.push(key)
      blockingReasons.push({
        code: 'check_blocked',
        message: `${check.title} 被阻塞：等待桌面用户人工审核`,
        checkKey: key
      })
    } else {
      pendingChecks.push(key)
    }
  }

  let result: DeliveryGateEvaluation['result']
  if (!snapshotMatches || !policyMatches || !workspaceAvailable) {
    result = 'blocked'
  } else if (pendingChecks.length > 0) {
    result = 'incomplete'
  } else if (missingChecks.length > 0) {
    result = 'blocked'
  } else if (failedChecks.length > 0) {
    result = 'failed'
  } else if (blockedChecks.length > 0 || invalidPassed > 0) {
    result = 'blocked'
  } else {
    result = 'passed'
  }

  if (result === 'passed' && invalidEvidenceIds.length > 0) {
    // 无效证据可能是旧失败/旧人工尝试，只有必检项引用了它时才会在上方阻断。
    // 仍然确保判定通过时不存在未经过 verifyPassedEvidence 的通过状态。
    for (const key of input.policy.requiredChecks) {
      const check = checksByKey.get(key)
      if (
        check?.status === 'passed' &&
        !verifyPassedEvidence(
          check,
          usableEvidence.filter((item) => item.checkId === check.id),
          input.policy,
          executions
        ).ok
      ) {
        result = 'blocked'
        blockingReasons.push({ code: 'evidence_invalid', message: `${check.title} 证据验证失败`, checkKey: key })
        break
      }
    }
  }

  return {
    result,
    blockingReasons,
    failedChecks,
    missingChecks,
    pendingChecks,
    blockedChecks,
    invalidEvidenceIds,
    snapshotMatches,
    policyMatches
  }
}

export function deriveReviewCheckOutcomes(review: DeliveryGateReviewReport): {
  codeReview: { status: DeliveryCheckStatus; summary: string }
  requirementCoverage: { status: DeliveryCheckStatus; summary: string }
} {
  return {
    codeReview: reviewOutcome('code_review', review),
    requirementCoverage: reviewOutcome('requirement_coverage', review)
  }
}
