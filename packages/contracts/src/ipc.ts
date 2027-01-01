import { z } from 'zod'
import {
  DshBridgeRevokeClientInputSchema,
  DshPluginIdSchema,
  type DshBridgePairingCode,
  type DshBridgePluginInfo,
  type DshDesktopCatalogStatus,
  type DshPluginId,
  type DshDesktopStatus
} from './dsh-bridge'
import {
  AddCriterionInputSchema,
  DeleteCriterionInputSchema,
  ListAcceptanceSubmissionsInputSchema,
  MutateCriteriaInputSchema,
  SubmitAcceptanceInputSchema,
  UpdateCriterionInputSchema,
  type AcceptanceCriterion,
  type AcceptanceSubmission
} from './acceptance'
import {
  AppearanceEmptyInputSchema,
  DeleteWallpaperInputSchema,
  type AppearanceCatalog,
  type AppearanceImportResult
} from './appearance'
import {
  AutoStartGetInputSchema,
  AutoStartSetInputSchema,
  type AutoStartState
} from './autostart'
import {
  AcceptBrainstormNodeInputSchema,
  BrainstormIdInputSchema,
  BrainstormMergeNodesInputSchema,
  BrainstormMoveNodeInputSchema,
  BrainstormNodeActionInputSchema,
  BrainstormVersionDiffInputSchema,
  BrainstormVersionInputSchema,
  BrainstormVoteInputSchema,
  CloseBrainstormRoundInputSchema,
  CreateBrainstormInputSchema,
  CreateBrainstormNodeInputSchema,
  DeleteBrainstormInputSchema,
  FinalizeBrainstormInputSchema,
  ForkBrainstormInputSchema,
  GenerateBrainstormTasksInputSchema,
  GenerateTasksPreviewInputSchema,
  ListBrainstormsInputSchema,
  RejectBrainstormNodeInputSchema,
  StartBrainstormRoundInputSchema,
  UndoBrainstormInputSchema,
  UpdateBrainstormInputSchema,
  UpdateBrainstormNodeInputSchema,
  type Brainstorm,
  type BrainstormCounts,
  type BrainstormDeleteResult,
  type BrainstormDetail,
  type BrainstormGenerationPreview,
  type BrainstormGenerationResult,
  type BrainstormNode,
  type BrainstormOverview,
  type BrainstormReadiness,
  type BrainstormRound,
  type BrainstormSimilarGroups,
  type BrainstormTraceability,
  type BrainstormVersion,
  type BrainstormVersionDiff
} from './brainstorm'
import {
  AddEvidenceInputSchema,
  DeleteEvidenceInputSchema,
  ListEvidenceInputSchema,
  UploadEvidenceInputSchema,
  type Evidence
} from './evidence'
import {
  BackendRetryInputSchema,
  BackendStatusInputSchema,
  type BackendStatus
} from './backend'
import {
  DeliveryGateExecutionLogInputSchema,
  DeliveryGateLookupInputSchema,
  DeliveryGateOverviewInputSchema,
  DeliveryGateRemovePolicyInputSchema,
  DeliveryGateRetryInputSchema,
  DeliveryGateRunIdInputSchema,
  ListDeliveryGateRunsInputSchema,
  SaveDeliveryPolicyInputSchema,
  SubmitDeliveryManualReviewInputSchema,
  type DeliveryGateExecutionLog,
  type DeliveryGateHistory,
  type DeliveryGateOverview,
  type DeliveryGateRequest,
  type DeliveryGateRunDetail
} from './delivery-gate'
import {
  BindGitRepoInputSchema,
  GitRepoLogInputSchema,
  GitShowInputSchema,
  ListGitCommitsInputSchema,
  RecordGitCommitInputSchema,
  type GitCommit,
  type GitLogEntry,
  type GitRepo,
  type GitShowResult
} from './git'
import {
  CreateIssueInputSchema,
  IssueIdInputSchema,
  ListIssuesInputSchema,
  UpdateIssueInputSchema,
  VerifyIssueInputSchema,
  type IssueDetail,
  type IssueSummary
} from './issue'
import {
  CognitiveRootTaskInputSchema,
  CognitiveSessionActionInputSchema,
  CognitiveSessionIdInputSchema,
  CreateCognitiveSessionInputSchema,
  ListCognitiveAutomationJobsInputSchema,
  ListCognitiveRecordsInputSchema,
  ListCognitiveSessionsInputSchema,
  RearmCognitiveAutomationInputSchema,
  SetCognitiveRootModeInputSchema,
  type CognitiveAutomationJob,
  type CognitiveCheckpoint,
  type CognitiveCycle,
  type CognitiveDecisionRecord,
  type CognitiveRootControl,
  type CognitiveSession,
  type CognitiveSessionDetail,
  type CognitiveSignal
} from './cognitive'
import {
  AuditLogIdInputSchema,
  ListAuditLogsInputSchema,
  ListIntegrationLogsInputSchema,
  ListNotificationLogsInputSchema,
  type AuditLog,
  type AuditLogPage,
  type IntegrationLogPage,
  type NotificationLogPage,
  type RollbackPreview,
  type RollbackResult
} from './logs'
import {
  AgentSkillsInputSchema,
  BackupNowInputSchema,
  ConfigureMcpAgentInputSchema,
  InstallAgentSkillInputSchema,
  McpConfigInputSchema,
  McpAgentsInputSchema,
  RotateTokenInputSchema,
  SetPortInputSchema,
  SettingsGetInputSchema,
  UpdatePreferencesInputSchema,
  type AgentSkillInstallResult,
  type AgentSkillView,
  type AppPreferences,
  type BackupResult,
  type McpAgentConfigureResult,
  type McpAgentView,
  type McpConfigView,
  type SettingsView
} from './settings'
import {
  SkillDocsInputSchema,
  type SkillDocView,
  type SkillZipDownloadResult
} from './skill-docs'
import {
  UpdaterCheckInputSchema,
  UpdaterDownloadInputSchema,
  UpdaterInstallInputSchema,
  UpdaterStatusInputSchema,
  type UpdaterState
} from './updater'
import {
  MemoryOptimizeInputSchema,
  MemoryStatusInputSchema,
  type MemoryOptimizationEvent,
  type MemoryStatus
} from './memory'
import {
  ApplyOutlineInputSchema,
  ApplyTemplateInputSchema,
  CreateTemplateFromTaskInputSchema,
  ListTemplatesInputSchema,
  ParseOutlineInputSchema,
  TemplateIdInputSchema,
  UpdateTemplateInputSchema,
  type OutlineApplicationResult,
  type OutlinePreview,
  type TaskTemplate,
  type TemplateApplicationResult
} from './template'
import {
  CreateTaskInputSchema,
  DeleteTaskInputSchema,
  ListTasksInputSchema,
  MoveTaskInputSchema,
  NextTaskInputSchema,
  SetDependenciesInputSchema,
  TaskIdInputSchema,
  TreeQuerySchema,
  UpdateTaskInputSchema,
  type NextTaskResult,
  type Task,
  type TaskDeleteResult,
  type TaskDetail,
  type TaskListResult,
  type TaskTreeNode
} from './task'
import {
  MobileApproveRequestInputSchema,
  MobileDeviceIdInputSchema,
  MobileEmptyInputSchema,
  MobileEnableInputSchema,
  MobileRequestIdInputSchema,
  MobileUpdatePermissionsInputSchema,
  type MobileAccessSnapshot,
  type MobileApproveRequestInput,
  type MobileDeviceIdInput,
  type MobileEmptyInput,
  type MobileEnableInput,
  type MobileRequestIdInput,
  type MobileUpdatePermissionsInput
} from './mobile'
import type { DomainEvent } from './common'

