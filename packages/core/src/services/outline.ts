import type { OutlineError, OutlineNode, OutlinePreview } from '@flowtask/contracts'

export const OUTLINE_MAX_NODES = 500
export const OUTLINE_MAX_DEPTH = 16
export const OUTLINE_MAX_TITLE_LENGTH = 500

const BULLET_PATTERN = /^(?:[-*+]|\d+[.)])\s+(.*)$/
const CHECKBOX_PATTERN = /^\[[ xX]\]\s+(.*)$/
const MARKER_ONLY_PATTERN = /^(?:[-*+]|\d+[.)])$/

interface StackEntry {
  indent: number
  node: OutlineNode
}

function countNodes(nodes: OutlineNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countNodes(node.children), 0)
}

function stripBullet(raw: string): { content: string; hadBullet: boolean } {
  if (MARKER_ONLY_PATTERN.test(raw)) {
    return { content: '', hadBullet: true }
  }
  const bullet = BULLET_PATTERN.exec(raw)
  if (bullet) {
    const afterBullet = bullet[1] ?? ''
    const checkbox = CHECKBOX_PATTERN.exec(afterBullet)
    return { content: (checkbox ? checkbox[1] : afterBullet) ?? '', hadBullet: true }
  }
  return { content: raw, hadBullet: false }
}

/**
 * 将 Markdown 列表或缩进大纲解析成任务树。
 * - 空行忽略；支持 `-` / `*` / `+` / `1.` 列表符号与 `[ ]` 复选框；
 * - 缩进以第一行有效内容为基准；缺少内容的列表项、超深、超长、超量都逐行报错；
 * - 任何错误都会使 ok=false，调用方不得写入。
 */
export function parseOutline(text: string): OutlinePreview {
  const errors: OutlineError[] = []
  const roots: OutlineNode[] = []
  const stack: StackEntry[] = []
  let baseline: number | null = null
  let nodeCount = 0

  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1
    const rawLine = lines[index] ?? ''
    if (!rawLine.trim()) continue
    const expanded = rawLine.replace(/\t/g, '    ')
    const indent = expanded.length - expanded.trimStart().length
    const trimmed = expanded.trim()
    const stripped = stripBullet(trimmed)
    const content = stripped.content.trim()

    if (!content) {
      errors.push({ line: lineNumber, message: '列表项缺少内容' })
      continue
    }
    if (content.length > OUTLINE_MAX_TITLE_LENGTH) {
      errors.push({
        line: lineNumber,
        message: `内容超过 ${OUTLINE_MAX_TITLE_LENGTH} 个字符`
      })
      continue
    }

    if (baseline === null) baseline = indent
    const normalizedIndent = indent - baseline
    if (normalizedIndent < 0) {
      errors.push({ line: lineNumber, message: '缩进小于首行基准缩进' })
      continue
    }

    if (nodeCount >= OUTLINE_MAX_NODES) {
      errors.push({ line: lineNumber, message: `节点数量超过 ${OUTLINE_MAX_NODES} 个上限` })
      continue
    }

    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? 0) > normalizedIndent) {
      stack.pop()
    }

    let parent: OutlineNode | null = null
    const top = stack[stack.length - 1]
    if (top && top.indent === normalizedIndent) {
      stack.pop()
      const grandParent = stack[stack.length - 1]
      parent = grandParent ? grandParent.node : null
    } else if (top) {
      parent = top.node
    } else if (normalizedIndent !== 0) {
      errors.push({ line: lineNumber, message: '缩进无法归属到已存在的父级' })
      continue
    }

    const depth = stack.length + 1
    if (depth > OUTLINE_MAX_DEPTH) {
      errors.push({ line: lineNumber, message: `层级超过 ${OUTLINE_MAX_DEPTH} 层上限` })
      continue
    }

    const node: OutlineNode = { title: content, children: [] }
    if (parent) parent.children.push(node)
    else roots.push(node)
    stack.push({ indent: normalizedIndent, node })
    nodeCount += 1
  }

  return {
    ok: errors.length === 0 && nodeCount > 0,
    nodes: roots,
    errors,
    total: countNodes(roots)
  }
}
