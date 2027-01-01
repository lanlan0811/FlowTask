import {
  asNumber,
  asString,
  isRecord,
  sessionSummaryFromHeader,
  type AssistantStreamFrameLike,
  type ExecutionEdge,
  type ExecutionNode,
  type JsonValue,
  type NodeKind,
  type NodeStatus,
  type RuntimeOnlyObservation,
  type SessionDelta,
  type SessionEventLike,
  type SessionHeaderLike,
  type SessionSnapshot,
  type SessionSummary,
  type SubagentRunInfoLike
} from './protocol'

const EVENT_LABELS: Record<string, string> = {
  'turn/start': 'Turn 开始',
  'turn/end': 'Turn 结束',
  'step/start': 'Step 开始',
  'step/end': 'Step 结束',
  'user/message': '用户消息',
  'assistant/message': 'Assistant 消息',
  'assistant/attempt': '模型请求尝试',
  'tool/call': '工具调用',
  'tool/result': '工具结果',
  'request/header': '模型请求',
  'request/context': '请求上下文',
  'session/title': 'Session 标题',
  'model/selection': '模型选择',
  'compaction/start': '上下文压缩',
  'compaction/end': '上下文压缩结束',
  'session/end-seed': 'Session 种子结束'
}

const METADATA_EVENT_TYPES = new Set([
  'agent-preset/selected',
  'approval/policy',
  'environment/change',
  'permission/preset',
  'plan/mode',
  'sandbox/mode',
  'subagent/model-selection-policy',
  'team/mode',
  'working-directory/change',
  'workspace-root/change'
])

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function messageOf(data: unknown): unknown {
  if (isRecord(data) && data.message !== undefined) return data.message
  return data
}

interface ExtractedContent {
  text?: string
  reasoning?: string
  toolCallIds: string[]
  toolNames: string[]
}

function extractContent(value: unknown, seen = new Set<unknown>()): ExtractedContent {
  if (seen.has(value)) return { toolCallIds: [], toolNames: [] }
  seen.add(value)
  if (typeof value === 'string') return { text: value, toolCallIds: [], toolNames: [] }
  if (Array.isArray(value)) {
    const text: string[] = []
    const reasoning: string[] = []
    const toolCallIds: string[] = []
    const toolNames: string[] = []
    for (const part of value) {
      const extracted = extractContent(part, seen)
      if (extracted.text) text.push(extracted.text)
      if (extracted.reasoning) reasoning.push(extracted.reasoning)
      toolCallIds.push(...extracted.toolCallIds)
      toolNames.push(...extracted.toolNames)
    }
    return {
      text: text.length > 0 ? text.join('\n') : undefined,
      reasoning: reasoning.length > 0 ? reasoning.join('\n') : undefined,
      toolCallIds,
      toolNames
    }
  }
  if (!isRecord(value)) return { toolCallIds: [], toolNames: [] }
  if (value.type === 'text' && typeof value.text === 'string') {
    return { text: value.text, toolCallIds: [], toolNames: [] }
  }
  if (value.type === 'reasoning' && typeof value.text === 'string') {
    return { reasoning: value.text, toolCallIds: [], toolNames: [] }
  }
  if (value.type === 'tool-call') {
    const id = asString(value.id)
    const name = asString(value.name)
    return {
      text: name ? `工具调用 ${name}` : '工具调用',
      toolCallIds: id ? [id] : [],
      toolNames: name ? [name] : []
    }
  }
  if (value.type === 'image') return { text: '[图片附件]', toolCallIds: [], toolNames: [] }
  if (value.type === 'file') return { text: '[文件附件]', toolCallIds: [], toolNames: [] }
  if (value.content !== undefined) return extractContent(value.content, seen)
  if (typeof value.text === 'string') {
    return { text: value.text, toolCallIds: [], toolNames: [] }
  }
  return { toolCallIds: [], toolNames: [] }
}

function errorText(data: unknown): string | undefined {
  const record = asRecord(data)
  if (isRecord(record.error)) {
    return asString(record.error.message) ?? asString(record.error.code) ?? '执行错误'
  }
  if (isRecord(record.reason) && record.reason.kind === 'error') {
    return asString(record.reason.error) ?? '执行错误'
  }
  return asString(record.error)
}

