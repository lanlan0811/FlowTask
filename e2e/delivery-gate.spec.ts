import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { DELIVERY_CHECK_KEYS, type DeliveryGateRunDetail } from '@flowtask/contracts'
import { launchApp, rest, type AppContext } from './app-context'

interface GateOverview {
  currentRun: DeliveryGateRunDetail | null
  completionAllowed: boolean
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
    // 清理时忽略无法调整属性的节点
  }
}

function setupWorkspace(git = false): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-gate-ws-'))
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), "export const answer = 42\n", 'utf8')
  if (git) {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'e2e@flowtask.local'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'FlowTask E2E'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['add', 'src/app.js'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'e2e initial source'], { cwd: dir, stdio: 'ignore' })
  }
  return {
    dir,
    cleanup: () => {
      makeWritableTree(dir)
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }
}

async function createReadyRoot(
  context: AppContext,
  title: string
): Promise<{ rootId: string; criterionId: string }> {
  const root = await rest<{ id: string }>(context, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title,
      acceptanceCriteria: [{ content: '交付结果可核验' }]
    })
  })
  const detail = await rest<{ criteria: Array<{ id: string }> }>(context, `/api/tasks/${root.id}`)
  const criterionId = detail.criteria[0]!.id
  await rest(context, `/api/tasks/${root.id}/evidence`, {
    method: 'POST',
    body: JSON.stringify({
      criterionId,
      kind: 'note',
      title: '端到端证据',
      content: '任务验收与证据均已实际创建'
    })
  })
  await rest(context, `/api/tasks/${root.id}/acceptance`, {
    method: 'POST',
    body: JSON.stringify({
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '通过' }]
    })
  })
  return { rootId: root.id, criterionId }
}

async function openConfigure(page: Page, workspaceRoot: string): Promise<void> {
  await page.getByTestId('delivery-gate-config').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByTestId('gate-workspace').fill(workspaceRoot)
}

async function savePolicy(page: Page): Promise<void> {
  await page.getByTestId('gate-policy-save').click()
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15_000 })
}

async function configureCustomWithOnly(
  page: Page,
  workspaceRoot: string,
  wanted: 'manual_review' | 'unit_test'
): Promise<void> {
  await openConfigure(page, workspaceRoot)
  await page.getByTestId('gate-policy-profile').selectOption('custom')
  for (const key of DELIVERY_CHECK_KEYS) {
    const checkbox = page.getByTestId(`gate-check-toggle-${key}`)
    if (await checkbox.isChecked()) await checkbox.uncheck()
  }
  await page.getByTestId(`gate-check-toggle-${wanted}`).check()
  await savePolicy(page)
  await expect(page.getByTestId('delivery-gate-start')).toBeVisible({ timeout: 15_000 })
}

function gateReview(): Record<string, unknown> {
  return {
    scope: 'E2E 完整交付范围',
    filesReviewed: ['src/app.js'],
    findings: [],
    requirements: [{ requirement: '交付结果可核验', status: 'covered', evidence: '任务证据与交付验证' }],
    conclusion: 'pass',
    summary: 'E2E 结构化审查通过'
  }
}

