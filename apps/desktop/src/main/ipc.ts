import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  app,
  clipboard,
  dialog,
  ipcMain,
  type BrowserWindow,
  type OpenDialogOptions
} from 'electron'
import {
  IPC_INVOKE_CHANNEL,
  IPC_METHOD_INPUT_SCHEMAS,
  IpcInvokeRequestSchema,
  CANVAS_BRIDGE_PROTOCOL_VERSION,
  SKILL_ZIP_FILENAME,
  type IpcMethod,
  type McpTransport,
  type WriteContext
} from '@flowtask/contracts'
import { FlowTaskError, isFlowTaskError, type ConfigStore, type FlowTaskCore } from '@flowtask/core'
import type { CanvasBridgeServer, LocalApiServer } from '@flowtask/api'
import { buildMcpConfig } from './mcp-config'
import { configureMcpAgent, listMcpAgents } from './mcp-agents'
import { installAgentSkill, listAgentSkills } from './agent-skills'
import { buildSkillDocView, saveSkillZipWithDialog } from './skill-docs'
import { createDshDesktopController, type DshDesktopController } from './dsh-desktop-controller'
import type { UpdaterManager } from './updater'
import { UpdaterCoreError } from './updater-core'
import type { WallpaperService } from './appearance/wallpaper-service'
import type { WallpaperRotationScheduler } from './appearance/wallpaper-rotation'
import type { MemoryManager } from './memory-manager'
import type { BackendHost } from './backend-host'
import type { AutoStartService } from './autostart'
import type { MobileDesktopController } from './mobile-gateway/desktop-controller'

export interface IpcDependencies {
  core: FlowTaskCore
  api: LocalApiServer
  configStore: ConfigStore
  getWindow: () => BrowserWindow | null
  bridgePath: string
  skillTemplatePath: string
  dshPluginPath: string
  getDshBridge: () => CanvasBridgeServer | null
  updater: UpdaterManager
  dshDesktop?: DshDesktopController
  wallpaperService: WallpaperService
  wallpaperRotation?: WallpaperRotationScheduler
  memoryManager: MemoryManager
  backendHost: BackendHost
  autoStart: AutoStartService
  mobile?: MobileDesktopController | null
  getMobileInitializationError?: () => string | null
}

interface IpcError {
  code: string
  message: string
  details?: unknown
}

type IpcResponse = { ok: true; data: unknown } | { ok: false; error: IpcError }

