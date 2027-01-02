import path from 'node:path'
import type { ArtifactType } from './types'

export type PreviewKind =
  | 'code'
  | 'markdown'
  | 'text'
  | 'json'
  | 'csv'
  | 'image'
  | 'svg'
  | 'pdf'
  | 'html'
  | 'audio'
  | 'video'
  | 'binary'
  | 'unsupported'

const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'jsonc', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts',
  'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'php', 'swift', 'scala', 'sh', 'bash', 'zsh', 'ps1',
  'css', 'scss', 'less', 'vue', 'svelte', 'sql', 'graphql', 'gql', 'xml', 'yaml', 'yml', 'toml',
  'ini', 'conf', 'env', 'dockerfile', 'gradle', 'properties'
])

const DATASET_EXTENSIONS = new Set(['csv', 'tsv', 'json', 'jsonl', 'ndjson', 'parquet'])

const DIAGRAM_EXTENSIONS = new Set(['svg', 'mmd', 'mermaid', 'dot', 'drawio'])

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
  xml: 'application/xml',
  yml: 'application/yaml',
  yaml: 'application/yaml'
}

function startsWith(buffer: Uint8Array, signature: number[]): boolean {
  if (buffer.length < signature.length) return false
  return signature.every((value, index) => buffer[index] === value)
}

function ascii(buffer: Uint8Array, start: number, length: number): string {
  return Buffer.from(buffer.subarray(start, start + length)).toString('ascii')
}

function decodeText(buffer: Uint8Array): string | undefined {
  if (buffer.includes(0)) return undefined
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    if (text.length === 0) return ''
    let suspicious = 0
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0
      if (code < 9 || (code > 13 && code < 32)) suspicious += 1
    }
    if (suspicious > Math.max(2, text.length * 0.01)) return undefined
    return text
  } catch {
    return undefined
  }
}

export function sniffMime(buffer: Uint8Array, filename: string): string {
  const extension = path.extname(filename).slice(1).toLowerCase()
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (ascii(buffer, 0, 6) === 'GIF87a' || ascii(buffer, 0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WEBP') return 'image/webp'
  if (ascii(buffer, 0, 5) === '%PDF-') return 'application/pdf'
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06])) {
    if (['docx', 'xlsx', 'pptx'].includes(extension)) {
      return MIME_BY_EXTENSION[extension] ?? 'application/zip'
    }
    return 'application/zip'
  }
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WAVE') return 'audio/wav'
  if (ascii(buffer, 0, 4) === 'OggS') return 'audio/ogg'
  if (ascii(buffer, 0, 3) === 'ID3') return 'audio/mpeg'
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0) return 'audio/mpeg'
  if (ascii(buffer, 4, 4) === 'ftyp') return extension === 'm4a' ? 'audio/mp4' : 'video/mp4'
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm'

  const head = Buffer.from(buffer.subarray(0, 4096)).toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
  const lowerHead = head.toLowerCase()
  if (/^<\?xml[\s\S]*?<svg[\s>]/i.test(lowerHead) || /^<svg[\s>]/i.test(lowerHead)) {
    return 'image/svg+xml'
  }
  if (/^<!doctype\s+html/i.test(lowerHead) || /^<html[\s>]/i.test(lowerHead)) {
    return 'text/html'
  }
  const text = decodeText(buffer)
  if (text !== undefined) {
    const trimmed = text.trim()
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        JSON.parse(trimmed)
        return extension === 'jsonl' || extension === 'ndjson' ? 'application/x-ndjson' : 'application/json'
      } catch {
        // 不完整或非 JSON 的文本继续按扩展名/文本处理。
      }
    }
    return MIME_BY_EXTENSION[extension] ?? 'text/plain'
  }
  return MIME_BY_EXTENSION[extension] ?? 'application/octet-stream'
}

export function isTextualMime(mime: string): boolean {
  return mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/x-ndjson' ||
    mime === 'application/xml' ||
    mime === 'application/yaml' ||
    mime === 'image/svg+xml'
}

export function isTextualArtifact(mime: string): boolean {
  return isTextualMime(mime)
}

export function classifyArtifactType(
  mime: string,
  extension: string | undefined,
  hint?: ArtifactType
): ArtifactType {
  const ext = (extension ?? '').toLowerCase()
  if (hint === 'report' || hint === 'test-result') return hint
  if (mime.startsWith('image/')) return ext === 'svg' ? 'diagram' : 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime === 'text/html') return 'web-page'
  if (mime === 'application/pdf' || mime.includes('wordprocessing') || mime.includes('spreadsheet') ||
      mime.includes('presentation') || mime === 'application/msword' || mime === 'application/vnd.ms-excel' ||
      mime === 'application/vnd.ms-powerpoint') {
    return 'document'
  }
  if (DATASET_EXTENSIONS.has(ext) || mime === 'text/csv' || mime === 'text/tab-separated-values' ||
      mime === 'application/json' || mime === 'application/x-ndjson') {
    return 'dataset'
  }
  if (DIAGRAM_EXTENSIONS.has(ext)) return 'diagram'
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx' || ext === 'txt' || ext === 'rst') return 'document'
  if (CODE_EXTENSIONS.has(ext)) return 'code'
  if (mime.startsWith('text/')) return 'file'
  return 'other'
}

export function inferTypeHint(relativePath: string): ArtifactType | undefined {
  const name = path.posix.basename(relativePath.replace(/\\/g, '/')).toLowerCase()
  if (/^(junit|test-results?|testreport|vitest-results?|playwright-results?)([-_.].*)?\.(json|xml)$/.test(name)) {
    return 'test-result'
  }
  if (/^(report|summary|coverage)([-_.].*)?\.(md|json|html|xml)$/.test(name)) {
    return 'report'
  }
  return undefined
}

export function previewKindFor(mime: string, type: ArtifactType): PreviewKind {
  if (mime === 'image/svg+xml') return 'svg'
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'text/html') return 'html'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (mime === 'application/json' || mime === 'application/x-ndjson') return 'json'
  if (mime === 'text/csv' || mime === 'text/tab-separated-values') return 'csv'
  if (mime === 'text/markdown') return 'markdown'
  if (isTextualMime(mime)) return type === 'code' ? 'code' : 'text'
  return 'binary'
}
