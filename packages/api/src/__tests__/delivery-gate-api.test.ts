import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DELIVERY_BASE_CHECKS,
  type DeliveryGateRunDetail,
  type DeliveryGateReviewReport
} from '@flowtask/contracts'
import { createApiContext, ui, type ApiTestContext } from './helpers'
import { createTools, executeTool, type ToolCallResult } from '../index'

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

function review(overrides: Partial<DeliveryGateReviewReport> = {}): DeliveryGateReviewReport {
  return {
    scope: 'API 测试完整范围',
    findings: [],
    requirements: [{ requirement: '交付可验证', status: 'covered', evidence: '证据齐全' }],
    conclusion: 'pass',
    summary: 'API 审查通过',
    ...overrides
  }
}

function setupGateProject(context: ApiTestContext): {
  rootId: string
  workspaceRoot: string
  run: DeliveryGateRunDetail
} {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-api-gate-ws-'))
  cleanups.push(() => fs.rmSync(workspaceRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }))
  const core = context.core
  const root = core.tasks.create({ title: 'API 门禁根任务', acceptanceCriteria: [{ content: '交付可验证' }] }, ui())
  const criterionId = core.tasks.detail(root.id).criteria[0]!.id
  core.evidence.add(
    { taskId: root.id, criterionId, kind: 'note', title: '验证证据', content: '已真实验证' },
    ui()
  )
  core.acceptance.submit(
    {
      taskId: root.id,
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '通过' }]
    },
    ui()
  )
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
    ui()
  )
  const run = core.deliveryGate.getOverview(root.id).currentRun!
  return { rootId: root.id, workspaceRoot, run }
}

function parseResult<T>(result: ToolCallResult): T {
  const text = result.content.find((item) => item.type === 'text')?.text ?? 'null'
  return JSON.parse(text) as T
}