function errorResponse(error: unknown): IpcResponse {
  if (isFlowTaskError(error) || error instanceof FlowTaskError) {
    return {
      ok: false,
      error: { code: error.code, message: error.message, details: error.details }
    }
  }
  if (error instanceof z.ZodError) {
    return {
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: '参数校验失败',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      }
    }
  }
  return {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '操作失败，请稍后重试' }
  }
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const {
    core,
    api,
    configStore,
    getWindow,
    bridgePath,
    skillTemplatePath,
    dshPluginPath,
    getDshBridge,
    updater,
    dshDesktop,
    wallpaperService,
    wallpaperRotation,
    memoryManager,
    backendHost,
    autoStart,
    mobile,
    getMobileInitializationError
  } = deps
  const wc: WriteContext = { source: 'ui', actor: 'user' }
  const fcvmWc: WriteContext = { source: 'fcvm', actor: 'user' }
  const mcpConfigOptions = (transport: McpTransport) => ({
    transport,
    token: configStore.get().apiToken,
    port: api.port ?? configStore.get().port,
    dataDir: core.dataDir,
    bridgePath,
    executablePath: process.execPath
  })
  const loadSkillTemplate = async (): Promise<string> => {
    try {
      return await readFile(skillTemplatePath, 'utf8')
    } catch {
      throw new FlowTaskError('INTERNAL_ERROR', '内置 FlowTask Skill 模板缺失，请重新安装 FlowTask')
    }
  }
  const mobileService = (): MobileDesktopController => {
    if (!mobile) {
      throw new FlowTaskError(
        'STATE_CONFLICT',
        getMobileInitializationError?.() ?? '移动端访问服务暂不可用'
      )
    }
    return mobile
  }
  const dshDesktopController = dshDesktop ?? createDshDesktopController(dshPluginPath)
  const dshInfo = async () => {
    let pluginVersion = '未构建'
    let enginesDsh: string | null = null
    try {
      const manifest = JSON.parse(
        await readFile(path.join(dshPluginPath, 'package.json'), 'utf8')
      ) as { version?: string; engines?: { dsh?: string } }
      pluginVersion = manifest.version ?? pluginVersion
      enginesDsh = manifest.engines?.dsh ?? null
    } catch {
      // 安装页会如实显示插件未构建，不伪造可安装性
    }
    const bridge = getDshBridge()
    const clients = bridge ? await bridge.listClients() : []
    return {
      pluginDirectory: dshPluginPath,
      pluginVersion,
      enginesDsh,
      bridgeRunning: Boolean(bridge?.endpoint),
      bridgeProtocolVersion: CANVAS_BRIDGE_PROTOCOL_VERSION,
      bridgeEndpoint: bridge?.endpoint ?? null,
      clients
    }
  }

  const view = () =>
    core.settings.view({
      actualPort: api.port,
      serverRunning: api.isRunning
    })
  const catalogWithRotation = async (selection: Parameters<WallpaperService['catalog']>[0]) => {
    const catalog = await wallpaperService.catalog(selection)
    return {
      ...catalog,
      rotation: wallpaperRotation?.status(catalog.items.length) ?? {
        nextChangeAt: null,
        eligibleCount: catalog.items.length
      }
    }
  }
  const withUpdaterErrors = async <T>(action: () => Promise<T> | T): Promise<T> => {
    try {
      return await action()
    } catch (error) {
      if (error instanceof UpdaterCoreError) {
        throw new FlowTaskError('STATE_CONFLICT', error.message)
      }
      throw error
    }
  }

  const handlers: Record<IpcMethod, (input: any) => unknown | Promise<unknown>> = {
    'clipboard.writeText': (input) => {
      clipboard.writeText(input.text)
    },
    'tasks.next': (input) => core.tasks.next(input),
    'tasks.tree': (input) => core.tasks.tree(input),
    'tasks.list': (input) => core.tasks.list(input),
    'tasks.detail': (input) => core.tasks.detail(input.taskId),
    'tasks.create': (input) => core.tasks.create(input, wc),
    'tasks.update': (input) => core.tasks.update(input, wc),
    'tasks.move': (input) => core.tasks.move(input, wc),
    'tasks.delete': (input) => core.tasks.deleteTask(input, wc),
    'tasks.setDependencies': (input) => core.tasks.setDependencies(input, wc),
    'tasks.outlinePreview': (input) => core.tasks.outlinePreview(input),
    'tasks.outlineApply': (input) => core.tasks.outlineApply(input, wc),
    'acceptance.submit': (input) => core.acceptance.submit(input, wc),
    'acceptance.submissions': (input) => core.acceptance.listSubmissions(input),
    'acceptance.addCriterion': (input) => core.acceptance.addCriterion(input, wc),
    'acceptance.updateCriterion': (input) => core.acceptance.updateCriterion(input, wc),
    'acceptance.deleteCriterion': (input) => core.acceptance.deleteCriterion(input, wc),
    'acceptance.mutateCriteria': (input) => core.acceptance.mutateCriteria(input, wc),
    'issues.list': (input) => core.issues.list(input),
    'issues.get': (input) => core.issues.get(input.issueId),
    'issues.create': (input) => core.issues.create(input, wc),
    'issues.update': (input) => core.issues.update(input, wc),
    'issues.verify': (input) => core.issues.verify(input, wc),
    'evidence.list': (input) => core.evidence.list(input),
    'evidence.add': (input) => core.evidence.add(input, wc),
    'evidence.uploadFile': async (input) => {
      const window = getWindow()
      const result = await (window
        ? dialog.showOpenDialog(window, {
            title: '选择附件',
            properties: ['openFile']
          })
        : dialog.showOpenDialog({ title: '选择附件', properties: ['openFile'] }))
      if (result.canceled || result.filePaths.length === 0) {
        throw new FlowTaskError('VALIDATION_FAILED', '已取消选择附件')
      }
      const filePath = result.filePaths[0]
      if (!filePath) throw new FlowTaskError('VALIDATION_FAILED', '未选择附件')
      return core.evidence.uploadFile(input, filePath, wc)
    },
    'evidence.delete': (input) => core.evidence.delete(input, wc),
    'git.bind': (input) => core.git.bindRepo(input, wc),
    'git.commits': (input) => core.git.listCommits(input),
    'git.recordCommit': (input) => core.git.recordCommit(input, wc),
    'git.repoLog': (input) => core.git.repoLog(input),
    'git.show': (input) => core.git.showCommit(input),
    'brainstorm.list': (input) => core.brainstorms.list(input),
    'brainstorm.get': (input) => core.brainstorms.get(input.brainstormId),
    'brainstorm.overview': (input) => core.brainstorms.overview(input.brainstormId),
    'brainstorm.counts': () => core.brainstorms.counts(),
    'brainstorm.readiness': (input) => core.brainstorms.readiness(input.brainstormId),
    'brainstorm.version': (input) => core.brainstorms.version(input.versionId),
    'brainstorm.versionDiff': (input) => core.brainstorms.versionDiff(input),
    'brainstorm.create': (input) => core.brainstorms.create(input, wc),
    'brainstorm.update': (input) => core.brainstorms.update(input, wc),
    'brainstorm.delete': (input) => core.brainstorms.deleteStorm(input, wc),
    'brainstorm.createNode': (input) => core.brainstorms.createNode(input, wc),
    'brainstorm.updateNode': (input) => core.brainstorms.updateNode(input, wc),
    'brainstorm.acceptNode': (input) => core.brainstorms.acceptNode(input, wc),
    'brainstorm.rejectNode': (input) => core.brainstorms.rejectNode(input, wc),
    'brainstorm.acceptSubtree': (input) => core.brainstorms.acceptSubtree(input, wc),
    'brainstorm.mergeNodes': (input) => core.brainstorms.mergeNodes(input, wc),
    'brainstorm.vote': (input) => core.brainstorms.vote(input, wc),
    'brainstorm.moveNode': (input) => core.brainstorms.moveNode(input, wc),
    'brainstorm.deleteNode': (input) => core.brainstorms.deleteNode(input, wc),
    'brainstorm.undo': (input) => core.brainstorms.undo(input, wc),
    'brainstorm.traceability': (input) => core.brainstorms.traceability(input.brainstormId),
    'brainstorm.similarGroups': (input) => core.brainstorms.similarProposals(input.brainstormId),
    'brainstorm.startRound': (input) => core.brainstorms.startRound(input, wc),
    'brainstorm.closeRound': (input) => core.brainstorms.closeRound(input, wc),
    'brainstorm.finalize': (input) => core.brainstorms.finalize(input, wc),
    'brainstorm.fork': (input) => core.brainstorms.fork(input, wc),
    'brainstorm.generatePreview': (input) => core.brainstorms.generatePreview(input),
    'brainstorm.generateTasks': (input) => core.brainstorms.generateTasks(input, wc),
    'templates.list': (input) => core.templates.list(input),
    'templates.get': (input) => core.templates.get(input.templateId),
    'templates.createFromTask': (input) => core.templates.createFromTask(input, wc),
    'templates.update': (input) => core.templates.update(input, wc),
    'templates.delete': (input) => core.templates.delete(input.templateId, wc),
    'templates.apply': (input) => core.templates.apply(input, wc),
    'logs.audit': (input) => core.logs.audit(input),
    'logs.auditDetail': (input) => core.logs.auditDetail(input.logId),
    'logs.integrations': (input) => core.logs.integrations(input),
    'logs.notifications': (input) => core.logs.notifications(input),
    'logs.rollbackPreview': (input) => core.logs.previewRollback(input.logId),
    'logs.rollback': (input) => core.logs.rollback(input.logId, wc),
    'appearance.bootstrap': () => configStore.get().preferences,
    'appearance.catalog': () =>
      catalogWithRotation(configStore.get().preferences.wallpaper),
    'appearance.importWallpaper': async () => {
      const window = getWindow()
      const options: OpenDialogOptions = {
        title: '选择壁纸图片或 MP4 视频',
        properties: ['openFile'],
        filters: [
          {
            name: '图片或 MP4 视频',
            extensions: [
              'png',
              'jpg',
              'jpeg',
              'webp',
              'avif',
              'gif',
              'bmp',
              'ico',
              'tif',
              'tiff',
              'heic',
              'heif',
              'svg',
              'mp4'
            ]
          },
          { name: '所有文件', extensions: ['*'] }
        ]
      }
      const result = await (window
        ? dialog.showOpenDialog(window, options)
        : dialog.showOpenDialog(options))
      if (result.canceled || result.filePaths.length === 0) {
        return {
          cancelled: true,
          imported: null,
          catalog: await catalogWithRotation(configStore.get().preferences.wallpaper)
        }
      }
      const filePath = result.filePaths[0]
      if (!filePath) {
        return {
          cancelled: true,
          imported: null,
          catalog: await catalogWithRotation(configStore.get().preferences.wallpaper)
        }
      }
      const imported = await wallpaperService.importFromPath(filePath)
      const updated = await core.settings.updatePreferences(
        { wallpaper: { source: 'imported', id: imported.id } },
        wc
      )
      await wallpaperRotation?.refresh()
      const catalog = await catalogWithRotation(updated.preferences.wallpaper)
      return { cancelled: false, imported, catalog }
    },
    'appearance.deleteWallpaper': async (input) => {
      const before = configStore.get().preferences.wallpaper
      const wasSelected =
        before.source === 'imported' && before.id === input.wallpaperId
      await wallpaperService.deleteImported(input.wallpaperId)
      if (!wasSelected) {
        await wallpaperRotation?.refresh()
        return catalogWithRotation(before)
      }
      const probe = await wallpaperService.catalog(before)
      const nextSelection = probe.defaultId
        ? ({ source: 'bundled', id: null } as const)
        : ({ source: 'none' } as const)
      core.settings.updatePreferences({ wallpaper: nextSelection }, wc)
      await wallpaperRotation?.refresh()
      return catalogWithRotation(nextSelection)
    },
    'settings.get': () => view(),
    'autostart.get': () => autoStart.getState(),
    'autostart.set': (input) => autoStart.setEnabled(input.enabled),
    'settings.updatePreferences': async (input) => {
      const updated = core.settings.updatePreferences(input, wc)
      updater.refreshPreferences()
      if (input.wallpaper !== undefined || input.wallpaperRotation !== undefined) {
        await wallpaperRotation?.refresh()
      }
      return updated
    },
    'settings.rotateToken': () => {
      core.settings.rotateToken(wc)
      return view()
    },
    'settings.setPort': async (input) => {
      const previousPort = configStore.get().port
      if (input.port !== previousPort) {
        core.settings.setPort(input.port, wc)
        if (api.isRunning) {
          await api.stop()
          try {
            await api.start()
          } catch (error) {
            core.settings.setPort(previousPort, wc)
            await api.start().catch(() => undefined)
            throw error
          }
        }
      }
      return view()
    },
    'settings.backupNow': () => core.settings.backupNow(wc),
    'mobile.getStatus': () => mobileService().getSnapshot(),
    'mobile.enable': async (input) => mobileService().enable(input),
    'mobile.disable': async () => mobileService().disable(),
    'mobile.refreshChallenge': async () => mobileService().refreshChallenge(),
    'mobile.approveRequest': async (input) => mobileService().approveRequest(input),
    'mobile.rejectRequest': async (input) => mobileService().rejectRequest(input.requestId),
    'mobile.updatePermissions': async (input) =>
      mobileService().updatePermissions(input.deviceId, input.permissions),
    'mobile.revokeDevice': async (input) => mobileService().revokeDevice(input.deviceId),
    'mobile.deleteDeviceRecord': async (input) =>
      mobileService().deleteDeviceRecord(input.deviceId),
    'mobile.disconnectDevice': async (input) => mobileService().disconnectDevice(input.deviceId),
    'mobile.rotateSecurityIdentity': async () => mobileService().rotateSecurityIdentity(),
    'settings.mcpConfig': (input) => buildMcpConfig(mcpConfigOptions(input.transport)),
    'settings.mcpAgents': (input) =>
      listMcpAgents(mcpConfigOptions(input.transport)),
    'settings.configureMcpAgent': (input) =>
      configureMcpAgent(input.agent, mcpConfigOptions(input.transport)),
    'settings.agentSkills': async () => listAgentSkills(await loadSkillTemplate()),
    'settings.installAgentSkill': async (input) =>
      installAgentSkill(input.agent, await loadSkillTemplate()),
    'skillDocs.get': async () => buildSkillDocView(await loadSkillTemplate()),
    'skillDocs.downloadZip': async () => {
      const content = await loadSkillTemplate()
      const window = getWindow()
      return saveSkillZipWithDialog(content, {
        defaultPath: path.join(app.getPath('downloads'), SKILL_ZIP_FILENAME),
        choosePath: (options) =>
          window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options)
      })
    },
    'dsh.info': () => dshInfo(),
    'dsh.desktopStatus': () => dshDesktopController.status(),
    'dsh.installPlugin': () => dshDesktopController.install(),
    'dsh.createPairing': () => {
      const bridge = getDshBridge()
      if (!bridge?.endpoint) {
        throw new FlowTaskError('STATE_CONFLICT', 'FlowTask 画布桥尚未运行，无法生成配对码')
      }
      return bridge.createPairingCode()
    },
    'dsh.revokeClient': async (input) => {
      const bridge = getDshBridge()
      if (!bridge?.endpoint) {
        throw new FlowTaskError('STATE_CONFLICT', 'FlowTask 画布桥尚未运行')
      }
      if (!(await bridge.revokeClient(input.clientId))) {
        throw new FlowTaskError('NOT_FOUND', '配对的 DSH 客户端不存在')
      }
      return { revoked: true }
    },
    'updater.status': () => updater.getState(),
    'updater.check': () => withUpdaterErrors(() => updater.check('manual')),
    'updater.download': () => withUpdaterErrors(() => updater.download()),
    'updater.install': () => withUpdaterErrors(() => updater.install()),
    'cognitive.list': (input) => core.cognitive.listSessions(input),
    'cognitive.get': (input) => core.cognitive.getSession(input.sessionId),
    'cognitive.create': (input) => core.cognitive.createSession(input, fcvmWc),
    'cognitive.start': (input) =>
      core.cognitive.start(input.sessionId, input.requestId, fcvmWc),
    'cognitive.pause': (input) =>
      core.cognitive.pause(input.sessionId, input.requestId, fcvmWc),
    'cognitive.resume': (input) =>
      core.cognitive.resume(input.sessionId, input.requestId, fcvmWc),
    'cognitive.halt': (input) =>
      core.cognitive.halt(input.sessionId, input.requestId, fcvmWc),
    'cognitive.step': (input) =>
      core.cognitive.step(input.sessionId, input.requestId, fcvmWc),
    'cognitive.reassess': (input) =>
      core.cognitive.reassess(input.sessionId, input.requestId, fcvmWc),
    'cognitive.cycles': (input) => core.cognitive.listCycles(input),
    'cognitive.decisions': (input) => core.cognitive.listDecisions(input),
    'cognitive.signals': (input) => core.cognitive.listSignals(input),
    'cognitive.checkpoints': (input) => core.cognitive.listCheckpoints(input),
    'cognitive.rootControl': (input) => core.cognitive.rootControl(input.rootTaskId),
    'cognitive.setRootMode': (input) => core.cognitive.setRootMode(input, fcvmWc),
    'cognitive.takeOver': (input) =>
      core.cognitive.takeOver(input.sessionId, input.requestId, fcvmWc),
    'cognitive.handBack': (input) =>
      core.cognitive.handBack(input.sessionId, input.requestId, fcvmWc),
    'cognitive.rearm': (input) => core.cognitive.rearmAutomation(input, fcvmWc),
    'cognitive.automationJobs': (input) => core.cognitive.listAutomationJobs(input),
    'deliveryGate.overview': (input) => core.deliveryGate.refreshOverview(input.rootTaskId),
    'deliveryGate.history': (input) => core.deliveryGate.listRuns(input),
    'deliveryGate.run': (input) => core.deliveryGate.getRunDetail(input.runId),
    'deliveryGate.request': (input) => core.deliveryGate.getRequest(input),
    'deliveryGate.savePolicy': (input) => core.deliveryGate.savePolicy(input, wc),
    'deliveryGate.removePolicy': (input) => core.deliveryGate.removePolicy(input.rootTaskId, wc),
    'deliveryGate.start': (input) => core.deliveryGate.startValidation(input.runId, wc),
    'deliveryGate.cancel': (input) => core.deliveryGate.cancelValidation(input.runId, wc),
    'deliveryGate.retry': (input) => core.deliveryGate.retryRun(input.runId, wc),
    'deliveryGate.manualReview': (input) => core.deliveryGate.submitManualReview(input, wc),
    'deliveryGate.executionLog': (input) => core.deliveryGate.getExecutionLog(input.executionId),
    'deliveryGate.pickWorkspace': async () => {
      const window = getWindow()
      const result = await (window
        ? dialog.showOpenDialog(window, { title: '选择交付验证工作区', properties: ['openDirectory'] })
        : dialog.showOpenDialog({ title: '选择交付验证工作区', properties: ['openDirectory'] }))
      return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0] ?? null
    },
    'deliveryGate.pickExecutable': async () => {
      const window = getWindow()
      const result = await (window
        ? dialog.showOpenDialog(window, { title: '选择 Runner 可执行文件', properties: ['openFile'] })
        : dialog.showOpenDialog({ title: '选择 Runner 可执行文件', properties: ['openFile'] }))
      return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0] ?? null
    },
    'memory.status': () => memoryManager.status(),
    'memory.optimize': () => memoryManager.optimize('manual'),
    'backend.status': () => backendHost.getStatus(),
    'backend.retry': () => backendHost.retry()
  }

  ipcMain.handle(IPC_INVOKE_CHANNEL, async (event, rawRequest: unknown): Promise<IpcResponse> => {
    try {
      const window = getWindow()
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      ) {
        return {
          ok: false,
          error: { code: 'FORBIDDEN', message: '拒绝来自未知窗口的 IPC 调用' }
        }
      }
      const request = IpcInvokeRequestSchema.parse(rawRequest)
      if (!Object.hasOwn(IPC_METHOD_INPUT_SCHEMAS, request.method)) {
        return {
          ok: false,
          error: { code: 'VALIDATION_FAILED', message: '未知的 IPC 方法' }
        }
      }
      const method = request.method as IpcMethod
      const schema = IPC_METHOD_INPUT_SCHEMAS[method]
      const input = schema.parse(request.input ?? {})
      const data = await handlers[method](input)
      return { ok: true, data: data ?? null }
    } catch (error) {
      return errorResponse(error)
    }
  })

}
