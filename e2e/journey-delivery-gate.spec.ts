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
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const answer = 42\n', 'utf8')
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

async function createReadyRoot(context: AppContext, title: string): Promise<string> {
  const root = await rest<{ id: string }>(context, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title,
      acceptanceCriteria: [{ content: '交付结果可核验' }]
    })
  })
  const detail = await rest<{
    criteria: Array<{ id: string }>
  }>(context, `/api/tasks/${root.id}`)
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
  return root.id
}

async function openConfigure(page: Page, workspaceRoot: string): Promise<void> {
  await page.getByTestId('delivery-gate-config').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByTestId('gate-workspace').fill(workspaceRoot)
}

async function savePolicy(page: Page): Promise<void> {
  await page.getByTestId('gate-policy-save').click({ noWaitAfter: true })
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15_000 })
}

async function configureCustomManualWithSlowRunner(
  page: Page,
  workspaceRoot: string
): Promise<void> {
  await openConfigure(page, workspaceRoot)
  await page.getByTestId('gate-policy-profile').selectOption('custom')
  for (const key of DELIVERY_CHECK_KEYS) {
    const checkbox = page.getByTestId(`gate-check-toggle-${key}`)
    if (await checkbox.isChecked()) await checkbox.uncheck()
  }
  await page.getByTestId('gate-check-toggle-manual_review').check()
  await page.getByTestId('gate-check-toggle-unit_test').check()
  await page.getByTestId('gate-command-exe-unit_test').fill(process.execPath)
  await page
    .getByTestId('gate-command-args-unit_test')
    .fill("-e\nsetTimeout(() => {}, 3000); console.log('cancel-before-complete')")
  await savePolicy(page)
  await expect(page.getByTestId('delivery-gate-cancel')).toBeVisible({ timeout: 15_000 })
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

test('journey 4：真实门禁 Runner、结构化审查与人工审核边界', async () => {
  const workspace = setupWorkspace(true)
  const context = await launchApp()
  let manualContext: AppContext | null = null
  const manualWorkspace = setupWorkspace()
  try {
    const { page } = context
    const rootId = await createReadyRoot(context, 'E2E 交付门禁根任务')
    await page.getByTestId('nav-delivery-gate').click()
    await expect(page.getByRole('heading', { name: '交付门禁', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'E2E 交付门禁根任务' }).first()).toBeVisible()
    await expect(page.getByText('自动强制', { exact: true })).toBeVisible()
    await expect(page.getByTestId('delivery-gate-workspace-error')).toContainText('尚未绑定交付工作区')

    await openConfigure(page, workspace.dir)
    await expect(page.getByTestId('gate-policy-profile')).toHaveValue('development')
    await page.getByTestId('gate-check-toggle-unit_test').check()
    await page.getByTestId('gate-command-exe-unit_test').fill(process.execPath)
    await page
      .getByTestId('gate-command-args-unit_test')
      .fill("-e\nconsole.log('gate-e2e-runner-ok'); process.exit(0)")
    await savePolicy(page)
    await expect(page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')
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
    expect(overview.currentRun?.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe('passed')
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
    await expect(page.getByTestId('delivery-gate-history-2')).toBeVisible()
    await expect(page.getByRole('button', { name: /强制通过/ })).toHaveCount(0)

    await context.close()
    manualContext = await launchApp()
    await createReadyRoot(manualContext, 'E2E 人工审核根任务')
    await manualContext.page.getByTestId('nav-delivery-gate').click()
    await configureCustomManualWithSlowRunner(manualContext.page, manualWorkspace.dir)
    await manualContext.page.getByTestId('delivery-gate-cancel').click()
    await expect(manualContext.page.getByTestId('delivery-gate-revalidation-needed')).toContainText(
      '已由用户取消',
      { timeout: 15_000 }
    )
    await expect(manualContext.page.getByTestId('delivery-gate-retry')).toBeVisible({
      timeout: 15_000
    })
    await expect(manualContext.page.getByTestId('delivery-gate-manual-approve')).toHaveCount(0)
    await expect(manualContext.page.getByTestId('delivery-gate-manual-reject')).toHaveCount(0)
    await manualContext.page.getByTestId('delivery-gate-retry').click()
    await expect(manualContext.page.getByTestId('delivery-gate-manual-approve')).toBeVisible({
      timeout: 15_000
    })
    await expect(manualContext.page.getByTestId('delivery-gate-revalidation-needed')).toHaveCount(0)
    await expect(manualContext.page.getByTestId('delivery-gate-completion')).toHaveText('门禁尚未通过')
    await manualContext.page.getByTestId('delivery-gate-manual-approve').click()
    await expect(manualContext.page.getByRole('heading', { name: '记录人工审核' })).toBeVisible()
    await manualContext.page
      .getByTestId('delivery-gate-manual-note')
      .fill('用户已核对交付结果与证据并确认通过')
    await manualContext.page.getByTestId('delivery-gate-manual-submit').click()
    await expect(manualContext.page.getByRole('dialog')).toBeHidden()
    await expect(manualContext.page.getByTestId('delivery-gate-completion')).toHaveText('允许 FCVM 完成', {
      timeout: 15_000
    })
    await expect(manualContext.page.getByTestId('delivery-gate-check-status-manual_review')).toHaveText('通过')
    expect(context.consoleErrors).toEqual([])
    expect(manualContext.consoleErrors).toEqual([])
  } finally {
    await manualContext?.close().catch(() => undefined)
    await context.close()
    manualWorkspace.cleanup()
    workspace.cleanup()
  }
})