function turnStatus(reason: unknown): NodeStatus {
  const kind = isRecord(reason) ? reason.kind : undefined
  if (kind === 'completed') return 'completed'
  if (kind === 'error') return 'error'
  if (kind === 'aborted' || kind === 'interrupted') return 'aborted'
  if (kind === 'blocked' || kind === 'forked') return 'info'
  return 'completed'
}

function stopReasonStatus(reason: string | undefined): NodeStatus {
  if (reason === 'completed') return 'completed'
  if (reason === 'error') return 'error'
  if (reason === 'aborted' || reason === 'refusal') return 'aborted'
  if (reason === 'max-tokens') return 'completed'
  return 'info'
}

function jsonValue(value: unknown): JsonValue | undefined {
  if (value === undefined) return undefined
  try {
    const encoded = JSON.stringify(value)
    if (encoded === undefined) return undefined
    return JSON.parse(encoded) as JsonValue
  } catch {
    return undefined
  }
}

interface PendingAttempt {
  nodeId: string
  attemptId: string
  text: string
  reasoning: string
  startedAt: number
  endedAt?: number
}

export class SessionModel {
  private readonly sessionId: string
  private summary: SessionSummary
  private readonly nodes = new Map<string, ExecutionNode>()
  private edges: ExecutionEdge[] = []
  private runtimeOnly: RuntimeOnlyObservation[] = []
  private readonly seenSeqs = new Set<number>()
  private readonly pendingAttempts = new Map<string, PendingAttempt>()
  private readonly attemptAliasBySeq = new Map<number, string>()
  private readonly runtimeSubagents = new Map<string, SubagentRunInfoLike>()
  private readonly pendingChanged = new Set<string>()
  private readonly pendingRemoved = new Set<string>()
  private pendingEdges = false
  private pendingRuntime = false
  private pendingSummary = false
  private pendingDirty = false
  private revision = 0
  private asOfSeq = -1
  private inheritedEventCount = 0
  private currentTurn: number | undefined
  private currentStep: number | undefined
  private live: boolean
  private source: 'native' | 'cache' = 'native'
  private stale = false

  constructor(sessionId: string, header?: SessionHeaderLike, live = false) {
    this.sessionId = sessionId
    this.live = live
    this.summary = header
      ? sessionSummaryFromHeader(header, live)
      : {
          id: sessionId,
          createdAt: Date.now(),
          live,
          lastSeq: -1,
          turnCount: 0,
          stepCount: 0,
          status: 'info',
          updatedAt: Date.now()
        }
    this.ensureSessionNode()
  }

  get id(): string {
    return this.sessionId
  }

  get currentRevision(): number {
    return this.revision
  }

  get currentSeq(): number {
    return this.asOfSeq
  }

  get isLive(): boolean {
    return this.live
  }

  private sessionNodeId(): string {
    return `s:${this.sessionId}`
  }

  private turnNodeId(turn: number): string {
    return `s:${this.sessionId}:turn:${turn}`
  }

  private stepNodeId(turn: number, step: number): string {
    return `s:${this.sessionId}:step:${turn}:${step}`
  }

  private toolNodeId(callId: string): string {
    return `k:${this.sessionId}:tool:${callId}`
  }

  private seqNodeId(seq: number): string {
    return `s:${this.sessionId}:seq:${seq}`
  }

  private runtimeAttemptNodeId(attemptId: string): string {
    return `r:${this.sessionId}:attempt:${attemptId}`
  }

  private inheritedNodeId(): string {
    return `s:${this.sessionId}:inherited`
  }

  private ensureSessionNode(): void {
    if (this.nodes.has(this.sessionNodeId())) return
    this.setNode({
      id: this.sessionNodeId(),
      sessionId: this.sessionId,
      parentId: null,
      kind: 'session',
      label: this.summary.title ?? `Session ${this.sessionId.slice(0, 8)}`,
      status: 'info',
      provenance: 'session',
      replayable: true,
      startedAt: this.summary.createdAt
    })
  }

  private setNode(node: ExecutionNode): void {
    this.nodes.set(node.id, node)
    this.pendingChanged.add(node.id)
  }

  private touchNode(id: string): void {
    if (this.nodes.has(id)) this.pendingChanged.add(id)
  }

  private removeNode(id: string): void {
    if (!this.nodes.delete(id)) return
    this.pendingChanged.delete(id)
    this.pendingRemoved.add(id)
  }

  private touchSummary(): void {
    this.pendingSummary = true
  }

  private touchRuntime(): void {
    this.pendingRuntime = true
  }

