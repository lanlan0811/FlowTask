import { safeExcerpt } from './security'

function stripTags(html: string, tags: string[]): string {
  let output = html
  for (const tag of tags) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi')
    const single = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi')
    output = output.replace(paired, '').replace(single, '')
  }
  return output
}

function stripDangerousAttributes(html: string): string {
  let output = html
  output = output.replace(/\son[a-z][a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  output = output.replace(/\s(?:href|src|action|formaction|poster|data|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  output = output.replace(/\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  output = output.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)/gi, (match, _quoted, doubleValue: string | undefined, singleValue: string | undefined) => {
    const value = (doubleValue ?? singleValue ?? match).toLowerCase()
    if (value.includes('url(') || value.includes('expression(') || value.includes('@import')) return ''
    return match
  })
  return output
}

export function sanitizeHtml(input: string, maxBytes = 1024 * 1024): { html: string; truncated: boolean } {
  const limited = safeExcerpt(input, maxBytes)
  const truncated = limited.endsWith('[TRUNCATED]')
  let html = limited
  html = html.replace(/<!--[\s\S]*?-->/g, '')
  html = stripTags(html, [
    'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
    'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'base',
    'meta', 'svg', 'math', 'audio', 'video', 'source', 'track', 'canvas'
  ])
  html = stripDangerousAttributes(html)
  html = html.replace(/javascript\s*:/gi, '')
  return { html, truncated }
}

export function wrapSandboxHtml(body: string): string {
  const csp = [
    "default-src 'none'",
    "img-src data:",
    "style-src 'unsafe-inline'",
    "font-src 'none'",
    "media-src 'none'",
    "script-src 'none'",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'"
  ].join('; ')
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="referrer" content="no-referrer">',
    '<style>html,body{margin:0;padding:16px;background:#fff;color:#17202a;font:14px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre,code{font-family:ui-monospace,monospace}</style>',
    '</head><body>',
    body,
    '</body></html>'
  ].join('')
}

export function sanitizeSvg(input: string, maxBytes = 1024 * 1024): { svg: string; truncated: boolean } {
  const limited = safeExcerpt(input, maxBytes)
  const truncated = limited.endsWith('[TRUNCATED]')
  let svg = limited
  svg = svg.replace(/<\?xml[\s\S]*?\?>/gi, '')
  svg = svg.replace(/<!doctype[\s\S]*?>/gi, '')
  svg = svg.replace(/<!--[\s\S]*?-->/g, '')
  svg = stripTags(svg, ['script', 'foreignObject', 'iframe', 'image', 'use', 'a', 'animate', 'animateTransform', 'set', 'style'])
  svg = stripDangerousAttributes(svg)
  svg = svg.replace(/javascript\s*:/gi, '')
  const match = /<svg\b[\s\S]*<\/svg\s*>/i.exec(svg)
  return { svg: match?.[0] ?? '', truncated }
}
