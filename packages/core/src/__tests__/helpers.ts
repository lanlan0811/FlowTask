import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WriteContext } from '@flowtask/contracts'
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

export function createTestCore(options: { now?: () => Date } = {}): TestCore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-core-test-'))
  const core = createCore({ dataDir: dir, now: options.now })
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