describe('MCP/REST 交付门禁协议与权限', () => {
  it('第 8 个工具：获取请求、开始验证、只读状态、提交合规报告；伪造确定性/人工/最终状态被拒', async () => {
    const context = createApiContext()
    cleanups.push(context.cleanup)
    const { rootId, run } = setupGateProject(context)
    const tools = createTools(context.core)
    expect(tools).toHaveLength(8)
    expect(tools.map((item) => item.name)).toContain('manage_delivery_gate')

    const requestResult = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'get_request', rootTaskId: rootId },
      { client: 'api-gate-test' }
    )
    expect(requestResult.isError).not.toBe(true)
    const request = parseResult<{ runId: string; requiredChecks: Array<{ checkKey: string }>; instructions: string[] }>(requestResult)
    expect(request.runId).toBe(run.id)
    expect(request.requiredChecks.map((item) => item.checkKey)).toContain('code_review')
    expect(request.instructions.join('\n')).toContain('不得通过 submit_check_result 伪造')

    const started = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'start_validation', runId: run.id },
      { client: 'api-gate-test' }
    )
    expect(started.isError).not.toBe(true)
    expect(parseResult<DeliveryGateRunDetail>(started).status).toBe('validating')

    const forgedCore = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      {
        action: 'submit_check_result',
        runId: run.id,
        snapshotHash: run.snapshotHash,
        checkKey: 'task_tree',
        reportedStatus: 'passed',
        evidenceType: 'ai_review',
        report: review(),
        relatedTaskIds: [],
        filePaths: [],
        idempotencyKey: 'api-forged-core-001'
      },
      { client: 'api-gate-test' }
    )
    expect(forgedCore.isError).toBe(true)
    expect(parseResult<{ error: { code: string } }>(forgedCore).error.code).toBe('DELIVERY_GATE_FORBIDDEN')

    const forgedState = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'set_status', runId: run.id, status: 'passed' },
      { client: 'api-gate-test' }
    )
    expect(forgedState.isError).toBe(true)

    const submitted = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      {
        action: 'submit_review',
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: review(),
        relatedTaskIds: [rootId],
        filePaths: [],
        idempotencyKey: 'api-review-0001'
      },
      { client: 'api-gate-test' }
    )
    expect(submitted.isError).not.toBe(true)
    expect(parseResult<DeliveryGateRunDetail>(submitted).status).toBe('passed')

    const status = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'get_status', rootTaskId: rootId },
      { client: 'api-gate-test' }
    )
    expect(status.isError).not.toBe(true)
    const view = parseResult<{ currentRun: DeliveryGateRunDetail; completionAllowed: boolean }>(status)
    expect(view.currentRun.status).toBe('passed')
    expect(view.completionAllowed).toBe(true)

    const byRun = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'get_status', runId: run.id },
      { client: 'api-gate-test' }
    )
    expect(byRun.isError).not.toBe(true)
    expect(parseResult<{ currentRun: DeliveryGateRunDetail }>(byRun).currentRun.id).toBe(run.id)

    const mixedRequest = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'get_request', runId: run.id, rootTaskId: rootId },
      { client: 'api-gate-test' }
    )
    expect(mixedRequest.isError).toBe(true)
    expect(parseResult<{ error: { code: string } }>(mixedRequest).error.code).toBe('VALIDATION_FAILED')

    const mixedStatus = await executeTool(
      context.core,
      tools,
      'manage_delivery_gate',
      { action: 'get_status', runId: run.id, rootTaskId: rootId },
      { client: 'api-gate-test' }
    )
    expect(mixedStatus.isError).toBe(true)
    expect(parseResult<{ error: { code: string } }>(mixedStatus).error.code).toBe('VALIDATION_FAILED')
  })

  it('认证 REST 路由覆盖查询/开始/报告，未授权被拒；没有策略修改/人工审核/强制通过路由', async () => {
    const context = createApiContext()
    cleanups.push(context.cleanup)
    const { rootId, run } = setupGateProject(context)
    const { app, auth } = context

    const unauth = await app.inject({ method: 'GET', url: `/api/delivery-gates/current?rootTaskId=${rootId}` })
    expect(unauth.statusCode).toBe(401)

    const current = await app.inject({
      method: 'GET',
      url: `/api/delivery-gates/current?rootTaskId=${rootId}`,
      headers: auth
    })
    expect(current.statusCode).toBe(200)
    // 新语义：符合条件的请求由 Core 自动开始，REST 的 start 只作为幂等恢复入口。
    expect(current.json().currentRun.status).toBe('validating')

    const started = await app.inject({
      method: 'POST',
      url: `/api/delivery-gates/runs/${run.id}/start`,
      headers: auth
    })
    expect(started.statusCode).toBe(200)
    expect(started.json().status).toBe('validating')

    const reviewResponse = await app.inject({
      method: 'POST',
      url: `/api/delivery-gates/runs/${run.id}/reviews`,
      headers: auth,
      payload: {
        snapshotHash: run.snapshotHash,
        review: review(),
        relatedTaskIds: [rootId],
        filePaths: [],
        idempotencyKey: 'rest-review-0001'
      }
    })
    expect(reviewResponse.statusCode).toBe(200)
    expect(reviewResponse.json().status).toBe('passed')

    const history = await app.inject({
      method: 'GET',
      url: `/api/delivery-gates/runs?rootTaskId=${rootId}&limit=10`,
      headers: auth
    })
    expect(history.statusCode).toBe(200)
    // 默认自动策略无工作区时已有一个 blocked attempt，配置策略后产生当前 attempt。
    expect(history.json().items).toHaveLength(2)

    const noManualRoute = await app.inject({
      method: 'POST',
      url: `/api/delivery-gates/runs/${run.id}/manual-review`,
      headers: auth,
      payload: { decision: 'approved' }
    })
    expect(noManualRoute.statusCode).toBe(404)
    const noPolicyRoute = await app.inject({
      method: 'PUT',
      url: '/api/delivery-gates/policy',
      headers: auth,
      payload: { profile: 'custom' }
    })
    expect(noPolicyRoute.statusCode).toBe(404)
  })
})
