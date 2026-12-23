import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import postcss from 'postcss'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(root, 'packages', 'dsh-brainstorm-plugin')
const distDir = path.join(pluginDir, 'dist')
const rendererAssets = path.join(root, 'apps', 'desktop', 'out', 'renderer', 'assets')

function desktopCss() {
  if (!fs.existsSync(rendererAssets)) {
    throw new Error('请先构建桌面渲染层（npm run build -w apps/desktop），以生成可作用域化的样式')
  }
  const files = fs
    .readdirSync(rendererAssets)
    .filter((name) => name.endsWith('.css'))
    .sort()
  if (files.length === 0) throw new Error('未找到桌面渲染层 CSS')
  return files.map((name) => fs.readFileSync(path.join(rendererAssets, name), 'utf8')).join('\n')
}

function scopeSelector(selector) {
  const value = selector.trim()
  if (!value) return value
  if (value.includes('.flowtask-dsh-scope')) return value
  if (value === ':root' || value === ':host' || value === 'html' || value === 'body') return '.flowtask-dsh-scope'
  if (value.startsWith(':root')) return value.replaceAll(':root', '.flowtask-dsh-scope')
  if (value === 'html.dark') return '.flowtask-dsh-scope .dark'
  if (value.startsWith('html.')) return `.flowtask-dsh-scope${value.slice(4)}`
  if (value.startsWith('html ')) return `.flowtask-dsh-scope ${value.slice(5)}`
  if (value.startsWith('body.')) return `.flowtask-dsh-scope${value.slice(4)}`
  if (value.startsWith('body ')) return `.flowtask-dsh-scope ${value.slice(5)}`
  return `.flowtask-dsh-scope ${value}`
}

function scopeCss(css) {
  const tree = postcss.parse(css)
  tree.walkRules((rule) => {
    const parent = rule.parent
    if (parent && parent.type === 'atrule' && /keyframes$/.test(parent.name)) return
    rule.selectors = rule.selectors.map(scopeSelector)
  })
  return tree.toString()
}

const sonnerCssPath = path.join(root, 'node_modules', 'sonner', 'dist', 'styles.css')
const sonnerCss = fs.existsSync(sonnerCssPath) ? fs.readFileSync(sonnerCssPath, 'utf8') : ''
const scopedCss = scopeCss(`${desktopCss()}\n${sonnerCss}`)

fs.rmSync(distDir, { recursive: true, force: true })
fs.mkdirSync(distDir, { recursive: true })

await build({
  entryPoints: [path.join(pluginDir, 'src', 'host.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(distDir, 'index.js'),
  legalComments: 'none'
})

const virtualStyles = {
  name: 'flowtask-workbench-scoped-css',
  setup(api) {
    api.onResolve({ filter: /^virtual:flowtask-workbench-css$/ }, () => ({
      path: 'scoped-css',
      namespace: 'flowtask-style'
    }))
    api.onLoad({ filter: /.*/, namespace: 'flowtask-style' }, () => ({
      contents: `export default ${JSON.stringify(scopedCss)}`,
      loader: 'js'
    }))
  }
}

const rendererSource = path.join(root, 'apps', 'desktop', 'src', 'renderer', 'src')
function resolveSource(base) {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.css`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return base
}
const flowtaskAliases = {
  name: 'flowtask-renderer-aliases',
  setup(api) {
    api.onResolve({ filter: /^@\/(.+)$/ }, (args) => ({
      path: resolveSource(path.join(rendererSource, args.path.slice(2)))
    }))
    api.onResolve({ filter: /^@flowtask\/brainstorm-workbench$/ }, () => ({
      path: path.join(root, 'packages', 'brainstorm-workbench', 'src', 'index.ts')
    }))
  }
}

const tempClient = path.join(distDir, 'client.bundle.cjs')
await build({
  entryPoints: [path.join(pluginDir, 'src', 'client.tsx')],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: ['es2022'],
  jsx: 'automatic',
  outfile: tempClient,
  external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'],
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [flowtaskAliases, virtualStyles],
  legalComments: 'none'
})

const factory = fs.readFileSync(tempClient, 'utf8')
fs.rmSync(tempClient, { force: true })
const wrapped = [
  'window.__ModuleLoader__.load({',
  "  id: 'flowtask-brainstorm-dsh',",
  '  factory(require) {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  factory,
  '    return module.exports;',
  '  }',
  '});',
  ''
].join('\n')
fs.writeFileSync(path.join(distDir, 'client.js'), wrapped, 'utf8')
fs.writeFileSync(path.join(distDir, 'build-info.json'), JSON.stringify({
  entry: 'flowtask-brainstorm-dsh',
  protocolVersion: 1,
  scopedCssBytes: Buffer.byteLength(scopedCss, 'utf8'),
  builtAt: new Date().toISOString()
}, null, 2))
console.log(`DSH brainstorm plugin built: ${path.relative(root, distDir)}`)