  private ensureTurn(turn: number, anchorSeq?: number): ExecutionNode {
    const id = this.turnNodeId(turn)
    const existing = this.nodes.get(id)
    if (existing) {
      if (existing.anchorSeq === undefined && anchorSeq !== undefined) {
        existing.anchorSeq = anchorSeq
        this.touchNode(id)
      }
      return existing
    }
    const node: ExecutionNode = {
      id,
      sessionId: this.sessionId,
      parentId: this.sessionNodeId(),
      kind: 'turn',
      label: `Turn ${turn}`,
      status: 'running',
      provenance: 'session',
      replayable: true,
      turn,
      anchorSeq,
      startedAt: this.summary.updatedAt
    }
    this.setNode(node)
    this.summary.turnCount = Math.max(this.summary.turnCount, turn + 1)
    this.touchSummary()
    return node
  }

  private ensureStep(turn: number, step: number, anchorSeq?: number): ExecutionNode {
    this.ensureTurn(turn, anchorSeq)
    const id = this.stepNodeId(turn, step)
    const existing = this.nodes.get(id)
    if (existing) {
      if (existing.anchorSeq === undefined && anchorSeq !== undefined) {
        existing.anchorSeq = anchorSeq
        this.touchNode(id)
      }
      return existing
    }
    const node: ExecutionNode = {
      id,
      sessionId: this.sessionId,
      parentId: this.turnNodeId(turn),
      kind: 'step',
      label: `Step ${step}`,
      status: 'running',
      provenance: 'session',
      replayable: true,
      turn,
      step,
      anchorSeq,
      startedAt: this.summary.updatedAt
    }
    this.setNode(node)
    this.summary.stepCount = Math.max(this.summary.stepCount, step + 1)
    this.touchSummary()
    return node
  }

  private parentFor(turn?: number, step?: number): string {
    if (turn !== undefined && step !== undefined) return this.ensureStep(turn, step).id
    if (turn !== undefined) return this.ensureTurn(turn).id
    return this.sessionNodeId()
  }

  private makeNode(
    id: string,
    kind: NodeKind,
    label: string,
    options: Partial<ExecutionNode> = {}
  ): ExecutionNode {
    return {
      id,
      sessionId: this.sessionId,
      parentId: this.sessionNodeId(),
      kind,
      label,
      status: 'info',
      provenance: 'session',
      replayable: true,
      ...options
    }
  }

  private markReplaced(startSeq: number, endSeq: number): void {
    for (const node of this.nodes.values()) {
      if (node.anchorSeq !== undefined && node.anchorSeq >= startSeq && node.anchorSeq <= endSeq) {
        node.replaced = true
        this.touchNode(node.id)
      }
    }
  }

  private bindCanonicalAssistant(seq: number): void {
    const attemptId = this.attemptAliasBySeq.get(seq)
    if (!attemptId) return
    const pending = this.pendingAttempts.get(attemptId)
    const canonical = this.nodes.get(this.seqNodeId(seq))
    if (!canonical) return
    if (pending) {
      canonical.attemptId = attemptId
      canonical.startedAt = Math.min(canonical.startedAt ?? pending.startedAt, pending.startedAt)
      if (pending.endedAt !== undefined) {
        canonical.endedAt = Math.max(canonical.endedAt ?? pending.endedAt, pending.endedAt)
      }
      canonical.meta = { ...(canonical.meta ?? {}), runtimeObserved: true }
      this.removeNode(pending.nodeId)
      this.pendingAttempts.delete(attemptId)
    }
    this.attemptAliasBySeq.delete(seq)
    this.touchNode(canonical.id)
  }