test('交付门禁页面：配置策略 → 真实 Runner → 结构化审查 → PASS → 日志可查', async () => {
  const workspace = setupWorkspace(true)
  const context = await launchApp()
  const { page } = context
  try {
    const { rootId } = await createReadyRoot(context, 'E2E 交付门禁根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await expect(page.getByRole('heading', { name: '交付门禁', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'E2E 交付门禁根任务' }).first()).toBeVisible()
    await expect(page.getByText('未配置', { exact: true })).toBeVisible()

    await openConfigure(page, workspace.dir)
    await expect(page.getByTestId('gate-policy-profile')).toHaveValue('development')
    await page.getByTestId('gate-check-toggle-unit_test').check()
    await page.getByTestId('gate-command-exe-unit_test').fill(process.execPath)
    await page
      .getByTestId('gate-command-args-unit_test')
      .fill("-e\nconsole.log('gate-e2e-runner-ok'); process.exit(0)")
    await savePolicy(page)
    await expect(page.getByTestId('delivery-gate-start')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')

    await page.getByTestId('delivery-gate-start').click()
    await expect(page.getByTestId('delivery-gate-check-status-unit_test')).toHaveText('通过', {
      timeout: 20_000
    })
    await expect(page.getByTestId('delivery-gate-check-status-code_review')).toHaveText('待验证')
    await expect(page.getByTestId('delivery-gate-check-status-requirement_coverage')).toHaveText('待验证')
    await page.getByTestId('delivery-gate-view-request').click()
    const requestDialog = page.getByTestId('delivery-gate-request-dialog')
    await expect(requestDialog).toBeVisible()
    await expect(requestDialog.getByText('需求覆盖清单（requirementChecklist）')).toBeVisible()
    await expect(requestDialog.getByText('交付结果可核验').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(requestDialog).toBeHidden()

    const overview = await rest<GateOverview>(
      context,
      `/api/delivery-gates/current?rootTaskId=${rootId}`
    )
    expect(overview.currentRun?.status).toBe('validating')
    expect(overview.currentRun?.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe(
      'passed'
    )
    expect(overview.completionAllowed).toBe(false)
    const run = overview.currentRun!
    const review = await rest<DeliveryGateRunDetail>(
      context,
      `/api/delivery-gates/runs/${run.id}/reviews`,
      {
        method: 'POST',
        body: JSON.stringify({
          snapshotHash: run.snapshotHash,
          review: gateReview(),
          relatedTaskIds: [rootId],
          filePaths: ['src/app.js'],
          idempotencyKey: 'e2e-review-0001'
        })
      }
    )
    expect(review.status).toBe('passed')
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('允许 FCVM 完成', {
      timeout: 60_000
    })
    await expect(page.getByTestId('delivery-gate-check-status-code_review')).toHaveText('通过')
    await expect(page.getByTestId('delivery-gate-check-status-requirement_coverage')).toHaveText('通过')

    await page.getByRole('button', { name: '查看日志' }).first().click()
    const logDialog = page.getByRole('dialog')
    await expect(logDialog.getByRole('heading', { name: '执行日志' })).toBeVisible()
    await expect(logDialog.getByText('gate-e2e-runner-ok')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTestId('delivery-gate-history-1')).toBeVisible()
    await expect(page.getByRole('button', { name: /强制通过/ })).toHaveCount(0)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})

test('人工审核只能通过桌面 UI 提交；提交说明后门禁进入 PASS', async () => {
  const workspace = setupWorkspace()
  const context = await launchApp()
  const { page } = context
  try {
    await createReadyRoot(context, 'E2E 人工审核根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await configureCustomWithOnly(page, workspace.dir, 'manual_review')
    await page.getByTestId('delivery-gate-start').click()
    await expect(page.getByTestId('delivery-gate-manual-approve')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')

    await page.getByTestId('delivery-gate-manual-approve').click()
    await expect(page.getByRole('heading', { name: '记录人工审核' })).toBeVisible()
    await page.getByTestId('delivery-gate-manual-note').fill('用户已核对交付结果与证据并确认通过')
    await page.getByTestId('delivery-gate-manual-submit').click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('允许 FCVM 完成', {
      timeout: 15_000
    })
    await expect(page.getByTestId('delivery-gate-check-status-manual_review')).toHaveText('通过')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})

test('必检工程项缺可执行命令时 UI 明确 blocked，不提供跳过放行', async () => {
  const workspace = setupWorkspace()
  const context = await launchApp()
  const { page } = context
  try {
    await createReadyRoot(context, 'E2E 缺配置门禁根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await configureCustomWithOnly(page, workspace.dir, 'unit_test')
    await page.getByTestId('delivery-gate-start').click()
    await expect(page.getByTestId('delivery-gate-check-status-unit_test')).toHaveText('阻断', {
      timeout: 15_000
    })
    await expect(page.getByTestId('delivery-gate-check-unit_test')).toContainText('configuration_missing')
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')
    await expect(page.getByRole('button', { name: /强制通过/ })).toHaveCount(0)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})

test('失败审查进入需要修复：UI 展示失败项、修复关联、任务跳转与历史，不能复用旧结果', async () => {
  const workspace = setupWorkspace()
  const context = await launchApp()
  const { page } = context
  try {
    const { rootId } = await createReadyRoot(context, 'E2E 失败修复门禁根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await openConfigure(page, workspace.dir)
    await savePolicy(page)
    await expect(page.getByTestId('delivery-gate-start')).toBeVisible({ timeout: 15_000 })
    const before = await rest<GateOverview>(
      context,
      `/api/delivery-gates/current?rootTaskId=${rootId}`
    )
    const run = before.currentRun!
    await page.getByTestId('delivery-gate-start').click()
    await expect
      .poll(async () => {
        const current = await rest<GateOverview>(
          context,
          `/api/delivery-gates/current?rootTaskId=${rootId}`
        )
        return current.currentRun?.status
      })
      .toBe('validating')
    await rest(context, `/api/delivery-gates/runs/${run.id}/reviews`, {
      method: 'POST',
      body: JSON.stringify({
        snapshotHash: run.snapshotHash,
        review: {
          scope: 'E2E 失败审查范围',
          findings: [
            {
              title: '交付缺陷',
              severity: 'blocker',
              location: 'src/app.js:1',
              rationale: '存在必须修复的交付缺陷',
              suggestedFix: '修复缺陷并重新验证'
            }
          ],
          requirements: [
            { requirement: '交付结果可核验', status: 'missing', note: '未满足' }
          ],
          conclusion: 'fail'
        },
        relatedTaskIds: [rootId],
        filePaths: ['src/app.js'],
        idempotencyKey: 'e2e-failed-review-0001'
      })
    })
    await expect(page.getByTestId('delivery-gate-check-status-code_review')).toHaveText('失败', {
      timeout: 15_000
    })
    await expect(page.getByTestId('delivery-gate-check-status-requirement_coverage')).toHaveText(
      '失败'
    )
    await expect(page.getByText('修复关联', { exact: true })).toBeVisible()
    await expect(page.getByText('已关联原任务').first()).toBeVisible()
    await expect(page.getByRole('link', { name: '在任务详情查看' }).first()).toBeVisible()
    await expect(page.getByTestId('delivery-gate-history-1')).toContainText('需要修复')
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')
    await expect(page.getByRole('button', { name: /强制通过/ })).toHaveCount(0)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})

test('取消后人工审核保持阻断，UI 可重新验证生成新 attempt', async () => {
  const workspace = setupWorkspace()
  const context = await launchApp()
  const { page } = context
  try {
    const { rootId } = await createReadyRoot(context, 'E2E 取消人工重试根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await openConfigure(page, workspace.dir)
    await page.getByTestId('gate-policy-profile').selectOption('custom')
    for (const key of DELIVERY_CHECK_KEYS) {
      const checkbox = page.getByTestId(`gate-check-toggle-${key}`)
      if (await checkbox.isChecked()) await checkbox.uncheck()
    }
    await page.getByTestId('gate-check-toggle-manual_review').check()
    await page.getByTestId('gate-check-toggle-unit_test').check()
    await page.getByTestId('gate-command-exe-unit_test').fill(process.execPath)
    await page.getByTestId('gate-command-args-unit_test').fill('-e\nsetTimeout(() => {}, 30000)')
    await savePolicy(page)
    await expect(page.getByTestId('delivery-gate-start')).toBeVisible()

    await page.getByTestId('delivery-gate-start').click()
    await expect(page.getByTestId('delivery-gate-cancel')).toBeVisible()
    await page.getByTestId('delivery-gate-cancel').click()
    await expect(page.getByTestId('delivery-gate-manual-approve')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('delivery-gate-manual-approve').click()
    await page.getByTestId('delivery-gate-manual-note').fill('取消后仅记录人工审核，不跳过验证')
    await page.getByTestId('delivery-gate-manual-submit').click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTestId('delivery-gate-retry')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')
    await page.getByTestId('delivery-gate-retry').click()
    await expect(page.getByTestId('delivery-gate-start')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('delivery-gate-history-2')).toBeVisible()
    const overview = await rest<GateOverview>(context, `/api/delivery-gates/current?rootTaskId=${rootId}`)
    expect(overview.currentRun?.attempt).toBe(2)
    expect(overview.currentRun?.status).toBe('requested')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})

test('策略对话框可显式配置选检项（不阻断）', async () => {
  const workspace = setupWorkspace()
  const context = await launchApp()
  const { page } = context
  try {
    const { rootId } = await createReadyRoot(context, 'E2E 可选检查根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await openConfigure(page, workspace.dir)
    await page.getByTestId('gate-policy-profile').selectOption('custom')
    for (const key of DELIVERY_CHECK_KEYS) {
      const checkbox = page.getByTestId(`gate-check-toggle-${key}`)
      if (await checkbox.isChecked()) await checkbox.uncheck()
    }
    await page.getByTestId('gate-check-toggle-task_tree').check()
    await page.getByTestId('gate-check-optional-code_review').check()
    await savePolicy(page)
    const overview = await rest<{
      policy: { requiredChecks: string[]; optionalChecks: string[] } | null
    }>(context, `/api/delivery-gates/current?rootTaskId=${rootId}`)
    expect(overview.policy?.requiredChecks).toEqual(['task_tree'])
    expect(overview.policy?.optionalChecks).toEqual(['code_review'])
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    workspace.cleanup()
  }
})
