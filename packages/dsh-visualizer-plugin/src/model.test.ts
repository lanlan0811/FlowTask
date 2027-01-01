import { describe, expect, it } from 'vitest'
import { SessionModel } from './model'
import type { SessionEventLike, SessionHeaderLike } from './protocol'

const header: SessionHeaderLike = {
  id: 'session-1',
  createdAt: 1_000,
  cwd: 'D:/workspace',
  version: 1,
  isSeeded: false
}

const events: SessionEventLike[] = [
  { type: 'turn/start', seq: 0, time: 1_000, data: { turn: 0 } },
  { type: 'step/start', seq: 1, time: 1_001, data: { turn: 0, step: 0 } },
  {
    type: 'user/message',
    seq: 2,
    time: 1_002,
    data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '请检查项目' }] }
  },
  {
    type: 'assistant/message',
    seq: 3,
    time: 1_003,
    data: {
      turn: 0,
      step: 0,
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '先读取文件' },
          { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"a.ts"}' }
        ]
      },
      stream: []
    }
  },
  {
    type: 'tool/call',
    seq: 4,
    time: 1_004,
    data: { turn: 0, step: 0, callId: 'call-1', name: 'read', arguments: '{"path":"a.ts"}' }
  },
  {
    type: 'tool/result',
    seq: 5,
    time: 1_005,
    data: {
      turn: 0,
      step: 0,
      message: {
        role: 'tool',
        toolCallId: 'call-1',
        content: [{ type: 'text', text: '文件内容' }]
      }
    }
  },
  {
    type: 'assistant/message',
    seq: 6,
    time: 1_006,
    data: {
      turn: 0,
      step: 0,
      message: { role: 'assistant', content: [{ type: 'text', text: '检查完成' }] },
      stream: []
    }
  },
  {
    type: 'turn/end',
    seq: 7,
    time: 1_007,
    data: { turn: 0, reason: { kind: 'completed' } }
  }
]

function toolNodes(model: SessionModel) {
  return model.snapshot().nodes.filter((node) => node.kind === 'tool')
}

