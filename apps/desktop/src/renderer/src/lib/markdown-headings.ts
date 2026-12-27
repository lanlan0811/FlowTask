export interface MarkdownHeading {
  id: string
  text: string
  level: number
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/
const FENCE = /^\s{0,3}(`{3,}|~{3,})/

export function stripMarkdownFrontmatter(content: string): string {
  return content.replace(FRONTMATTER, '')
}

export function plainHeadingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\`*{}[\]()#+\-.!_>])/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
}

export function slugifyMarkdownHeading(text: string): string {
  const slug = text
    .trim()
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'section'
}

/**
 * 目录与 Markdown 渲染共用同一套 slug 规则；跳过 frontmatter 与围栏代码中的伪标题。
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = []
  const seen = new Map<string, number>()
  let fence: { char: string; length: number } | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = FENCE.exec(line)
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1]!.startsWith(fence.char) &&
        fenceMatch[1]!.length >= fence.length
      ) {
        fence = null
      }
      continue
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length }
      continue
    }
    const match = HEADING.exec(line)
    if (!match) continue
    const text = plainHeadingText(match[2]!)
    if (!text) continue
    const base = slugifyMarkdownHeading(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    headings.push({
      id: `doc-${base}${count > 0 ? `-${count + 1}` : ''}`,
      text,
      level: match[1]!.length
    })
  }
  return headings
}
