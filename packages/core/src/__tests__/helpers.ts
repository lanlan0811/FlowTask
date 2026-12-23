import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DELIVERY_BASE_CHECKS, type WriteContext } from '@flowtask/contracts'
import { createCore, type FlowTaskCore } from '..'

export interface TestCore {
  core: FlowTaskCore
  dir: string
  cleanup: () => void
}

function makeWritable(target: string): void {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isDirectory()) {
      fs.chmodSync(target, 0o777)
      for (const entry of fs.readdirSync(target)) makeWritable(path.join(target, entry))
    } else {
      fs.chmodSync(target, 0o666)
    }
  } catch {
    // 清理时忽略无法修改属性的节点
  }
}

export function createTestCore(options: { now?: () => Date; autoRevision?: boolean } = {}): TestCore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-core-test-'))
  const core = createCore({ dataDir: dir, now: options.now })
  // 旧测试先保留原有调用形态；未显式给修订号时由代理读取当前修订填入。
  // 专门的并发/缺失测试传 autoRevision:false，直接命中 Core 的拒绝路径。
  if (options.autoRevision !== false) {
    const mutators = new Set([
      'update',
      'createNode',
      'updateNode',
      'acceptNode',
      'acceptSubtree',
      'rejectNode',
      'finalize',
      'startRound',
      'closeRound',
      'generateTasks',
      'vote',
      'mergeNodes',
      'moveNode',
      'deleteNode',
      'undo'
    ])
    const raw = core.brainstorms
    const withRevision = new Proxy(raw, {
      get(target, property) {
        const method = Reflect.get(target, property, target)
        if (typeof method !== 'function' || !mutators.has(String(property))) {
          return typeof method === 'function' ? method.bind(target) : method
        }
        return (input: unknown, ...rest: unknown[]) => {
          let next = input
          if (
            next &&
            typeof next === 'object' &&
            'brainstormId' in next &&
            typeof next.brainstormId === 'string' &&
            !('expectedRevision' in next)
          ) {
            next = {
              ...next,
              expectedRevision: target.overview(next.brainstormId).brainstorm.revision
            }
          }
          return method.call(target, next, ...rest)
        }
      }
    })
    Object.defineProperty(core, 'brainstorms', { configurable: true, value: withRevision })
  }
  return {
    core,
    dir,
    cleanup: () => {
      try {
        core.close()
      } finally {
        makeWritable(dir)
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 })
      }
    }
  }
}

export const ui = (actor = 'user'): WriteContext => ({ source: 'ui', actor })
export const mcp = (actor = 'mcp-test'): WriteContext => ({ source: 'mcp', actor })
export const rest = (actor = 'rest-test'): WriteContext => ({ source: 'rest', actor })
export const fcvm = (actor = 'fcvm-test'): WriteContext => ({ source: 'fcvm', actor })

export function errorCode(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (error) {
    return (error as { code?: string }).code ?? 'UNKNOWN'
  }
}

/**
 * 只供与门禁无关的旧测试保留原关注点：由桌面上下文明确保存一个仅提示的
 * 自定义策略（这是正常产品允许的显式例外），不是缺配置，也不省略保存校验。
 */
export function useNonEnforcedGateForTest(core: FlowTaskCore, rootTaskId: string): void {
  const workspaceRoot = path.join(core.dataDir, 'non-enforced-gate-workspace')
  fs.mkdirSync(workspaceRoot, { recursive: true })
  core.deliveryGate.savePolicy(
    {
      rootTaskId,
      profile: 'custom',
      enforced: false,
      requiredChecks: [...DELIVERY_BASE_CHECKS],
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    },
    ui('test-gate-exception')
  )
}