  private applyEvent(event: SessionEventLike): boolean {
    if (!Number.isFinite(event.seq) || event.seq < 0) return false
    if (event.seq < this.inheritedEventCount) return false
    if (this.seenSeqs.has(event.seq)) return false
    this.seenSeqs.add(event.seq)
    this.asOfSeq = Math.max(this.asOfSeq, event.seq)
    this.summary.lastSeq = Math.max(this.summary.lastSeq, event.seq)
    this.summary.updatedAt = Math.max(this.summary.updatedAt, event.time)
    this.touchSummary()

    const data = asRecord(event.data)
    const turn = asNumber(data.turn)
    const step = asNumber(data.step)
    const parentId = this.parentFor(turn, step)
    const changed = true

    switch (event.type) {
      case 'turn/start': {
        if (turn === undefined) break
        const node = this.ensureTurn(turn, event.seq)
        node.status = 'running'
        node.startedAt = event.time
        node.anchorSeq = event.seq
        this.setNode(node)
        this.currentTurn = turn
        this.currentStep = undefined
        this.summary.status = 'running'
        break
      }
      case 'turn/end': {
        if (turn === undefined) break
        const node = this.ensureTurn(turn, event.seq)
        node.status = turnStatus(data.reason)
        node.endedAt = event.time
        node.anchorSeq = event.seq
        node.error = node.status === 'error' ? errorText(data.reason) : undefined
        this.setNode(node)
        this.summary.status = node.status
        this.currentTurn = undefined
        this.currentStep = undefined
        break
      }
      case 'step/start': {
        if (turn === undefined || step === undefined) break
        const node = this.ensureStep(turn, step, event.seq)
        node.status = 'running'
        node.startedAt = event.time
        node.anchorSeq = event.seq
        this.setNode(node)
        this.currentTurn = turn
        this.currentStep = step
        break
      }
      case 'step/end': {
        if (turn === undefined || step === undefined) break
        const node = this.ensureStep(turn, step, event.seq)
        node.status = 'completed'
        node.endedAt = event.time
        node.anchorSeq = event.seq
        this.setNode(node)
        if (this.currentStep === step) this.currentStep = undefined
        break
      }
      case 'user/message': {
        const extracted = extractContent(messageOf(event.data))
        const id = this.seqNodeId(event.seq)
        const node = this.makeNode(id, 'user', '用户消息', {
          parentId: this.currentStep !== undefined && this.currentTurn !== undefined
            ? this.parentFor(this.currentTurn, this.currentStep)
            : this.parentFor(this.currentTurn),
          status: 'completed',
          anchorSeq: event.seq,
          startedAt: event.time,
          text: extracted.text,
          payload: jsonValue(event.data),
          seqs: [event.seq]
        })
        this.setNode(node)
        break
      }
      case 'assistant/message': {
        const message = messageOf(event.data)
        const extracted = extractContent(message)
        const id = this.seqNodeId(event.seq)
        const node = this.makeNode(id, 'assistant', 'Assistant', {
          parentId,
          status: data.interrupted === true ? 'aborted' : 'completed',
          anchorSeq: event.seq,
          startedAt: event.time,
          endedAt: event.time,
          text: extracted.text,
          reasoning: extracted.reasoning,
          payload: jsonValue(event.data),
          seqs: [event.seq],
          meta: extracted.toolCallIds.length > 0
            ? { toolCallIds: extracted.toolCallIds }
            : undefined
        })
        this.setNode(node)
        this.bindCanonicalAssistant(event.seq)
        break
      }
      case 'assistant/attempt': {
        const extracted = extractContent(data.stream)
        const id = this.seqNodeId(event.seq)
        const node = this.makeNode(id, 'attempt', '模型请求尝试', {
          parentId,
          status: 'completed',
          anchorSeq: event.seq,
          startedAt: event.time,
          endedAt: event.time,
          text: extracted.text,
          reasoning: extracted.reasoning,
          payload: jsonValue(event.data),
          seqs: [event.seq]
        })
        this.setNode(node)
        this.bindCanonicalAssistant(event.seq)
        break
      }
      case 'tool/call': {
        const callId = asString(data.callId)
        if (!callId) break
        const id = this.toolNodeId(callId)
        const existing = this.nodes.get(id)
        const name = asString(data.name) ?? existing?.toolName ?? '工具'
        const node = this.makeNode(id, 'tool', `工具 · ${name}`, {
          parentId: existing?.parentId ?? parentId,
          status: 'running',
          provenance: 'session',
          replayable: true,
          anchorSeq: existing?.anchorSeq ?? event.seq,
          logicalKey: `tool:${callId}`,
          turn: turn ?? existing?.turn,
          step: step ?? existing?.step,
          startedAt: existing?.startedAt ?? event.time,
          toolName: name,
          callId,
          text: asString(data.arguments) ?? existing?.text,
          payload: jsonValue(event.data),
          seqs: [...(existing?.seqs ?? []), event.seq]
        })
        this.setNode(node)
        break
      }
      case 'tool/result': {
        const callId = asString(data.callId) ?? asString(data.callID) ??
          (isRecord(data.message) ? asString(data.message.toolCallId) : undefined)
        if (!callId) break
        const id = this.toolNodeId(callId)
        const existing = this.nodes.get(id)
        const extracted = extractContent(messageOf(event.data))
        const error = errorText(data) ??
          (isRecord(data.message) && data.message.isError === true ? '工具返回错误' : undefined)
        const node = this.makeNode(id, 'tool', existing?.label ?? '工具调用', {
          parentId: existing?.parentId ?? parentId,
          status: error ? 'error' : 'completed',
          provenance: 'session',
          replayable: true,
          anchorSeq: existing?.anchorSeq ?? event.seq,
          logicalKey: `tool:${callId}`,
          turn: turn ?? existing?.turn,
          step: step ?? existing?.step,
          startedAt: existing?.startedAt ?? event.time,
          endedAt: event.time,
          toolName: existing?.toolName,
          callId,
          text: extracted.text ?? existing?.text,
          error,
          payload: jsonValue({ call: existing?.payload, result: event.data }),
          seqs: [...(existing?.seqs ?? []), event.seq]
        })
        this.setNode(node)
        break
      }
      case 'request/header': {
        const header = asRecord(data.header)
        const config = asRecord(header.config)
        const provider = asString(config.provider)
        const model = asString(config.model)
        const label = provider && model ? `模型请求 · ${provider}/${model}` : '模型请求'
        const id = this.seqNodeId(event.seq)
        this.setNode(this.makeNode(id, 'request', label, {
          parentId,
          status: 'info',
          anchorSeq: event.seq,
          startedAt: event.time,
          payload: jsonValue(event.data),
          seqs: [event.seq]
        }))
        break
      }
      case 'request/context': {
        const provider = asString(data.provider)
        const model = asString(data.model)
        const label = provider && model ? `请求上下文 · ${provider}/${model}` : '请求上下文'
        const id = this.seqNodeId(event.seq)
        this.setNode(this.makeNode(id, 'request', label, {
          parentId,
          status: 'info',
          anchorSeq: event.seq,
          startedAt: event.time,
          payload: jsonValue(event.data),
          seqs: [event.seq]
        }))
        break
      }
      case 'session/title': {
        const title = asString(data.title)
        if (title) {
          this.summary.title = title
          const sessionNode = this.nodes.get(this.sessionNodeId())
          if (sessionNode) {
            sessionNode.label = title
            this.touchNode(sessionNode.id)
          }
          this.touchSummary()
        }
        break
      }
      case 'model/selection':
      case 'session/end-seed': {
        // 元数据事件影响标题/模型选择，不属于执行步骤，不生成重复节点。
        break
      }
      default: {
        if (METADATA_EVENT_TYPES.has(event.type)) break
        const known = event.type in EVENT_LABELS
        const label = known ? EVENT_LABELS[event.type] : `事件 · ${event.type}`
        const id = this.seqNodeId(event.seq)
        const extracted = extractContent(event.data)
        this.setNode(this.makeNode(id, known ? 'event' : 'unknown', label, {
          parentId,
          status: 'info',
          anchorSeq: event.seq,
          startedAt: event.time,
          text: extracted.text,
          payload: jsonValue(event.data),
          seqs: [event.seq],
          meta: { eventType: event.type }
        }))
        break
      }
    }

    if (isRecord(event.surfaceOp) && event.surfaceOp.op === 'replace') {
      const startSeq = asNumber(event.surfaceOp.startSeq)
      const endSeq = asNumber(event.surfaceOp.endSeq)
      if (startSeq !== undefined && endSeq !== undefined) this.markReplaced(startSeq, endSeq)
    }
    if (event.seq > this.asOfSeq) this.asOfSeq = event.seq
    return changed
  }

