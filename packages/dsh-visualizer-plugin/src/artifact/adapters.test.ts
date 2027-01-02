import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SessionEventLike } from '../protocol'
import {
  extractToolCandidates,
  parseApplyPatch,
  parseToolArguments,
  pendingCallFromEvent,
  resultCallId
} from './adapters'
import { classifyArtifactType, inferTypeHint, isTextualMime, previewKindFor, sniffMime } from './mime'

describe('artifact tool adapters', () => {
  it('解析真实 DSH 文件工具夹具并只识别写入、编辑和补丁', () => {
    const fixturePath = path.join(process.cwd(), 'packages', 'dsh-visualizer-plugin', 'src', 'artifact', 'fixtures', 'dsh-file-tools.json')
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as { events: SessionEventLike[] }
    const calls = new Map<string, ReturnType<typeof pendingCallFromEvent>>()
    const candidates: ReturnType<typeof extractToolCandidates> = []
    for (const event of fixture.events) {
      const call = pendingCallFromEvent(event)
      if (call) {
        calls.set(call.callId, call)
        continue
      }
      const callId = resultCallId(event)
      const pending = callId ? calls.get(callId) : undefined
      if (pending) candidates.push(...extractToolCandidates('fixture', pending, event))
    }
    expect(candidates.map((item) => [item.rawPath, item.operation])).toEqual([
      ['notes/plan.md', 'changed'],
      ['notes/plan.md', 'changed'],
      ['notes/old.md', 'changed'],
      ['notes/plan.md', 'changed'],
      ['notes/remove.md', 'deleted']
    ])
  })

  it('补丁解析支持新增、更新、删除和移动，不执行补丁', () => {
    const entries = parseApplyPatch([
      '*** Begin Patch',
      '*** Add File: a.txt',
      '+a',
      '*** Update File: b.txt',
      '*** Move to: c.txt',
      '@@',
      '-old',
      '+new',
      '*** Delete File: d.txt',
      '*** End Patch'
    ].join('\n'))
    expect(entries).toEqual([
      { operation: 'add', filePath: 'a.txt' },
      { operation: 'update', filePath: 'b.txt', moveTo: 'c.txt' },
      { operation: 'delete', filePath: 'd.txt' }
    ])
  })

  it('损坏参数、读取工具和失败结果不产生候选', () => {
    expect(parseToolArguments('{bad json')).toBeUndefined()
    const readCall = pendingCallFromEvent({
      type: 'tool/call',
      seq: 1,
      time: 1,
      data: { callId: 'c1', name: 'read', arguments: '{"file_path":"a.ts"}' }
    })
    expect(readCall).toBeDefined()
    expect(extractToolCandidates('s', readCall!, {
      type: 'tool/result',
      seq: 2,
      time: 2,
      data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] } }
    })).toEqual([])
    const writeCall = pendingCallFromEvent({
      type: 'tool/call',
      seq: 3,
      time: 3,
      data: { callId: 'c2', name: 'write', arguments: '{"file_path":"a.ts","content":"x"}' }
    })
    expect(extractToolCandidates('s', writeCall!, {
      type: 'tool/result',
      seq: 4,
      time: 4,
      data: { message: { toolCallId: 'c2', isError: true, content: [] } }
    })).toEqual([])
  })
})

describe('artifact MIME and classification', () => {
  it('根据文件头识别主要类型而不只依赖扩展名', () => {
    expect(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'x.bin')).toBe('image/png')
    expect(sniffMime(Buffer.from('%PDF-1.7'), 'x.txt')).toBe('application/pdf')
    expect(sniffMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'x.txt')).toBe('image/svg+xml')
    expect(sniffMime(Buffer.from('<!doctype html><html></html>'), 'x.txt')).toBe('text/html')
    expect(sniffMime(Buffer.from('{"a":1}'), 'x.txt')).toBe('application/json')
    expect(sniffMime(Buffer.from('# 标题'), 'x.md')).toBe('text/markdown')
    expect(sniffMime(Buffer.from([0x00, 0x01, 0x02]), 'x.bin')).toBe('application/octet-stream')
  })

  it('分类与预览类型覆盖代码、文档、网页、媒体、数据与二进制', () => {
    expect(classifyArtifactType('text/typescript', 'ts')).toBe('code')
    expect(classifyArtifactType('text/html', 'html')).toBe('web-page')
    expect(classifyArtifactType('image/svg+xml', 'svg')).toBe('diagram')
    expect(classifyArtifactType('image/png', 'png')).toBe('image')
    expect(classifyArtifactType('text/csv', 'csv')).toBe('dataset')
    expect(classifyArtifactType('application/pdf', 'pdf')).toBe('document')
    expect(classifyArtifactType('text/plain', '', 'test-result')).toBe('test-result')
    expect(isTextualMime('text/markdown')).toBe(true)
    expect(isTextualMime('image/png')).toBe(false)
    expect(previewKindFor('text/html', 'web-page')).toBe('html')
    expect(previewKindFor('application/pdf', 'document')).toBe('pdf')
    expect(previewKindFor('image/svg+xml', 'diagram')).toBe('svg')
    expect(previewKindFor('application/octet-stream', 'other')).toBe('binary')
    expect(inferTypeHint('report.md')).toBe('report')
    expect(inferTypeHint('tests/test-results.json')).toBe('test-result')
    expect(inferTypeHint('src/main.ts')).toBeUndefined()
  })
})
