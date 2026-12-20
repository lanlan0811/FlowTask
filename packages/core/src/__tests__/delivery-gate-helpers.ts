import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DELIVERY_BASE_CHECKS,
  type DeliveryGateReviewReport,
  type DeliveryGateBugfixReport,
  type DeliveryGateRunDetail,
  type DeliveryPolicy
} from '@flowtask/contracts'
import type { FlowTaskCore } from '..'
import { fcvm, ui, type TestCore } from './helpers'

export interface TemporaryDirectory {
  path: string
  cleanup: () => void
}

function makeWritableTree(target: string): void {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isDirectory()) {
      fs.chmodSync(target, 0o777)
      for (const name of fs.readdirSync(target)) makeWritableTree(path.join(target, name))
    } else if (!stat.isSymbolicLink()) {
      fs.chmodSync(target, 0o666)
    }
  } catch {
    // 清理时忽略无法修改属性的节点
  }
}

export function makeTempDir(prefix: string, files: Record<string, string> = {}): TemporaryDirectory {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content, 'utf8')
  }
  return {
    path: dir,
    cleanup: () => {
      makeWritableTree(dir)
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }
}

export function findNodeExecutable(): string {
  const candidates = [
    process.env.npm_node_execpath,
    process.env.NODE,
    ...(process.env.PATH ?? '').split(path.delimiter).map((dir) => path.join(dir, 'node.exe')),
    ...(process.env.PATH ?? '').split(path.delimiter).map((dir) => path.join(dir, 'node'))
  ].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate) && path.basename(candidate).toLowerCase().startsWith('node') && fs.statSync(candidate).isFile()) {
        return candidate
      }
    } catch {
      // 继续查找下一个候选
    }
  }
  throw new Error('测试无法定位真实 node 可执行文件')
}

export function addProofAndAccept(core: FlowTaskCore, taskId: string, criterionId: string): void {
  core.evidence.add(
    { taskId, criterionId, kind: 'note', title: '验证证据', content: '实际验证通过，包含可复核结果' },
    ui()
  )
  core.acceptance.submit(
    {
      taskId,
      passed: true,
      mode: 'ai_self',
      notes: '自动化测试夹具完成',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '已执行并核实' }]
    },
    ui()
  )
}

export function createReadyRoot(core: FlowTaskCore): { rootId: string; criterionId: string } {
  const root = core.tasks.create(
    { title: '交付门禁测试根任务', description: '覆盖交付门禁完整流程', acceptanceCriteria: [{ content: '验收标准可核验' }] },
    ui()
  )
  const detail = core.tasks.detail(root.id)
  const criterionId = detail.criteria[0]!.id
  addProofAndAccept(core, root.id, criterionId)
  return { rootId: root.id, criterionId }
}

export function saveBasePolicy(core: FlowTaskCore, rootId: string, workspaceRoot: string): DeliveryPolicy {
  core.deliveryGate.savePolicy(
    {
      rootTaskId: rootId,
      profile: 'development',
      enforced: true,
      requiredChecks: [...DELIVERY_BASE_CHECKS],
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    },
    ui()
  )
  return core.deliveryGate.getPolicy(rootId)!
}

export function reviewReport(overrides: Partial<DeliveryGateReviewReport> = {}): DeliveryGateReviewReport {
  return {
    scope: '根任务全部交付范围',
    filesReviewed: ['src/main.ts'],
    findings: [],
    requirements: [{ requirement: '验收标准可核验', status: 'covered', evidence: '任务验收与证据' }],
    conclusion: 'pass',
    summary: '独立审查未发现阻断问题',
    ...overrides
  }
}

export function bugfixReport(overrides: Partial<DeliveryGateBugfixReport> = {}): DeliveryGateBugfixReport {
  return {
    bugSummary: '原错误行为已经复现并修复',
    reproductionSteps: ['执行原复现步骤', '观察期望/实际结果'],
    expectedBehavior: '符合原始需求',
    actualBehavior: '原缺陷触发错误结果',
    preFixEvidence: {
      available: false,
      reason: '修复前未保留可执行日志；如实记录限制',
      alternativeVerification: '当前回归测试、代码变更审查和关联测试通过'
    },
    regressionScopes: ['原 bug 场景', '相关验收路径'],
    limitations: ['修复前 RED 不可重放，不能伪造'],
    conclusion: 'pass',
    ...overrides
  }
}

export function currentRun(core: FlowTaskCore, rootId: string): DeliveryGateRunDetail {
  const overview = core.deliveryGate.getOverview(rootId)
  if (!overview.currentRun) throw new Error('当前没有交付门禁运行')
  return overview.currentRun
}

export async function waitFor<T>(
  read: () => T,
  predicate: (value: T) => boolean,
  timeoutMs = 10_000
): Promise<T> {
  const start = Date.now()
  let value = read()
  while (!predicate(value)) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时')
    await new Promise((resolve) => setTimeout(resolve, 25))
    value = read()
  }
  return value
}

export function unwrapTestCore(test: TestCore): FlowTaskCore {
  return test.core
}

export function fcvmContext() {
  return fcvm()
}

export const deliveryUi = ui