  load(
    header: SessionHeaderLike,
    inheritedEventCount: number,
    events: readonly SessionEventLike[],
    live = false
  ): SessionSnapshot {
    this.summary = sessionSummaryFromHeader(header, live)
    this.summary.inheritedEventCount = this.inheritedEventCount
    this.live = live
    this.inheritedEventCount = Math.max(0, inheritedEventCount)
    this.summary.inheritedEventCount = this.inheritedEventCount
    this.nodes.clear()
    this.edges = []
    this.runtimeOnly = []
    this.seenSeqs.clear()
    this.pendingAttempts.clear()
    this.attemptAliasBySeq.clear()
    this.pendingChanged.clear()
    this.pendingRemoved.clear()
    this.pendingEdges = false
    this.pendingRuntime = false
    this.pendingSummary = false
    this.pendingDirty = false
    this.revision = 0
    this.asOfSeq = -1
    this.currentTurn = undefined
    this.currentStep = undefined
    this.ensureSessionNode()
    if (this.inheritedEventCount > 0) {
      this.setNode({
        id: this.inheritedNodeId(),
        sessionId: this.sessionId,
        parentId: this.sessionNodeId(),
        kind: 'inherited',
        label: `继承自父 Session 的 ${this.inheritedEventCount} 条事件`,
        status: 'info',
        provenance: 'session',
        replayable: true,
        anchorSeq: this.inheritedEventCount - 1,
        startedAt: header.createdAt,
        meta: { inheritedEventCount: this.inheritedEventCount }
      })
    }
    for (const event of events) this.applyEvent(event)
    this.rebuildEdges()
    this.flush()
    return this.snapshot()
  }

