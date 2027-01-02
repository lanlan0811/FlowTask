import fs from 'node:fs'
import path from 'node:path'

const SESSION_ID = 'visualizer-fixture-001'

function log(message) {
  try {
    const file = path.join(process.env.DSH_HOME || '.', 'visualizer-fixture.log')
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    // 验收夹具日志失败不影响 DSH。
  }
}

function textBlock(text) {
  return { type: 'text', text }
}

function message(id, role, content, source) {
  return { id, role, content, source }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const historyFixtures = [
  {
    id: 'visualizer-fixture-history-002',
    title: '修复登录超时与重试策略',
    base: Date.now() - 3_600_000,
    userText: '登录请求偶发超时，请定位重试策略',
    assistantText: '我先检查重试配置。',
    toolName: 'read_file',
    toolArgs: '{"path":"src/auth/retry.ts"}',
    toolResult: '发现固定退避 2s，缺少抖动与上限。',
    finalText: '建议增加指数退避、随机抖动和最大重试次数。'
  },
  {
    id: 'visualizer-fixture-history-003',
    title: '整理发布检查清单',
    base: Date.now() - 7_200_000,
    userText: '整理这次发布的验收检查清单',
    assistantText: '我会核对构建、测试与发布说明。',
    toolName: 'read_file',
    toolArgs: '{"path":"release/checklist.md"}',
    toolResult: '已读取检查清单。',
    finalText: '构建、测试、发布说明三项均已确认。'
  }
]

async function createHistorySession(ctx, fixture) {
  if (await ctx.sessionPersistence.stat(fixture.id)) return
  const handle = await ctx.sessionPersistence.create({
    version: 4,
    id: fixture.id,
    createdAt: fixture.base,
    cwd: 'D:/visualizer-fixture',
    isSeeded: false
  })
  const callId = `${fixture.id}-call`
  const events = [
    { type: 'turn/start', seq: 0, time: fixture.base, data: { turn: 1 } },
    { type: 'step/start', seq: 1, time: fixture.base + 10, data: { turn: 1, step: 1 } },
    {
      type: 'user/message',
      seq: 2,
      time: fixture.base + 20,
      data: message(`${fixture.id}-user`, 'user', [textBlock(fixture.userText)], { kind: 'user' }),
      surfaceOp: 'append'
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: fixture.base + 1_000,
      data: {
        turn: 1,
        step: 1,
        message: message(
          `${fixture.id}-assistant-1`,
          'assistant',
          [
            textBlock(fixture.assistantText),
            { type: 'tool-call', id: callId, name: fixture.toolName, arguments: fixture.toolArgs }
          ],
          { kind: 'model', provider: 'fixture', model: 'fixture-model' }
        ),
        stream: []
      },
      surfaceOp: 'append'
    },
    {
      type: 'tool/call',
      seq: 4,
      time: fixture.base + 1_100,
      data: { turn: 1, step: 1, callId, name: fixture.toolName, arguments: fixture.toolArgs }
    },
    {
      type: 'tool/result',
      seq: 5,
      time: fixture.base + 1_500,
      data: {
        turn: 1,
        step: 1,
        message: {
          ...message(
            `${fixture.id}-tool`,
            'tool',
            [textBlock(fixture.toolResult)],
            { kind: 'tool', callId }
          ),
          toolCallId: callId
        }
      },
      surfaceOp: 'append'
    },
    {
      type: 'assistant/message',
      seq: 6,
      time: fixture.base + 2_000,
      data: {
        turn: 1,
        step: 1,
        message: message(
          `${fixture.id}-assistant-2`,
          'assistant',
          [textBlock(fixture.finalText)],
          { kind: 'model', provider: 'fixture', model: 'fixture-model' }
        ),
        stream: []
      },
      surfaceOp: 'append'
    },
    {
      type: 'step/end',
      seq: 7,
      time: fixture.base + 2_100,
      data: { turn: 1, step: 1 }
    },
    {
      type: 'turn/end',
      seq: 8,
      time: fixture.base + 2_150,
      data: { turn: 1, reason: { kind: 'completed' } }
    },
    {
      type: 'session/title',
      seq: 9,
      time: fixture.base + 2_250,
      data: { title: fixture.title, messageSeqs: [], source: { kind: 'user' } }
    }
  ]
  await handle.append(events)
  await handle.flush()
  await handle.close()
  log(`fixture history session created: ${fixture.id}`)
}

async function createArtifactSession(ctx) {
  const id = 'visualizer-fixture-artifacts-004'
  if (await ctx.sessionPersistence.stat(id)) return
  const dshHome = process.env.DSH_HOME || process.cwd()
  const cwd = path.join(dshHome, 'artifact-fixture-workspace')
  fs.mkdirSync(path.join(cwd, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(cwd, 'report.md'), '# 发布报告 v2\n\n这是 Artifact Center 验收报告。\n\nAPI_KEY=fixture-secret\n', 'utf8')
  fs.writeFileSync(path.join(cwd, 'page.html'), '<!doctype html><html><body><h1>隔离预览</h1><script>parent.__artifactPreviewExecuted=true</script></body></html>', 'utf8')
  fs.writeFileSync(path.join(cwd, 'assets', 'results.csv'), 'case,status\ncreate,passed\nmodify,passed\n', 'utf8')
  fs.writeFileSync(path.join(cwd, 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" rx="18" fill="#dbeafe"/><text x="24" y="68" font-size="20" fill="#1e3a8a">Artifact Flow</text></svg>', 'utf8')
  const base = Date.now() - 10 * 60_000
  const handle = await ctx.sessionPersistence.create({
    version: 4,
    id,
    createdAt: base,
    cwd,
    isSeeded: false
  })
  const files = [
    ['report.md', '# 发布报告 v2\n\n这是 Artifact Center 验收报告。\n\nAPI_KEY=fixture-secret\n'],
    ['page.html', '<!doctype html><html><body><h1>隔离预览</h1></body></html>'],
    ['assets/results.csv', 'case,status\ncreate,passed\nmodify,passed\n'],
    ['diagram.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" rx="18" fill="#dbeafe"/><text x="24" y="68" font-size="20" fill="#1e3a8a">Artifact Flow</text></svg>']
  ]
  const events = [
    { type: 'turn/start', seq: 0, time: base, data: { turn: 1 } },
    { type: 'step/start', seq: 1, time: base + 10, data: { turn: 1, step: 1 } },
    {
      type: 'user/message',
      seq: 2,
      time: base + 20,
      data: message(`${id}-user`, 'user', [textBlock('生成发布报告、页面和测试数据')], { kind: 'user' }),
      surfaceOp: 'append'
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: base + 30,
      data: {
        turn: 1,
        step: 1,
        message: message(
          `${id}-assistant`,
          'assistant',
          [
            textBlock('我会生成报告、页面与测试数据。'),
            ...files.map(([filePath, content], index) => ({
              type: 'tool-call',
              id: `${id}-call-${index + 1}`,
              name: 'write',
              arguments: JSON.stringify({ file_path: filePath, content })
            }))
          ],
          { kind: 'model', provider: 'fixture', model: 'fixture-model' }
        ),
        stream: []
      },
      surfaceOp: 'append'
    }
  ]
  let seq = 4
  for (const [index, [filePath, content]] of files.entries()) {
    const callId = `${id}-call-${index + 1}`
    events.push({
      type: 'tool/call',
      seq: seq++,
      time: base + 100 * (index + 1),
      data: {
        turn: 1,
        step: 1,
        callId,
        name: 'write',
        arguments: JSON.stringify({ file_path: filePath, content })
      }
    })
    events.push({
      type: 'tool/result',
      seq: seq++,
      time: base + 100 * (index + 1) + 30,
      data: {
        turn: 1,
        step: 1,
        message: {
          ...message(
            `${id}-tool-${index + 1}`,
            'tool',
            [textBlock(`Wrote ${filePath}`)],
            { kind: 'tool', callId }
          ),
          toolCallId: callId
        }
      },
      surfaceOp: 'append'
    })
  }
  events.push(
    { type: 'step/end', seq: seq++, time: base + 900, data: { turn: 1, step: 1 } },
    { type: 'turn/end', seq: seq++, time: base + 950, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'session/title', seq: seq++, time: base + 1_000, data: { title: 'Artifact Center 验收会话', messageSeqs: [], source: { kind: 'user' } } }
  )
  await handle.append(events)
  await handle.flush()
  await handle.close()
  log(`fixture artifact session created: ${id}`)
}

export const inject = ['sessionPersistence', 'sessionQuery', 'agents']

export function apply(ctx) {
  ctx.effect(() => {
    let disposed = false
    void (async () => {
      log('fixture apply start')
      if (disposed) return
      if (process.env.VISUALIZER_UI_AUDIT === '1') {
        for (const fixture of historyFixtures) {
          if (disposed) return
          await createHistorySession(ctx, fixture)
        }
        await createArtifactSession(ctx)
      }
      if (await ctx.sessionPersistence.stat(SESSION_ID)) {
        log('fixture session already exists')
        return
      }
      const base = Date.now() - 60_000
      const handle = await ctx.sessionPersistence.create({
        version: 4,
        id: SESSION_ID,
        createdAt: base,
        cwd: 'D:/visualizer-fixture',
        isSeeded: false
      })
      log('fixture handle created')
      const events = [
        { type: 'turn/start', seq: 0, time: base, data: { turn: 1 } },
        { type: 'step/start', seq: 1, time: base + 10, data: { turn: 1, step: 1 } },
        {
          type: 'user/message',
          seq: 2,
          time: base + 20,
          data: message('fixture-user-1', 'user', [textBlock('请检查 README 并说明项目结构')], { kind: 'user' }),
          surfaceOp: 'append'
        },
        {
          type: 'assistant/message',
          seq: 3,
          time: base + 1_000,
          data: {
            turn: 1,
            step: 1,
            message: message(
              'fixture-assistant-1',
              'assistant',
              [textBlock('我先读取 README。'), { type: 'tool-call', id: 'fixture-call-1', name: 'read_file', arguments: '{"path":"README.md"}' }],
              { kind: 'model', provider: 'fixture', model: 'fixture-model' }
            ),
            stream: []
          },
          surfaceOp: 'append'
        },
        {
          type: 'tool/call',
          seq: 4,
          time: base + 1_100,
          data: { turn: 1, step: 1, callId: 'fixture-call-1', name: 'read_file', arguments: '{"path":"README.md"}' }
        },
        {
          type: 'tool/result',
          seq: 5,
          time: base + 1_500,
          data: {
            turn: 1,
            step: 1,
            message: {
              ...message(
                'fixture-tool-1',
                'tool',
                [textBlock('README 摘要：本地优先的任务调度项目。')],
                { kind: 'tool', callId: 'fixture-call-1' }
              ),
              toolCallId: 'fixture-call-1'
            }
          },
          surfaceOp: 'append'
        },
        {
          type: 'assistant/message',
          seq: 6,
          time: base + 2_000,
          data: {
            turn: 1,
            step: 1,
            message: message(
              'fixture-assistant-2',
              'assistant',
              [textBlock('README 说明这是一个本地优先的任务调度项目。')],
              { kind: 'model', provider: 'fixture', model: 'fixture-model' }
            ),
            stream: []
          },
          surfaceOp: 'append'
        },
        {
          type: 'step/end',
          seq: 7,
          time: base + 2_100,
          data: { turn: 1, step: 1 }
        },
        {
          type: 'turn/end',
          seq: 8,
          time: base + 2_150,
          data: { turn: 1, reason: { kind: 'completed' } }
        },
        {
          type: 'session/title',
          seq: 9,
          time: base + 2_250,
          data: {
            title: '可视化验收会话',
            messageSeqs: [],
            source: { kind: 'user' }
          }
        }
      ]
      await handle.append(events)
      log('fixture events appended')
      await handle.flush()
      await handle.close()
      log('fixture session complete')
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      try {
        const sessions = await ctx.sessionQuery.listSessions()
        log(`fixture listSessions count=${sessions.length} ids=${sessions.map((item) => item.header.id).join(',')}`)
        const logSnapshot = await ctx.sessionQuery.readSession(SESSION_ID)
        log(`fixture readSession events=${logSnapshot.events.length}`)
      } catch (error) {
        log(`fixture query failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      await sleep(5_000)
      try {
        if (typeof ctx.emit !== 'function') throw new Error('ctx.emit is unavailable')
        const handle = await ctx.agents.resume({ resumeSessionId: SESSION_ID })
        const agent = handle.agent
        log('fixture agent resumed')
        ctx.emit('agent/assistant-stream', {
          agent,
          frame: { type: 'start', attemptId: 'fixture-live-attempt', turn: 1, step: 1 }
        })
        ctx.emit('agent/assistant-stream', {
          agent,
          frame: {
            type: 'chunk',
            attemptId: 'fixture-live-attempt',
            chunk: { type: 'text-delta', text: '实时补充内容' }
          }
        })
        log('fixture live pending emitted')
        const marker = path.join(process.env.DSH_HOME || '.', 'visualizer-live-release')
        for (let attempt = 0; attempt < 240; attempt += 1) {
          if (fs.existsSync(marker)) break
          await sleep(500)
        }
        ctx.emit('agent/assistant-stream', {
          agent,
          frame: {
            type: 'end',
            attemptId: 'fixture-live-attempt',
            outcome: { kind: 'committed', eventType: 'assistant/message', seq: 6 }
          }
        })
        log('fixture live end emitted')
        try {
          const after = await ctx.sessionQuery.readSession(SESSION_ID)
          log(`fixture after live events=${after.events.map((event) => `${event.seq}:${event.type}`).join(',')}`)
        } catch (error) {
          log(`fixture after live read failed: ${error instanceof Error ? error.message : String(error)}`)
        }
        await handle.dispose()
        log('fixture agent disposed')
      } catch (error) {
        log(`fixture live failed: ${error instanceof Error ? error.stack : String(error)}`)
      }
    })().catch((error) => {
      log(`fixture failed: ${error instanceof Error ? error.stack : String(error)}`)
      console.error('visualizer acceptance fixture failed', error)
    })
    return () => {
      disposed = true
    }
  })
}
