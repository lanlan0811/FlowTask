export interface DiffChange {
  type: 'equal' | 'add' | 'remove'
  line: string
  oldLine?: number
  newLine?: number
}

export interface DiffResult {
  changes: DiffChange[]
  added: number
  removed: number
  truncated: boolean
}

function splitLines(value: string, maxLines: number): { lines: string[]; truncated: boolean } {
  const normalized = value.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > maxLines) return { lines: lines.slice(0, maxLines), truncated: true }
  return { lines, truncated: false }
}

export function diffText(
  oldText: string,
  newText: string,
  options: { maxInputLines?: number; maxChanges?: number } = {}
): DiffResult {
  const maxInputLines = options.maxInputLines ?? 4000
  const maxChanges = options.maxChanges ?? 2000
  const left = splitLines(oldText, maxInputLines)
  const right = splitLines(newText, maxInputLines)
  let truncated = left.truncated || right.truncated
  const a = left.lines
  const b = right.lines

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix += 1

  const middleA = a.slice(prefix, a.length - suffix)
  const middleB = b.slice(prefix, b.length - suffix)
  const changes: DiffChange[] = []
  let added = 0
  let removed = 0

  const push = (change: DiffChange): void => {
    if (changes.length >= maxChanges) {
      truncated = true
      return
    }
    changes.push(change)
  }

  for (let index = 0; index < prefix; index += 1) {
    push({ type: 'equal', line: a[index]!, oldLine: index + 1, newLine: index + 1 })
  }

  if (middleA.length * middleB.length <= 250_000 && middleA.length > 0 && middleB.length > 0) {
    const rows = middleA.length
    const cols = middleB.length
    const width = cols + 1
    const table = new Uint32Array((rows + 1) * width)
    for (let i = rows - 1; i >= 0; i -= 1) {
      for (let j = cols - 1; j >= 0; j -= 1) {
        table[i * width + j] = middleA[i] === middleB[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < rows && j < cols) {
      if (middleA[i] === middleB[j]) {
        push({
          type: 'equal',
          line: middleA[i]!,
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1
        })
        i += 1
        j += 1
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
        push({ type: 'remove', line: middleA[i]!, oldLine: prefix + i + 1 })
        removed += 1
        i += 1
      } else {
        push({ type: 'add', line: middleB[j]!, newLine: prefix + j + 1 })
        added += 1
        j += 1
      }
    }
    while (i < rows) {
      push({ type: 'remove', line: middleA[i]!, oldLine: prefix + i + 1 })
      removed += 1
      i += 1
    }
    while (j < cols) {
      push({ type: 'add', line: middleB[j]!, newLine: prefix + j + 1 })
      added += 1
      j += 1
    }
  } else {
    for (let i = 0; i < middleA.length; i += 1) {
      push({ type: 'remove', line: middleA[i]!, oldLine: prefix + i + 1 })
      removed += 1
    }
    for (let j = 0; j < middleB.length; j += 1) {
      push({ type: 'add', line: middleB[j]!, newLine: prefix + j + 1 })
      added += 1
    }
  }

  for (let index = 0; index < suffix; index += 1) {
    const oldIndex = a.length - suffix + index
    const newIndex = b.length - suffix + index
    push({
      type: 'equal',
      line: a[oldIndex]!,
      oldLine: oldIndex + 1,
      newLine: newIndex + 1
    })
  }

  return { changes, added, removed, truncated }
}