  restoreSnapshot(snapshot: SessionSnapshot): void {
    this.summary = { ...snapshot.session }
    this.live = snapshot.live
    this.source = snapshot.source
    this.stale = snapshot.stale
    this.inheritedEventCount = snapshot.inheritedEventCount
    this.nodes.clear()
    for (const node of snapshot.nodes) this.nodes.set(node.id, { ...node })
    this.edges = snapshot.edges.map((edge) => ({ ...edge }))
    this.runtimeOnly = snapshot.runtimeOnly.map((item) => ({ ...item }))
    this.revision = snapshot.revision
    this.asOfSeq = snapshot.asOfSeq
    this.seenSeqs.clear()
    for (const node of snapshot.nodes) {
      if (node.anchorSeq !== undefined) this.seenSeqs.add(node.anchorSeq)
      for (const seq of node.seqs ?? []) this.seenSeqs.add(seq)
    }
    this.pendingAttempts.clear()
    this.attemptAliasBySeq.clear()
    this.pendingChanged.clear()
    this.pendingRemoved.clear()
    this.pendingEdges = false
    this.pendingRuntime = false
    this.pendingSummary = false
    this.pendingDirty = false
    this.currentTurn = undefined
    this.currentStep = undefined
    this.ensureSessionNode()
  }

  applySessionEvent(event: SessionEventLike): SessionDelta | null {
    const changed = this.applyEvent(event)
    if (!changed) return null
    this.rebuildEdges()
    return this.flush()
  }

  setLive(live: boolean): SessionDelta | null {
    if (this.live === live) return null
    this.live = live
    this.summary.live = live
    this.touchSummary()
    return this.flush()
  }

  setTitle(title: string): SessionDelta | null {
    if (!title || this.summary.title === title) return null
    this.summary.title = title
    const session = this.nodes.get(this.sessionNodeId())
    if (session) {
      session.label = title
      this.touchNode(session.id)
    }
    this.touchSummary()
    return this.flush()
  }

  setRuntimeStatus(status: 'running' | 'idle' | 'unknown'): SessionDelta | null {
    if (status === 'running' && this.summary.status !== 'running') {
      this.summary.status = 'running'
      this.touchSummary()
    }
    return this.flush()
  }

