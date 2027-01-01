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

export const inject = ['sessionPersistence', 'sessionQuery', 'agents']

export function apply(ctx) {
  ctx.effect(() => {
    let disposed = false
    void (async () => {
      log('fixture apply start')
      if (disposed) return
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
