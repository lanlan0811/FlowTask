import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import type { Root, RootContent } from 'hast'
import { slugifyMarkdownHeading } from '@/lib/markdown-headings'
import { cn } from '@/lib/utils'

function textOf(node: RootContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function rehypeHeadingIds() {
  return (tree: Root): void => {
    const seen = new Map<string, number>()
    const visit = (node: RootContent): void => {
      if (node.type !== 'element') return
      if (/^h[1-6]$/.test(node.tagName)) {
        const base = slugifyMarkdownHeading(textOf(node))
        const count = seen.get(base) ?? 0
        seen.set(base, count + 1)
        node.properties = {
          ...node.properties,
          id: `doc-${base}${count > 0 ? `-${count + 1}` : ''}`
        }
      }
      for (const child of node.children) visit(child)
    }
    for (const child of tree.children) visit(child)
  }
}

export function Markdown({
  children,
  className,
  headingIds = false
}: {
  children: string
  className?: string
  headingIds?: boolean
}) {
  return (
    <div className={cn('markdown-body', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={headingIds ? [rehypeSanitize, rehypeHeadingIds] : [rehypeSanitize]}
        components={{
          a: ({ href, children: linkChildren }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {linkChildren}
            </a>
          )
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
