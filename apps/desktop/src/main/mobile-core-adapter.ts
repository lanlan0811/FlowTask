import type { FlowTaskCore } from '@flowtask/core'
import {
  MobileCoreTimeoutError,
  MobileCoreUnavailableError,
  type MobileCoreClient
} from './mobile-gateway/core-client'

function translateTransportError(error: unknown): never {
  const candidate = error as { code?: unknown; message?: unknown } | null
  if (candidate && candidate.code === 'INTERNAL_ERROR' && typeof candidate.message === 'string') {
    if (candidate.message === '操作等待后台响应超时，请稍后重试') throw new MobileCoreTimeoutError()
    if (candidate.message === 'FlowTask 后台服务未运行，请稍后重试') {
      throw new MobileCoreUnavailableError()
    }
  }
  throw error
}

/**
 * 主进程适配器：Gateway 仅通过白名单 MobileCoreClient 调用 Core 的 mobile 门面。
 * 真实进程里 core 是 BackendHost RPC Proxy；测试可直接注入真实 Core 或假客户端。
 */
export function createMobileCoreClient(core: Pick<FlowTaskCore, 'mobile'>): MobileCoreClient {
  const mobile = core.mobile
  async function call<T>(action: () => T | Promise<T>): Promise<T> {
    try {
      return await action()
    } catch (error) {
      translateTransportError(error)
    }
  }
  return {
    createTask: (actor, input, idempotencyKey) =>
      call(() => mobile.createTask(actor, input, idempotencyKey)),
    updateTask: (actor, taskId, input) => call(() => mobile.updateTask(actor, taskId, input)),
    reportTaskProgress: (actor, taskId, input, idempotencyKey) =>
      call(() => mobile.reportTaskProgress(actor, taskId, input, idempotencyKey)),
    createIssue: (actor, input, idempotencyKey) =>
      call(() => mobile.createIssue(actor, input, idempotencyKey)),
    createEvidence: (actor, taskId, input, idempotencyKey) =>
      call(() => mobile.createEvidence(actor, taskId, input, idempotencyKey)),
    getDashboard: (permissions) => call(() => mobile.getDashboard(permissions)),
    getAttention: (permissions, query) => call(() => mobile.getAttention(permissions, query)),
    getActivities: (permissions, query) => call(() => mobile.getActivities(permissions, query)),
    listTasks: (permissions, query) => call(() => mobile.listTasks(permissions, query)),
    getTaskTree: (permissions, query) => call(() => mobile.getTaskTree(permissions, query)),
    getTaskDetail: (permissions, taskId) => call(() => mobile.getTaskDetail(permissions, taskId)),
    listIssues: (permissions, query) => call(() => mobile.listIssues(permissions, query)),
    getIssueDetail: (permissions, issueId) => call(() => mobile.getIssueDetail(permissions, issueId)),
    listEvidence: (permissions, taskId, query) =>
      call(() => mobile.listEvidence(permissions, taskId, query)),
    listGitCommits: (permissions, taskId, query) =>
      call(() => mobile.listGitCommits(permissions, taskId, query)),
    listCognitiveSessions: (permissions, query) =>
      call(() => mobile.listCognitiveSessions(permissions, query)),
    getCognitiveSessionDetail: (permissions, sessionId) =>
      call(() => mobile.getCognitiveSessionDetail(permissions, sessionId)),
    listCognitiveCycles: (permissions, sessionId, query) =>
      call(() => mobile.listCognitiveCycles(permissions, sessionId, query)),
    getTaskDeliveryGate: (permissions, taskId) =>
      call(() => mobile.getTaskDeliveryGate(permissions, taskId)),
    listDeliveryGateRuns: (permissions, taskId, query) =>
      call(() => mobile.listDeliveryGateRuns(permissions, taskId, query)),
    getDeliveryGateRunDetail: (permissions, runId) =>
      call(() => mobile.getDeliveryGateRunDetail(permissions, runId)),
    listAudit: (permissions, query) => call(() => mobile.listAudit(permissions, query)),
    getAuditDetail: (permissions, auditId) => call(() => mobile.getAuditDetail(permissions, auditId))
  }
}