const CLIPBOARD_TEXT_MAX_LENGTH = 256 * 1024

/** 桌面端只写剪贴板：不开放读取，并限制单次写入量。 */
export const ClipboardWriteTextInputSchema = z
  .object({ text: z.string().min(1).max(CLIPBOARD_TEXT_MAX_LENGTH) })
  .strict()
export type ClipboardWriteTextInput = z.infer<typeof ClipboardWriteTextInputSchema>

/**
 * 所有 IPC 方法都在这里白名单登记，并附上统一的输入 schema。
 * preload 只能按域暴露这些方法；main 侧对每个调用再做一次 Zod 校验。
 */
export const IPC_METHOD_INPUT_SCHEMAS = {
  'clipboard.writeText': ClipboardWriteTextInputSchema,
  'tasks.next': NextTaskInputSchema,
  'tasks.tree': TreeQuerySchema,
  'tasks.list': ListTasksInputSchema,
  'tasks.detail': TaskIdInputSchema,
  'tasks.create': CreateTaskInputSchema,
  'tasks.update': UpdateTaskInputSchema,
  'tasks.move': MoveTaskInputSchema,
  'tasks.delete': DeleteTaskInputSchema,
  'tasks.setDependencies': SetDependenciesInputSchema,
  'tasks.outlinePreview': ParseOutlineInputSchema,
  'tasks.outlineApply': ApplyOutlineInputSchema,
  'acceptance.submit': SubmitAcceptanceInputSchema,
  'acceptance.submissions': ListAcceptanceSubmissionsInputSchema,
  'acceptance.addCriterion': AddCriterionInputSchema,
  'acceptance.updateCriterion': UpdateCriterionInputSchema,
  'acceptance.deleteCriterion': DeleteCriterionInputSchema,
  'acceptance.mutateCriteria': MutateCriteriaInputSchema,
  'issues.list': ListIssuesInputSchema,
  'issues.get': IssueIdInputSchema,
  'issues.create': CreateIssueInputSchema,
  'issues.update': UpdateIssueInputSchema,
  'issues.verify': VerifyIssueInputSchema,
  'evidence.list': ListEvidenceInputSchema,
  'evidence.add': AddEvidenceInputSchema,
  'evidence.uploadFile': UploadEvidenceInputSchema,
  'evidence.delete': DeleteEvidenceInputSchema,
  'git.bind': BindGitRepoInputSchema,
  'git.commits': ListGitCommitsInputSchema,
  'git.recordCommit': RecordGitCommitInputSchema,
  'git.repoLog': GitRepoLogInputSchema,
  'git.show': GitShowInputSchema,
  'brainstorm.list': ListBrainstormsInputSchema,
  'brainstorm.get': BrainstormIdInputSchema,
  'brainstorm.create': CreateBrainstormInputSchema,
  'brainstorm.update': UpdateBrainstormInputSchema,
  'brainstorm.delete': DeleteBrainstormInputSchema,
  'brainstorm.createNode': CreateBrainstormNodeInputSchema,
  'brainstorm.updateNode': UpdateBrainstormNodeInputSchema,
  'brainstorm.acceptNode': AcceptBrainstormNodeInputSchema,
  'brainstorm.rejectNode': RejectBrainstormNodeInputSchema,
  'brainstorm.finalize': FinalizeBrainstormInputSchema,
  'brainstorm.fork': ForkBrainstormInputSchema,
  'brainstorm.generatePreview': GenerateTasksPreviewInputSchema,
  'brainstorm.generateTasks': GenerateBrainstormTasksInputSchema,
  'brainstorm.overview': BrainstormIdInputSchema,
  'brainstorm.counts': z.object({}).strict(),
  'brainstorm.readiness': BrainstormIdInputSchema,
  'brainstorm.version': BrainstormVersionInputSchema,
  'brainstorm.versionDiff': BrainstormVersionDiffInputSchema,
  'brainstorm.startRound': StartBrainstormRoundInputSchema,
  'brainstorm.closeRound': CloseBrainstormRoundInputSchema,
  'brainstorm.acceptSubtree': BrainstormNodeActionInputSchema,
  'brainstorm.mergeNodes': BrainstormMergeNodesInputSchema,
  'brainstorm.vote': BrainstormVoteInputSchema,
  'brainstorm.moveNode': BrainstormMoveNodeInputSchema,
  'brainstorm.deleteNode': BrainstormNodeActionInputSchema,
  'brainstorm.undo': UndoBrainstormInputSchema,
  'brainstorm.traceability': BrainstormIdInputSchema,
  'brainstorm.similarGroups': BrainstormIdInputSchema,
  'templates.list': ListTemplatesInputSchema,
  'templates.get': TemplateIdInputSchema,
  'templates.createFromTask': CreateTemplateFromTaskInputSchema,
  'templates.update': UpdateTemplateInputSchema,
  'templates.delete': TemplateIdInputSchema,
  'templates.apply': ApplyTemplateInputSchema,
  'logs.audit': ListAuditLogsInputSchema,
  'logs.auditDetail': AuditLogIdInputSchema,
  'logs.integrations': ListIntegrationLogsInputSchema,
  'logs.notifications': ListNotificationLogsInputSchema,
  'logs.rollbackPreview': AuditLogIdInputSchema,
  'logs.rollback': AuditLogIdInputSchema,
  'appearance.bootstrap': AppearanceEmptyInputSchema,
  'appearance.catalog': AppearanceEmptyInputSchema,
  'appearance.importWallpaper': AppearanceEmptyInputSchema,
  'appearance.deleteWallpaper': DeleteWallpaperInputSchema,
  'settings.get': SettingsGetInputSchema,
  'settings.updatePreferences': UpdatePreferencesInputSchema,
  'settings.rotateToken': RotateTokenInputSchema,
  'settings.setPort': SetPortInputSchema,
  'settings.backupNow': BackupNowInputSchema,
  'settings.mcpConfig': McpConfigInputSchema,
  'settings.mcpAgents': McpAgentsInputSchema,
  'settings.configureMcpAgent': ConfigureMcpAgentInputSchema,
  'settings.agentSkills': AgentSkillsInputSchema,
  'settings.installAgentSkill': InstallAgentSkillInputSchema,
  'mobile.getStatus': MobileEmptyInputSchema,
  'mobile.enable': MobileEnableInputSchema,
  'mobile.disable': MobileEmptyInputSchema,
  'mobile.refreshChallenge': MobileEmptyInputSchema,
  'mobile.approveRequest': MobileApproveRequestInputSchema,
  'mobile.rejectRequest': MobileRequestIdInputSchema,
  'mobile.updatePermissions': MobileUpdatePermissionsInputSchema,
  'mobile.revokeDevice': MobileDeviceIdInputSchema,
  'mobile.deleteDeviceRecord': MobileDeviceIdInputSchema,
  'mobile.disconnectDevice': MobileDeviceIdInputSchema,
  'mobile.rotateSecurityIdentity': MobileEmptyInputSchema,
  'skillDocs.get': SkillDocsInputSchema,
  'skillDocs.downloadZip': SkillDocsInputSchema,
  'dsh.info': z.object({}).strict(),
  'dsh.desktopStatus': z.object({}).strict(),
  'dsh.installPlugin': z.object({}).strict(),
  'dsh.desktopPlugins': z.object({}).strict(),
  'dsh.installDesktopPlugin': z.object({ pluginId: DshPluginIdSchema }).strict(),
  'dsh.createPairing': z.object({}).strict(),
  'dsh.revokeClient': DshBridgeRevokeClientInputSchema,
  'updater.status': UpdaterStatusInputSchema,
  'updater.check': UpdaterCheckInputSchema,
  'updater.download': UpdaterDownloadInputSchema,
  'updater.install': UpdaterInstallInputSchema,
  'cognitive.list': ListCognitiveSessionsInputSchema,
  'cognitive.get': CognitiveSessionIdInputSchema,
  'cognitive.create': CreateCognitiveSessionInputSchema,
  'cognitive.start': CognitiveSessionActionInputSchema,
  'cognitive.pause': CognitiveSessionActionInputSchema,
  'cognitive.resume': CognitiveSessionActionInputSchema,
  'cognitive.halt': CognitiveSessionActionInputSchema,
  'cognitive.step': CognitiveSessionActionInputSchema,
  'cognitive.reassess': CognitiveSessionActionInputSchema,
  'cognitive.cycles': ListCognitiveRecordsInputSchema,
  'cognitive.decisions': ListCognitiveRecordsInputSchema,
  'cognitive.signals': ListCognitiveRecordsInputSchema,
  'cognitive.checkpoints': ListCognitiveRecordsInputSchema,
  'cognitive.rootControl': CognitiveRootTaskInputSchema,
  'cognitive.setRootMode': SetCognitiveRootModeInputSchema,
  'cognitive.takeOver': CognitiveSessionActionInputSchema,
  'cognitive.handBack': CognitiveSessionActionInputSchema,
  'cognitive.rearm': RearmCognitiveAutomationInputSchema,
  'cognitive.automationJobs': ListCognitiveAutomationJobsInputSchema,
  'deliveryGate.overview': DeliveryGateOverviewInputSchema,
  'deliveryGate.history': ListDeliveryGateRunsInputSchema,
  'deliveryGate.run': DeliveryGateRunIdInputSchema,
  'deliveryGate.request': DeliveryGateLookupInputSchema,
  'deliveryGate.savePolicy': SaveDeliveryPolicyInputSchema,
  'deliveryGate.removePolicy': DeliveryGateRemovePolicyInputSchema,
  'deliveryGate.start': DeliveryGateRunIdInputSchema,
  'deliveryGate.cancel': DeliveryGateRunIdInputSchema,
  'deliveryGate.retry': DeliveryGateRetryInputSchema,
  'deliveryGate.manualReview': SubmitDeliveryManualReviewInputSchema,
  'deliveryGate.executionLog': DeliveryGateExecutionLogInputSchema,
  'deliveryGate.pickWorkspace': z.object({}).strict(),
  'deliveryGate.pickExecutable': z.object({}).strict(),
  'backend.status': BackendStatusInputSchema,
  'backend.retry': BackendRetryInputSchema,
  'memory.status': MemoryStatusInputSchema,
  'memory.optimize': MemoryOptimizeInputSchema,
  'autostart.get': AutoStartGetInputSchema,
  'autostart.set': AutoStartSetInputSchema
} as const