describe('SessionModel 单一执行模型', () => {
  it('工具调用与结果合并为一个逻辑节点，并保留两个 seq', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    const tools = toolNodes(model)
    expect(tools).toHaveLength(1)
    expect(tools[0]?.id).toBe('k:session-1:tool:call-1')
    expect(tools[0]?.seqs).toEqual([4, 5])
    expect(tools[0]?.status).toBe('completed')
    expect(tools[0]?.text).toBe('文件内容')
  })

  it('重复 Session 事件完全幂等', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    const before = model.snapshot()
    expect(model.applySessionEvent(events[4]!)).toBeNull()
    expect(model.applySessionEvent(events[4]!)).toBeNull()
    const after = model.snapshot()
    expect(after.nodes).toHaveLength(before.nodes.length)
    expect(after.edges).toHaveLength(before.edges.length)
    expect(after.revision).toBe(before.revision)
  })

  it('模型流先结束后提交时，不产生第二个 Assistant 节点', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    model.applyAssistantStream(
      { type: 'start', attemptId: 'attempt-1', turn: 0, step: 0 },
      2_000
    )
    expect(model.snapshot().nodes.some((node) => node.id === 'r:session-1:attempt:attempt-1')).toBe(true)
    expect(
      model.applyAssistantStream(
        {
          type: 'end',
          attemptId: 'attempt-1',
          outcome: { kind: 'committed', eventType: 'assistant/message', seq: 6 }
        },
        2_050
      )
    ).not.toBeNull()
    const canonical = model.snapshot().nodes.find((node) => node.id === 's:session-1:seq:6')
    expect(canonical?.attemptId).toBe('attempt-1')
    expect(model.snapshot().nodes.some((node) => node.id.startsWith('r:session-1:attempt:'))).toBe(false)
  })

  it('提交事件先到时，后续流结束只补充原节点', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    model.applyAssistantStream(
      { type: 'start', attemptId: 'attempt-2', turn: 0, step: 0 },
      2_000
    )
    model.applyAssistantStream(
      {
        type: 'end',
        attemptId: 'attempt-2',
        outcome: { kind: 'committed', eventType: 'assistant/message', seq: 6 }
      },
      2_050
    )
    const snapshot = model.snapshot()
    expect(snapshot.nodes.filter((node) => node.kind === 'assistant')).toHaveLength(2)
    expect(snapshot.nodes.some((node) => node.id.startsWith('r:session-1:attempt:'))).toBe(false)
  })

  it('未落盘的模型流只进入诊断区，不进入正式节点', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    model.applyAssistantStream(
      { type: 'start', attemptId: 'attempt-3', turn: 0, step: 0 },
      3_000
    )
    model.applyAssistantStream(
      {
        type: 'end',
        attemptId: 'attempt-3',
        outcome: { kind: 'abandoned' }
      },
      3_100
    )
    const snapshot = model.snapshot()
    expect(snapshot.nodes.some((node) => node.id.startsWith('r:session-1:attempt:'))).toBe(false)
    expect(snapshot.runtimeOnly.some((item) => item.kind === 'attempt')).toBe(true)
  })

  it('Fork 继承前缀被折叠且不计入子 Session 自己的节点', () => {
    const model = new SessionModel(header.id)
    model.load(header, 3, events, false)
    const snapshot = model.snapshot()
    expect(snapshot.nodes.some((node) => node.id === 's:session-1:inherited')).toBe(true)
    expect(
      snapshot.nodes.some(
        (node) => node.kind !== 'inherited' && node.anchorSeq !== undefined && node.anchorSeq < 3
      )
    ).toBe(false)
    expect(snapshot.asOfSeq).toBe(7)
    expect(snapshot.inheritedEventCount).toBe(3)
  })

  it('压缩替换保留原始事件并标记被替换节点', () => {
    const model = new SessionModel(header.id)
    model.load(header, 0, events, false)
    model.applySessionEvent({
      type: 'user/message',
      seq: 8,
      time: 1_100,
      data: { role: 'user', content: [{ type: 'text', text: '压缩后的摘要' }] },
      surfaceOp: { op: 'replace', startSeq: 2, endSeq: 3 }
    })
    const snapshot = model.snapshot()
    expect(snapshot.nodes.find((node) => node.anchorSeq === 2)?.replaced).toBe(true)
    expect(snapshot.nodes.find((node) => node.anchorSeq === 3)?.replaced).toBe(true)
    expect(snapshot.nodes.some((node) => node.anchorSeq === 8)).toBe(true)
  })

  it('重复应用实时流与 Session 事件不会增加规范节点或边', () => {
    const baseline = new SessionModel(header.id)
    baseline.load(header, 0, events, true)
    const baselineSnapshot = baseline.snapshot()

    const live = new SessionModel(header.id)
    live.load(header, 0, events, true)
    for (let index = 0; index < 3; index += 1) {
      live.applyAssistantStream(
        { type: 'start', attemptId: 'attempt-4', turn: 0, step: 0 },
        4_000 + index
      )
      live.applyAssistantStream(
        {
          type: 'chunk',
          attemptId: 'attempt-4',
          chunk: { type: 'text-delta', text: '实时文本' }
        },
        4_001 + index
      )
      live.flush()
      live.applyAssistantStream(
        {
          type: 'end',
          attemptId: 'attempt-4',
          outcome: { kind: 'committed', eventType: 'assistant/message', seq: 6 }
        },
        4_002 + index
      )
      live.applySessionEvent(events[6]!)
    }
    const liveSnapshot = live.snapshot()
    const baselineIds = baselineSnapshot.nodes.map((node) => node.id).sort()
    const liveIds = liveSnapshot.nodes.map((node) => node.id).sort()
    expect(liveIds).toEqual(baselineIds)
    expect(liveSnapshot.edges.map((edge) => edge.id).sort()).toEqual(
      baselineSnapshot.edges.map((edge) => edge.id).sort()
    )
  })
})