  applyAssistantStream(
    frame: AssistantStreamFrameLike,
    now = Date.now()
  ): SessionDelta | null {
    if (frame.type === 'start') {
      this.ensurePendingAttempt(frame.attemptId, frame.turn, frame.step, now)
      this.pendingDirty = true
      return this.flush()
    }
    if (frame.type === 'chunk') {
      const pending = this.pendingAttempts.get(frame.attemptId) ??
        this.ensurePendingAttempt(frame.attemptId, frame.turn, frame.step, now)
      const chunk = frame.chunk
      if (chunk?.type === 'text-delta' && chunk.text) pending.text += chunk.text
      if (chunk?.type === 'reasoning-delta' && chunk.text) pending.reasoning += chunk.text
      this.updatePendingNode(pending)
      this.pendingDirty = true
      return null
    }
    if (frame.type === 'end') {
      const pending = this.pendingAttempts.get(frame.attemptId) ??
        this.ensurePendingAttempt(frame.attemptId, frame.turn, frame.step, now)
      pending.endedAt = now
      const outcome = frame.outcome
      if (outcome?.kind === 'committed') {
        const canonical = this.nodes.get(this.seqNodeId(outcome.seq))
        if (canonical) {
          canonical.attemptId = frame.attemptId
          canonical.startedAt = Math.min(canonical.startedAt ?? pending.startedAt, pending.startedAt)
          canonical.endedAt = Math.max(canonical.endedAt ?? now, now)
          canonical.meta = { ...(canonical.meta ?? {}), runtimeObserved: true }
          this.removeNode(pending.nodeId)
          this.pendingAttempts.delete(frame.attemptId)
          this.attemptAliasBySeq.delete(outcome.seq)
          this.touchNode(canonical.id)
        } else {
          this.attemptAliasBySeq.set(outcome.seq, frame.attemptId)
          const node = this.nodes.get(pending.nodeId)
          if (node) {
            node.status = 'pending'
            node.label = '等待 Session 确认'
            node.endedAt = now
            this.touchNode(node.id)
          }
        }
      } else {
        this.removeNode(pending.nodeId)
        this.pendingAttempts.delete(frame.attemptId)
        this.runtimeOnly.unshift({
          id: `attempt:${frame.attemptId}`,
          sessionId: this.sessionId,
          kind: 'attempt',
          label: '模型响应（未落盘）',
          status: 'aborted',
          createdAt: pending.startedAt,
          endedAt: now,
          detail: pending.text || pending.reasoning || '该次模型请求没有形成可回放的 Session 事件',
          payload: { text: pending.text, reasoning: pending.reasoning }
        })
        this.touchRuntime()
      }
      this.pendingDirty = true
      return this.flush()
    }
    return null
  }

  private ensurePendingAttempt(
    attemptId: string,
    turn: number | undefined,
    step: number | undefined,
    now: number
  ): PendingAttempt {
    const existing = this.pendingAttempts.get(attemptId)
    if (existing) return existing
    const pending: PendingAttempt = {
      nodeId: this.runtimeAttemptNodeId(attemptId),
      attemptId,
      text: '',
      reasoning: '',
      startedAt: now
    }
    this.pendingAttempts.set(attemptId, pending)
    this.setNode({
      id: pending.nodeId,
      sessionId: this.sessionId,
      parentId: this.parentFor(turn, step),
      kind: 'attempt',
      label: '模型响应（实时）',
      status: 'running',
      provenance: 'runtime-only',
      replayable: false,
      attemptId,
      turn,
      step,
      startedAt: now,
      text: '',
      reasoning: '',
      meta: { runtimeOnly: true }
    })
    return pending
  }

  private updatePendingNode(pending: PendingAttempt): void {
    const node = this.nodes.get(pending.nodeId)
    if (!node) return
    node.text = pending.text
    node.reasoning = pending.reasoning
    node.startedAt = pending.startedAt
    if (pending.endedAt !== undefined) node.endedAt = pending.endedAt
    this.touchNode(node.id)
  }

  applyRuntimeSubagent(
    info: SubagentRunInfoLike,
    phase: 'start' | 'end',
    now = Date.now()
  ): SessionDelta | null {
    const previous = this.runtimeSubagents.get(info.runId)
    this.runtimeSubagents.set(info.runId, { ...previous, ...info })
    const existingIndex = this.runtimeOnly.findIndex((item) => item.id === `subagent:${info.runId}`)
    const observation: RuntimeOnlyObservation = {
      id: `subagent:${info.runId}`,
      sessionId: this.sessionId,
      kind: 'subagent',
      label: `${info.local ? '本地' : '外部'}子 Agent · ${info.provider}`,
      status: phase === 'end' ? stopReasonStatus(info.stopReason) : 'running',
      createdAt: previous ? now : now,
      endedAt: phase === 'end' ? now : undefined,
      detail: phase === 'end' && info.stopReason ? `停止原因：${info.stopReason}` : info.id,
      payload: jsonValue(info)
    }
    if (existingIndex >= 0) this.runtimeOnly[existingIndex] = observation
    else this.runtimeOnly.unshift(observation)
    this.touchRuntime()
    return this.flush()
  }

  applyRuntimeError(label: string, detail?: string, now = Date.now()): SessionDelta | null {
    this.runtimeOnly.unshift({
      id: `error:${now}:${Math.random().toString(36).slice(2, 8)}`,
      sessionId: this.sessionId,
      kind: 'error',
      label,
      status: 'error',
      createdAt: now,
      detail
    })
    this.touchRuntime()
    return this.flush()
  }