export type IpcMethod = keyof typeof IPC_METHOD_INPUT_SCHEMAS
export type IpcInput<M extends IpcMethod> = z.input<(typeof IPC_METHOD_INPUT_SCHEMAS)[M]>

export interface SubmitAcceptanceResult {
  submission: AcceptanceSubmission
  task: Task
  issues: IssueDetail[]
}

export interface FlowTaskApi {
  clipboard: {
    writeText(input: ClipboardWriteTextInput): Promise<void>
  }
  tasks: {
    next(input?: NextTaskInputSchemaInput): Promise<NextTaskResult>
    tree(input?: TreeQueryInput): Promise<TaskTreeNode[]>
    list(input?: ListTasksInputSchemaInput): Promise<TaskListResult>
    detail(input: TaskIdInputSchemaInput): Promise<TaskDetail>
    create(input: CreateTaskInputSchemaInput): Promise<Task>
    update(input: UpdateTaskInputSchemaInput): Promise<Task>
    move(input: MoveTaskInputSchemaInput): Promise<Task>
    delete(input: DeleteTaskInputSchemaInput): Promise<TaskDeleteResult>
    setDependencies(input: SetDependenciesInputSchemaInput): Promise<TaskDetail>
    outlinePreview(input: ParseOutlineInputSchemaInput): Promise<OutlinePreview>
    outlineApply(input: ApplyOutlineInputSchemaInput): Promise<OutlineApplicationResult>
  }
  acceptance: {
    submit(input: SubmitAcceptanceInputSchemaInput): Promise<SubmitAcceptanceResult>
    submissions(input: ListAcceptanceSubmissionsInputSchemaInput): Promise<{
      items: AcceptanceSubmission[]
      nextCursor: string | null
    }>
    addCriterion(input: AddCriterionInputSchemaInput): Promise<AcceptanceCriterion[]>
    updateCriterion(input: UpdateCriterionInputSchemaInput): Promise<AcceptanceCriterion[]>
    deleteCriterion(input: DeleteCriterionInputSchemaInput): Promise<AcceptanceCriterion[]>
    mutateCriteria(input: MutateCriteriaInputSchemaInput): Promise<AcceptanceCriterion[]>
  }
  issues: {
    list(input?: ListIssuesInputSchemaInput): Promise<{ items: IssueSummary[]; nextCursor: string | null }>
    get(input: IssueIdInputSchemaInput): Promise<IssueDetail>
    create(input: CreateIssueInputSchemaInput): Promise<IssueDetail>
    update(input: UpdateIssueInputSchemaInput): Promise<IssueDetail>
    verify(input: VerifyIssueInputSchemaInput): Promise<IssueDetail>
  }
  evidence: {
    list(input: ListEvidenceInputSchemaInput): Promise<Evidence[]>
    add(input: AddEvidenceInputSchemaInput): Promise<Evidence>
    uploadFile(input: UploadEvidenceInputSchemaInput): Promise<Evidence>
    delete(input: DeleteEvidenceInputSchemaInput): Promise<void>
  }
  git: {
    bind(input: BindGitRepoInputSchemaInput): Promise<GitRepo>
    commits(input: ListGitCommitsInputSchemaInput): Promise<GitCommit[]>
    recordCommit(input: RecordGitCommitInputSchemaInput): Promise<GitCommit>
    repoLog(input: GitRepoLogInputSchemaInput): Promise<GitLogEntry[]>
    show(input: GitShowInputSchemaInput): Promise<GitShowResult>
  }
  brainstorm: {
    list(input?: ListBrainstormsInputSchemaInput): Promise<{ items: Brainstorm[]; nextCursor: string | null }>
    get(input: BrainstormIdInputSchemaInput): Promise<BrainstormDetail>
    overview(input: BrainstormIdInputSchemaInput): Promise<BrainstormOverview>
    counts(input?: Record<string, never>): Promise<BrainstormCounts>
    readiness(input: BrainstormIdInputSchemaInput): Promise<BrainstormReadiness>
    version(input: BrainstormVersionInputSchemaInput): Promise<BrainstormVersion>
    versionDiff(input: BrainstormVersionDiffInputSchemaInput): Promise<BrainstormVersionDiff>
    create(input: CreateBrainstormInputSchemaInput): Promise<BrainstormDetail>
    update(input: UpdateBrainstormInputSchemaInput): Promise<BrainstormDetail>
    delete(input: BrainstormDeleteInputSchemaInput): Promise<BrainstormDeleteResult>
    createNode(input: CreateBrainstormNodeInputSchemaInput): Promise<BrainstormNode>
    updateNode(input: UpdateBrainstormNodeInputSchemaInput): Promise<BrainstormNode>
    acceptNode(input: AcceptBrainstormNodeInputSchemaInput): Promise<BrainstormDetail>
    rejectNode(input: RejectBrainstormNodeInputSchemaInput): Promise<BrainstormDetail>
    acceptSubtree(input: BrainstormNodeActionInputSchemaInput): Promise<BrainstormDetail>
    mergeNodes(input: BrainstormMergeNodesInputSchemaInput): Promise<BrainstormDetail>
    vote(input: BrainstormVoteInputSchemaInput): Promise<BrainstormNode>
    moveNode(input: BrainstormMoveNodeInputSchemaInput): Promise<BrainstormDetail>
    deleteNode(input: BrainstormNodeActionInputSchemaInput): Promise<BrainstormDetail>
    undo(input: UndoBrainstormInputSchemaInput): Promise<BrainstormDetail>
    traceability(input: BrainstormIdInputSchemaInput): Promise<BrainstormTraceability>
    similarGroups(input: BrainstormIdInputSchemaInput): Promise<BrainstormSimilarGroups>
    startRound(input: StartBrainstormRoundInputSchemaInput): Promise<BrainstormRound>
    closeRound(input: CloseBrainstormRoundInputSchemaInput): Promise<BrainstormRound>
    finalize(input: FinalizeBrainstormInputSchemaInput): Promise<BrainstormVersion>
    fork(input: ForkBrainstormInputSchemaInput): Promise<BrainstormDetail>
    generatePreview(input: GenerateTasksPreviewInputSchemaInput): Promise<BrainstormGenerationPreview>
    generateTasks(input: GenerateBrainstormTasksInputSchemaInput): Promise<BrainstormGenerationResult>
  }
  templates: {
    list(input?: ListTemplatesInputSchemaInput): Promise<{ items: TaskTemplate[]; nextCursor: string | null }>
    get(input: TemplateIdInputSchemaInput): Promise<TaskTemplate>
    createFromTask(input: CreateTemplateFromTaskInputSchemaInput): Promise<TaskTemplate>
    update(input: UpdateTemplateInputSchemaInput): Promise<TaskTemplate>
    delete(input: TemplateIdInputSchemaInput): Promise<void>
    apply(input: ApplyTemplateInputSchemaInput): Promise<TemplateApplicationResult>
  }
  logs: {
    audit(input?: ListAuditLogsInputSchemaInput): Promise<AuditLogPage>
    auditDetail(input: AuditLogIdInputSchemaInput): Promise<AuditLog>
    integrations(input?: ListIntegrationLogsInputSchemaInput): Promise<IntegrationLogPage>
    notifications(input?: ListNotificationLogsInputSchemaInput): Promise<NotificationLogPage>
    rollbackPreview(input: AuditLogIdInputSchemaInput): Promise<RollbackPreview>
    rollback(input: AuditLogIdInputSchemaInput): Promise<RollbackResult>
  }
  appearance: {
    bootstrap(input?: Record<string, never>): Promise<AppPreferences>
    catalog(input?: Record<string, never>): Promise<AppearanceCatalog>
    importWallpaper(input?: Record<string, never>): Promise<AppearanceImportResult>
    deleteWallpaper(input: DeleteWallpaperInputSchemaInput): Promise<AppearanceCatalog>
  }
  dsh: {
    info(): Promise<DshBridgePluginInfo>
    desktopStatus(): Promise<DshDesktopStatus>
    installPlugin(): Promise<DshDesktopStatus>
    desktopPlugins(): Promise<DshDesktopCatalogStatus>
    installDesktopPlugin(input: { pluginId: DshPluginId }): Promise<DshDesktopCatalogStatus>
    createPairing(): Promise<DshBridgePairingCode>
    revokeClient(input: DshBridgeRevokeClientInputSchemaInput): Promise<{ revoked: boolean }>
  }
  settings: {
    get(input?: SettingsGetInputSchemaInput): Promise<SettingsView>
    updatePreferences(input: UpdatePreferencesInputSchemaInput): Promise<SettingsView>
    rotateToken(input?: RotateTokenInputSchemaInput): Promise<SettingsView>
    setPort(input: SetPortInputSchemaInput): Promise<SettingsView>
    backupNow(input?: BackupNowInputSchemaInput): Promise<BackupResult>
    mcpConfig(input: McpConfigInputSchemaInput): Promise<McpConfigView>
    mcpAgents(input: McpAgentsInputSchemaInput): Promise<{ agents: McpAgentView[] }>
    configureMcpAgent(
      input: ConfigureMcpAgentInputSchemaInput
    ): Promise<McpAgentConfigureResult>
    agentSkills(input?: AgentSkillsInputSchemaInput): Promise<{ agents: AgentSkillView[] }>
    installAgentSkill(
      input: InstallAgentSkillInputSchemaInput
    ): Promise<AgentSkillInstallResult>
  }
  mobile: {
    getStatus(input?: MobileEmptyInput): Promise<MobileAccessSnapshot>
    enable(input: MobileEnableInput): Promise<MobileAccessSnapshot>
    disable(input?: MobileEmptyInput): Promise<MobileAccessSnapshot>
    refreshChallenge(input?: MobileEmptyInput): Promise<MobileAccessSnapshot>
    approveRequest(input: MobileApproveRequestInput): Promise<MobileAccessSnapshot>
    rejectRequest(input: MobileRequestIdInput): Promise<MobileAccessSnapshot>
    updatePermissions(input: MobileUpdatePermissionsInput): Promise<MobileAccessSnapshot>
    revokeDevice(input: MobileDeviceIdInput): Promise<MobileAccessSnapshot>
    deleteDeviceRecord(input: MobileDeviceIdInput): Promise<MobileAccessSnapshot>
    disconnectDevice(input: MobileDeviceIdInput): Promise<MobileAccessSnapshot>
    rotateSecurityIdentity(input?: MobileEmptyInput): Promise<MobileAccessSnapshot>
  }
  skillDocs: {
    get(input?: SkillDocsInputSchemaInput): Promise<SkillDocView>
    downloadZip(input?: SkillDocsInputSchemaInput): Promise<SkillZipDownloadResult>
  }
  cognitive: {
    list(
      input?: ListCognitiveSessionsInputSchemaInput
    ): Promise<{ items: CognitiveSession[]; nextCursor: string | null }>
    get(input: CognitiveSessionIdInputSchemaInput): Promise<CognitiveSessionDetail>
    create(input: CreateCognitiveSessionInputSchemaInput): Promise<CognitiveSessionDetail>
    start(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    pause(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    resume(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    halt(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    step(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    reassess(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    cycles(
      input: ListCognitiveRecordsInputSchemaInput
    ): Promise<{ items: CognitiveCycle[]; nextCursor: string | null }>
    decisions(
      input: ListCognitiveRecordsInputSchemaInput
    ): Promise<{ items: CognitiveDecisionRecord[]; nextCursor: string | null }>
    signals(
      input: ListCognitiveRecordsInputSchemaInput
    ): Promise<{ items: CognitiveSignal[]; nextCursor: string | null }>
    checkpoints(
      input: ListCognitiveRecordsInputSchemaInput
    ): Promise<{ items: CognitiveCheckpoint[]; nextCursor: string | null }>
    rootControl(input: CognitiveRootTaskInputSchemaInput): Promise<CognitiveRootControl>
    setRootMode(input: SetCognitiveRootModeInputSchemaInput): Promise<CognitiveRootControl>
    takeOver(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    handBack(input: CognitiveSessionActionInputSchemaInput): Promise<CognitiveSessionDetail>
    rearm(input: RearmCognitiveAutomationInputSchemaInput): Promise<CognitiveRootControl>
    automationJobs(
      input?: ListCognitiveAutomationJobsInputSchemaInput
    ): Promise<{ items: CognitiveAutomationJob[]; nextCursor: string | null }>
  }
  deliveryGate: {
    overview(input: DeliveryGateOverviewInputSchemaInput): Promise<DeliveryGateOverview>
    history(input: ListDeliveryGateRunsInputSchemaInput): Promise<DeliveryGateHistory>
    run(input: DeliveryGateRunIdInputSchemaInput): Promise<DeliveryGateRunDetail>
    request(input: DeliveryGateLookupInputSchemaInput): Promise<DeliveryGateRequest | null>
    savePolicy(input: SaveDeliveryPolicyInputSchemaInput): Promise<DeliveryGateOverview>
    removePolicy(input: DeliveryGateRootTaskInputSchemaInput): Promise<DeliveryGateOverview>
    start(input: DeliveryGateRunIdInputSchemaInput): Promise<DeliveryGateRunDetail>
    cancel(input: DeliveryGateRunIdInputSchemaInput): Promise<DeliveryGateRunDetail>
    retry(input: DeliveryGateRetryInputSchemaInput): Promise<DeliveryGateRunDetail>
    manualReview(
      input: SubmitDeliveryManualReviewInputSchemaInput
    ): Promise<DeliveryGateRunDetail>
    executionLog(input: DeliveryGateExecutionLogInputSchemaInput): Promise<DeliveryGateExecutionLog>
    pickWorkspace(): Promise<string | null>
    pickExecutable(): Promise<string | null>
  }
  updater: {
    status(input?: UpdaterStatusInputSchemaInput): Promise<UpdaterState>
    check(input?: UpdaterCheckInputSchemaInput): Promise<UpdaterState>
    download(input?: UpdaterDownloadInputSchemaInput): Promise<UpdaterState>
    install(input?: UpdaterInstallInputSchemaInput): Promise<UpdaterState>
  }
  memory: {
    status(input?: MemoryStatusInputSchemaInput): Promise<MemoryStatus>
    optimize(input?: MemoryOptimizeInputSchemaInput): Promise<MemoryStatus>
  }
  autostart: {
    get(input?: AutoStartGetInputSchemaInput): Promise<AutoStartState>
    set(input: AutoStartSetInputSchemaInput): Promise<AutoStartState>
  }
  backend: {
    status(input?: BackendStatusInputSchemaInput): Promise<BackendStatus>
    retry(input?: BackendRetryInputSchemaInput): Promise<BackendStatus>
  }
  events: {
    on(callback: (event: DomainEvent) => void): void
    onOpenTask(callback: (taskId: string) => void): void
    onOpenCognitive(callback: (sessionId: string) => void): void
    onUpdaterState(callback: (state: UpdaterState) => void): void
    onMemoryOptimize(callback: (event: MemoryOptimizationEvent) => void): void
    onBackendStatus(callback: (status: BackendStatus) => void): () => void
    onWindowVisibility(callback: (visible: boolean) => void): void
  }
}

// Input aliases use z.input so callers can pass plain objects while schemas own defaults/validation.
type NextTaskInputSchemaInput = IpcInput<'tasks.next'>
type TreeQueryInput = IpcInput<'tasks.tree'>
type ListTasksInputSchemaInput = IpcInput<'tasks.list'>
type TaskIdInputSchemaInput = IpcInput<'tasks.detail'>
type CreateTaskInputSchemaInput = IpcInput<'tasks.create'>
type UpdateTaskInputSchemaInput = IpcInput<'tasks.update'>
type MoveTaskInputSchemaInput = IpcInput<'tasks.move'>
type DeleteTaskInputSchemaInput = IpcInput<'tasks.delete'>
type SetDependenciesInputSchemaInput = IpcInput<'tasks.setDependencies'>
type ParseOutlineInputSchemaInput = IpcInput<'tasks.outlinePreview'>
type ApplyOutlineInputSchemaInput = IpcInput<'tasks.outlineApply'>
type SubmitAcceptanceInputSchemaInput = IpcInput<'acceptance.submit'>
type ListAcceptanceSubmissionsInputSchemaInput = IpcInput<'acceptance.submissions'>
type AddCriterionInputSchemaInput = IpcInput<'acceptance.addCriterion'>
type UpdateCriterionInputSchemaInput = IpcInput<'acceptance.updateCriterion'>
type DeleteCriterionInputSchemaInput = IpcInput<'acceptance.deleteCriterion'>
type MutateCriteriaInputSchemaInput = IpcInput<'acceptance.mutateCriteria'>
type ListIssuesInputSchemaInput = IpcInput<'issues.list'>
type IssueIdInputSchemaInput = IpcInput<'issues.get'>
type CreateIssueInputSchemaInput = IpcInput<'issues.create'>
type UpdateIssueInputSchemaInput = IpcInput<'issues.update'>
type VerifyIssueInputSchemaInput = IpcInput<'issues.verify'>
type ListEvidenceInputSchemaInput = IpcInput<'evidence.list'>
type AddEvidenceInputSchemaInput = IpcInput<'evidence.add'>
type UploadEvidenceInputSchemaInput = IpcInput<'evidence.uploadFile'>
type DeleteEvidenceInputSchemaInput = IpcInput<'evidence.delete'>
type BindGitRepoInputSchemaInput = IpcInput<'git.bind'>
type ListGitCommitsInputSchemaInput = IpcInput<'git.commits'>
type RecordGitCommitInputSchemaInput = IpcInput<'git.recordCommit'>
type GitRepoLogInputSchemaInput = IpcInput<'git.repoLog'>
type GitShowInputSchemaInput = IpcInput<'git.show'>
type ListBrainstormsInputSchemaInput = IpcInput<'brainstorm.list'>
type DshBridgeRevokeClientInputSchemaInput = IpcInput<'dsh.revokeClient'>
type BrainstormIdInputSchemaInput = IpcInput<'brainstorm.get'>
type UndoBrainstormInputSchemaInput = IpcInput<'brainstorm.undo'>
type CreateBrainstormInputSchemaInput = IpcInput<'brainstorm.create'>
type UpdateBrainstormInputSchemaInput = IpcInput<'brainstorm.update'>
type BrainstormDeleteInputSchemaInput = IpcInput<'brainstorm.delete'>
type CreateBrainstormNodeInputSchemaInput = IpcInput<'brainstorm.createNode'>
type UpdateBrainstormNodeInputSchemaInput = IpcInput<'brainstorm.updateNode'>
type BrainstormNodeActionInputSchemaInput = IpcInput<'brainstorm.acceptNode'>
type AcceptBrainstormNodeInputSchemaInput = IpcInput<'brainstorm.acceptNode'>
type RejectBrainstormNodeInputSchemaInput = IpcInput<'brainstorm.rejectNode'>
type BrainstormVersionInputSchemaInput = IpcInput<'brainstorm.version'>
type BrainstormVersionDiffInputSchemaInput = IpcInput<'brainstorm.versionDiff'>
type StartBrainstormRoundInputSchemaInput = IpcInput<'brainstorm.startRound'>
type CloseBrainstormRoundInputSchemaInput = IpcInput<'brainstorm.closeRound'>
type BrainstormMergeNodesInputSchemaInput = IpcInput<'brainstorm.mergeNodes'>
type BrainstormVoteInputSchemaInput = IpcInput<'brainstorm.vote'>
type BrainstormMoveNodeInputSchemaInput = IpcInput<'brainstorm.moveNode'>
type GenerateBrainstormTasksInputSchemaInput = IpcInput<'brainstorm.generateTasks'>
type FinalizeBrainstormInputSchemaInput = IpcInput<'brainstorm.finalize'>
type ForkBrainstormInputSchemaInput = IpcInput<'brainstorm.fork'>
type GenerateTasksPreviewInputSchemaInput = IpcInput<'brainstorm.generatePreview'>
type ListTemplatesInputSchemaInput = IpcInput<'templates.list'>
type TemplateIdInputSchemaInput = IpcInput<'templates.get'>
type CreateTemplateFromTaskInputSchemaInput = IpcInput<'templates.createFromTask'>
type UpdateTemplateInputSchemaInput = IpcInput<'templates.update'>
type ApplyTemplateInputSchemaInput = IpcInput<'templates.apply'>
type ListAuditLogsInputSchemaInput = IpcInput<'logs.audit'>
type AuditLogIdInputSchemaInput = IpcInput<'logs.auditDetail'>
type ListIntegrationLogsInputSchemaInput = IpcInput<'logs.integrations'>
type ListNotificationLogsInputSchemaInput = IpcInput<'logs.notifications'>
type DeleteWallpaperInputSchemaInput = IpcInput<'appearance.deleteWallpaper'>
type SettingsGetInputSchemaInput = IpcInput<'settings.get'>
type UpdatePreferencesInputSchemaInput = IpcInput<'settings.updatePreferences'>
type RotateTokenInputSchemaInput = IpcInput<'settings.rotateToken'>
type SetPortInputSchemaInput = IpcInput<'settings.setPort'>
type BackupNowInputSchemaInput = IpcInput<'settings.backupNow'>
type McpConfigInputSchemaInput = IpcInput<'settings.mcpConfig'>
type McpAgentsInputSchemaInput = IpcInput<'settings.mcpAgents'>
type ConfigureMcpAgentInputSchemaInput = IpcInput<'settings.configureMcpAgent'>
type AgentSkillsInputSchemaInput = IpcInput<'settings.agentSkills'>
type InstallAgentSkillInputSchemaInput = IpcInput<'settings.installAgentSkill'>
type SkillDocsInputSchemaInput = IpcInput<'skillDocs.get'>
type ListCognitiveSessionsInputSchemaInput = IpcInput<'cognitive.list'>
type CognitiveSessionIdInputSchemaInput = IpcInput<'cognitive.get'>
type CreateCognitiveSessionInputSchemaInput = IpcInput<'cognitive.create'>
type CognitiveSessionActionInputSchemaInput = IpcInput<'cognitive.start'>
type ListCognitiveRecordsInputSchemaInput = IpcInput<'cognitive.cycles'>
type CognitiveRootTaskInputSchemaInput = IpcInput<'cognitive.rootControl'>
type SetCognitiveRootModeInputSchemaInput = IpcInput<'cognitive.setRootMode'>
type RearmCognitiveAutomationInputSchemaInput = IpcInput<'cognitive.rearm'>
type ListCognitiveAutomationJobsInputSchemaInput = IpcInput<'cognitive.automationJobs'>
type UpdaterStatusInputSchemaInput = IpcInput<'updater.status'>
type UpdaterCheckInputSchemaInput = IpcInput<'updater.check'>
type UpdaterDownloadInputSchemaInput = IpcInput<'updater.download'>
type UpdaterInstallInputSchemaInput = IpcInput<'updater.install'>
type MemoryStatusInputSchemaInput = IpcInput<'memory.status'>
type MemoryOptimizeInputSchemaInput = IpcInput<'memory.optimize'>
type AutoStartGetInputSchemaInput = IpcInput<'autostart.get'>
type AutoStartSetInputSchemaInput = IpcInput<'autostart.set'>
type BackendStatusInputSchemaInput = IpcInput<'backend.status'>
type BackendRetryInputSchemaInput = IpcInput<'backend.retry'>
type DeliveryGateOverviewInputSchemaInput = IpcInput<'deliveryGate.overview'>
type ListDeliveryGateRunsInputSchemaInput = IpcInput<'deliveryGate.history'>
type DeliveryGateRunIdInputSchemaInput = IpcInput<'deliveryGate.run'>
type DeliveryGateLookupInputSchemaInput = IpcInput<'deliveryGate.request'>
type SaveDeliveryPolicyInputSchemaInput = IpcInput<'deliveryGate.savePolicy'>
type DeliveryGateRootTaskInputSchemaInput = IpcInput<'deliveryGate.removePolicy'>
type DeliveryGateRetryInputSchemaInput = IpcInput<'deliveryGate.retry'>
type SubmitDeliveryManualReviewInputSchemaInput = IpcInput<'deliveryGate.manualReview'>
type DeliveryGateExecutionLogInputSchemaInput = IpcInput<'deliveryGate.executionLog'>

export const IPC_DOMAINS = {
  clipboard: ['writeText'],
  tasks: [
    'next',
    'tree',
    'list',
    'detail',
    'create',
    'update',
    'move',
    'delete',
    'setDependencies',
    'outlinePreview',
    'outlineApply'
  ],
  acceptance: ['submit', 'submissions', 'addCriterion', 'updateCriterion', 'deleteCriterion', 'mutateCriteria'],
  issues: ['list', 'get', 'create', 'update', 'verify'],
  evidence: ['list', 'add', 'uploadFile', 'delete'],
  git: ['bind', 'commits', 'recordCommit', 'repoLog', 'show'],
  brainstorm: [
    'list',
    'get',
    'overview',
    'counts',
    'readiness',
    'version',
    'versionDiff',
    'create',
    'update',
    'delete',
    'createNode',
    'updateNode',
    'acceptNode',
    'rejectNode',
    'acceptSubtree',
    'mergeNodes',
    'vote',
    'moveNode',
    'deleteNode',
    'undo',
    'traceability',
    'similarGroups',
    'startRound',
    'closeRound',
    'finalize',
    'fork',
    'generatePreview',
    'generateTasks'
  ],
  templates: ['list', 'get', 'createFromTask', 'update', 'delete', 'apply'],
  logs: ['audit', 'auditDetail', 'integrations', 'notifications', 'rollbackPreview', 'rollback'],
  appearance: ['bootstrap', 'catalog', 'importWallpaper', 'deleteWallpaper'],
  settings: [
    'get',
    'updatePreferences',
    'rotateToken',
    'setPort',
    'backupNow',
    'mcpConfig',
    'mcpAgents',
    'configureMcpAgent',
    'agentSkills',
    'installAgentSkill'
  ],
  mobile: [
    'getStatus',
    'enable',
    'disable',
    'refreshChallenge',
    'approveRequest',
    'rejectRequest',
    'updatePermissions',
    'revokeDevice',
    'deleteDeviceRecord',
    'disconnectDevice',
    'rotateSecurityIdentity'
  ],
  skillDocs: ['get', 'downloadZip'],
  dsh: [
    'info',
    'desktopStatus',
    'installPlugin',
    'desktopPlugins',
    'installDesktopPlugin',
    'createPairing',
    'revokeClient'
  ],
  updater: ['status', 'check', 'download', 'install'],
  memory: ['status', 'optimize'],
  backend: ['status', 'retry'],
  cognitive: [
    'list',
    'get',
    'create',
    'start',
    'pause',
    'resume',
    'halt',
    'step',
    'reassess',
    'cycles',
    'decisions',
    'signals',
    'checkpoints',
    'rootControl',
    'setRootMode',
    'takeOver',
    'handBack',
    'rearm',
    'automationJobs'
  ],
  autostart: ['get', 'set'],
  deliveryGate: [
    'overview',
    'history',
    'run',
    'request',
    'savePolicy',
    'removePolicy',
    'start',
    'cancel',
    'retry',
    'manualReview',
    'executionLog',
    'pickWorkspace',
    'pickExecutable'
  ]
} as const

export const IPC_INVOKE_CHANNEL = 'flowtask:invoke'
export const IPC_EVENT_CHANNEL = 'flowtask:event'
export const IPC_OPEN_TASK_CHANNEL = 'flowtask:open-task'
export const IPC_OPEN_COGNITIVE_CHANNEL = 'flowtask:open-cognitive'
export const IPC_UPDATER_CHANNEL = 'flowtask:updater-state'
export const IPC_MEMORY_CHANNEL = 'flowtask:memory-status'
export const IPC_WINDOW_VISIBILITY_CHANNEL = 'flowtask:window-visibility'

export const IpcInvokeRequestSchema = z.object({
  method: z.string().min(1).max(100),
  input: z.unknown().optional()
})
export type IpcInvokeRequest = z.infer<typeof IpcInvokeRequestSchema>
