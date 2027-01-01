import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import postcss from 'postcss'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(root, 'packages', 'dsh-visualizer-plugin')
const distDir = path.join(pluginDir, 'dist')
const flowCssPath = path.join(root, 'node_modules', '@xyflow', 'react', 'dist', 'style.css')

function scopeSelector(selector) {
  const value = selector.trim()
  if (!value) return value
  if (value.includes('.ftv-root')) return value
  if (value === ':root' || value === ':host' || value === 'html' || value === 'body') return '.ftv-root'
  if (value.startsWith(':root')) return value.replaceAll(':root', '.ftv-root')
  if (value.startsWith('html.')) return `.ftv-root${value.slice(4)}`
  if (value.startsWith('html ')) return `.ftv-root ${value.slice(5)}`
  if (value.startsWith('body.')) return `.ftv-root${value.slice(4)}`
  if (value.startsWith('body ')) return `.ftv-root ${value.slice(5)}`
  return `.ftv-root ${value}`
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

const scopedFlowCss = fs.existsSync(flowCssPath)
  ? scopeCss(fs.readFileSync(flowCssPath, 'utf8'))
  : ''

const cssPlugin = {
  name: 'flowtask-visualizer-flow-css',
  setup(api) {
    api.onResolve({ filter: /^@xyflow\/react\/dist\/style\.css$/ }, () => ({
      path: 'flow-css',
      namespace: 'flowtask-visualizer-css'
    }))
    api.onLoad({ filter: /.*/, namespace: 'flowtask-visualizer-css' }, () => ({
      contents: `export default ${JSON.stringify(scopedFlowCss)}`,
      loader: 'js'
    }))
  }
}

fs.rmSync(distDir, { recursive: true, force: true })
fs.mkdirSync(distDir, { recursive: true })

await build({
  entryPoints: [path.join(pluginDir, 'src', 'host.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: path.join(distDir, 'index.js'),
  external: ['node:sqlite'],
  legalComments: 'none'
})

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
  plugins: [cssPlugin],
  legalComments: 'none'
})

const factory = fs.readFileSync(tempClient, 'utf8')
fs.rmSync(tempClient, { force: true })
const wrapped = [
  'window.__ModuleLoader__.load({',
  "  id: 'flowtask-visualizer-dsh',",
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
  entry: 'flowtask-visualizer-dsh',
  protocolVersion: 1,
  scopedFlowCssBytes: Buffer.byteLength(scopedFlowCss, 'utf8'),
  builtAt: new Date().toISOString()
}, null, 2))
console.log(`DSH visualizer plugin built: ${path.relative(root, distDir)}`)