  flush(): SessionDelta | null {
    if (
      this.pendingChanged.size === 0 &&
      this.pendingRemoved.size === 0 &&
      !this.pendingEdges &&
      !this.pendingRuntime &&
      !this.pendingSummary &&
      !this.pendingDirty
    ) {
      return null
    }
    this.revision += 1
    const upsertNodes = [...this.pendingChanged]
      .map((id) => this.nodes.get(id))
      .filter((node): node is ExecutionNode => node !== undefined)
    const removeNodeIds = [...this.pendingRemoved].filter((id) => !this.nodes.has(id))
    const delta: SessionDelta = {
      sessionId: this.sessionId,
      revision: this.revision,
      asOfSeq: this.asOfSeq,
      upsertNodes,
      removeNodeIds,
      session: { ...this.summary },
      source: this.source,
      stale: this.stale,
      live: this.live
    }
    if (this.pendingEdges) delta.edges = this.edges.map((edge) => ({ ...edge }))
    if (this.pendingRuntime) delta.runtimeOnly = this.runtimeOnly.map((item) => ({ ...item }))
    this.pendingChanged.clear()
    this.pendingRemoved.clear()
    this.pendingEdges = false
    this.pendingRuntime = false
    this.pendingSummary = false
    this.pendingDirty = false
    return delta
  }

  private rebuildEdges(): void {
    const edges = new Map<string, ExecutionEdge>()
    for (const node of this.nodes.values()) {
      if (!node.parentId) continue
      const id = `h:${node.parentId}->${node.id}`
      edges.set(id, {
        id,
        sessionId: this.sessionId,
        from: node.parentId,
        to: node.id,
        kind: 'hierarchy'
      })
    }

    const byParent = new Map<string, ExecutionNode[]>()
    for (const node of this.nodes.values()) {
      if (!node.parentId) continue
      if (node.kind === 'turn' || node.kind === 'step' || node.kind === 'session') continue
      if (node.kind === 'inherited') continue
      const list = byParent.get(node.parentId) ?? []
      list.push(node)
      byParent.set(node.parentId, list)
    }
    for (const list of byParent.values()) {
      list.sort((left, right) =>
        (left.anchorSeq ?? Number.MAX_SAFE_INTEGER) - (right.anchorSeq ?? Number.MAX_SAFE_INTEGER) ||
        (left.startedAt ?? 0) - (right.startedAt ?? 0) ||
        left.id.localeCompare(right.id)
      )
      for (let index = 0; index + 1 < list.length; index += 1) {
        const from = list[index]
        const to = list[index + 1]
        const id = `c:${from.id}->${to.id}`
        edges.set(id, {
          id,
          sessionId: this.sessionId,
          from: from.id,
          to: to.id,
          kind: 'causal'
        })
      }
    }

    for (const node of this.nodes.values()) {
      if (node.kind !== 'assistant') continue
      const ids = node.meta?.toolCallIds
      if (!Array.isArray(ids)) continue
      for (const value of ids) {
        if (typeof value !== 'string') continue
        const target = this.nodes.get(this.toolNodeId(value))
        if (!target) continue
        const id = `c:${node.id}->${target.id}`
        edges.set(id, {
          id,
          sessionId: this.sessionId,
          from: node.id,
          to: target.id,
          kind: 'causal'
        })
      }
    }

    this.edges = [...edges.values()]
    this.pendingEdges = true
  }

  snapshot(source: 'native' | 'cache' = this.source, stale = this.stale): SessionSnapshot {
    return {
      session: { ...this.summary },
      nodes: [...this.nodes.values()].map((node) => ({ ...node })),
      edges: this.edges.map((edge) => ({ ...edge })),
      revision: this.revision,
      asOfSeq: this.asOfSeq,
      source,
      stale,
      live: this.live,
      inheritedEventCount: this.inheritedEventCount,
      runtimeOnly: this.runtimeOnly.map((item) => ({ ...item }))
    }
  }

  markCache(source: 'native' | 'cache', stale: boolean): void {
    this.source = source
    this.stale = stale
  }
}

export function sortNodesForDisplay(nodes: readonly ExecutionNode[]): ExecutionNode[] {
  return [...nodes].sort((left, right) => {
    const leftSeq = left.anchorSeq ?? Number.MAX_SAFE_INTEGER
    const rightSeq = right.anchorSeq ?? Number.MAX_SAFE_INTEGER
    return leftSeq - rightSeq ||
      (left.startedAt ?? 0) - (right.startedAt ?? 0) ||
      left.id.localeCompare(right.id)
  })
}
