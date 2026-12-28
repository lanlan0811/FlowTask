import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
function fail(message) {
  failures.push(message)
}
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n')
}
function formatSetDiff(actual, expected) {
  const missing = expected.filter((item) => !actual.includes(item))
  const extra = actual.filter((item) => !expected.includes(item))
  return { missing, extra }
}

const contractDir = path.join(root, 'packages', 'mobile-contracts')
const builtPath = path.join(contractDir, 'dist', 'index.mjs')
if (!fs.existsSync(builtPath)) {
  console.error('缺少 packages/mobile-contracts/dist/index.mjs，请先运行 npm run build -w @flowtask/mobile-contracts')
  process.exit(1)
}
const contract = await import(pathToFileURL(builtPath).href)

// 1. 契约源与移动端镜像逐字节一致，且不含任何运行时导入/Node/Electron 依赖。
const sourceText = read('packages/mobile-contracts/src/index.ts')
const mirrorText = read('apps/mobile/contracts/mobile-contracts.ts')
if (sourceText !== mirrorText) {
  fail('移动端契约镜像与 packages/mobile-contracts/src/index.ts 不一致，请运行 npm run sync:mobile-contracts')
}
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex')
console.log(`契约源 SHA-256：${sha256(sourceText)}`)
if (/^\s*import\s/m.test(sourceText) || /\brequire\s*\(/.test(sourceText)) {
  fail('契约源不能包含运行时 import/require')
}
for (const forbidden of [/\bprocess\./, /\bBuffer\b/, /\bfetch\s*\(/, /from\s+['"]node:/]) {
  if (forbidden.test(sourceText)) fail(`契约源包含禁止的运行时依赖标记：${forbidden}`)
}

// 2. 共享正反样例与协议向量。
function readCases(name) {
  return JSON.parse(read(`packages/mobile-contracts/samples/v1/${name}.json`))
}
const positive = readCases('positive')
const negative = readCases('negative')
const protocol = readCases('protocol')
const validatorNames = Object.keys(contract.MOBILE_CONTRACT_VALIDATORS)
const positiveCounts = new Map()
for (const testCase of positive.cases) {
  const validator = contract.getMobileContractValidator(testCase.validator)
  if (!validator) {
    fail(`正例引用未知校验器：${testCase.validator}`)
    continue
  }
  positiveCounts.set(testCase.validator, (positiveCounts.get(testCase.validator) ?? 0) + 1)
  const result = validator(testCase.value)
  if (!result.ok) {
    fail(`正例失败：${testCase.validator} / ${testCase.name} / ${JSON.stringify(result.issues.slice(0, 3))}`)
  }
}
for (const validatorName of validatorNames) {
  if (!positiveCounts.has(validatorName)) fail(`校验器缺少正例：${validatorName}`)
}
for (const testCase of negative.cases) {
  const validator = contract.getMobileContractValidator(testCase.validator)
  if (!validator) {
    fail(`负例引用未知校验器：${testCase.validator}`)
    continue
  }
  const result = validator(testCase.value)
  if (result.ok) {
    fail(`负例被错误接受：${testCase.validator} / ${testCase.name}`)
    continue
  }
  if (testCase.expectedIssueCode) {
    const matched = result.issues.some(
      (issue) =>
        issue.code === testCase.expectedIssueCode &&
        (!testCase.expectedIssuePath || issue.path === testCase.expectedIssuePath)
    )
    if (!matched) {
      fail(
        `负例问题码/路径不符合预期：${testCase.validator} / ${testCase.name} / ${JSON.stringify(result.issues)}`
      )
    }
  }
}
if (protocol.apiVersion !== contract.MOBILE_API_VERSION || protocol.contractVersion !== 1) {
  fail('协议向量版本与契约不一致')
}
for (const key of protocol.idempotencyKeys.valid) {
  if (!contract.isValidMobileIdempotencyKey(key)) fail(`幂等键正例被拒绝：${JSON.stringify(key)}`)
}
for (const key of protocol.idempotencyKeys.invalid) {
  if (contract.isValidMobileIdempotencyKey(key)) fail(`幂等键负例被接受：${JSON.stringify(key)}`)
}
for (const revision of protocol.revisions.valid) {
  if (!contract.isValidMobileRevision(revision)) fail(`修订号正例被拒绝：${JSON.stringify(revision)}`)
}
for (const revision of protocol.revisions.invalid) {
  if (contract.isValidMobileRevision(revision)) fail(`修订号负例被接受：${JSON.stringify(revision)}`)
}
console.log(
  `共享样例：正例 ${positive.cases.length}（${validatorNames.length} 个校验器全部覆盖），负例 ${negative.cases.length}`
)

// 3. 端点、能力、错误码与事件的结构一致性 + 与 docs/mobile/api.md 的漂移检查。
const docs = read('docs/mobile/api.md')
const lines = docs.split('\n')
const routeSet = contract.MOBILE_ROUTES.map((route) => `${route.method} ${route.path}`)
const duplicateRoutes = routeSet.filter((route, index) => routeSet.indexOf(route) !== index)
if (duplicateRoutes.length > 0) fail(`端点目录存在重复项：${duplicateRoutes.join(', ')}`)
if (contract.MOBILE_ROUTES.length !== 28) fail(`冻结 REST 端点数应为 28，实际为 ${contract.MOBILE_ROUTES.length}`)
for (const route of contract.MOBILE_ROUTES) {
  if (route.auth === 'device' && !route.capability) fail(`设备端点缺少能力：${route.method} ${route.path}`)
  if (route.auth !== 'device' && route.capability) fail(`非设备端点不应要求能力：${route.method} ${route.path}`)
  if (route.idempotency === 'required' && route.method !== 'POST') {
    fail(`只有写操作可要求幂等键：${route.method} ${route.path}`)
  }
  if (!contract.getMobileContractValidator(route.queryValidator)) {
    fail(`端点缺少有效查询校验器：${route.method} ${route.path}`)
  }
  if (route.requestValidator && !contract.getMobileContractValidator(route.requestValidator)) {
    fail(`端点缺少有效请求校验器：${route.method} ${route.path}`)
  }
  if (route.responseValidator && !contract.getMobileContractValidator(route.responseValidator)) {
    fail(`端点缺少有效响应校验器：${route.method} ${route.path}`)
  }
  if (route.auth === 'device' && route.successStatus !== 204 && !route.responseValidator) {
    fail(`端点缺少响应校验器：${route.method} ${route.path}`)
  }
}
const forbiddenFragments = [
  '/projects',
  '/agents',
  '/devices',
  '/diagnostics',
  '/verify',
  '/rollback',
  '/upload',
  '/download',
  '/retry',
  '/cancel',
  '/resume',
  '/pause',
  '/rearm',
  '/policy'
]
for (const route of [...contract.MOBILE_ROUTES, contract.MOBILE_WEBSOCKET_ROUTE]) {
  const lower = route.path.toLowerCase()
  for (const fragment of forbiddenFragments) {
    if (lower.includes(fragment)) fail(`端点目录包含 1.0.0 禁止的路径：${route.method} ${route.path}`)
  }
}

function cleanCell(cell) {
  return cell.trim().replace(/^`/, '').replace(/`$/, '').trim()
}
const documentedRoutes = []
for (const line of lines) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue
  const cells = trimmed.slice(1, -1).split('|').map((cell) => cleanCell(cell.trim()))
  if (cells.length < 2) continue
  let method = ''
  let routePath = ''
  const firstCell = cleanCell(cells[0])
  const combined = /^(GET|POST|PATCH|PUT|DELETE)\s+(\/\S+)$/.exec(firstCell)
  if (combined) {
    method = combined[1]
    routePath = combined[2].replace(/^`|`$/g, '')
  } else if (/^(GET|POST|PATCH|PUT|DELETE)$/.test(firstCell)) {
    method = firstCell
    routePath = cells[1].replace(/^`|`$/g, '').trim()
    const match = /^\/[A-Za-z0-9/{}._-]+/.exec(routePath)
    routePath = match ? match[0] : routePath
  }
  if (method && routePath.startsWith('/') && !routePath.startsWith('/mobile/')) {
    documentedRoutes.push(`${method} ${routePath}`)
  }
}
const routeDiff = formatSetDiff(documentedRoutes, routeSet)
if (routeDiff.missing.length > 0 || routeDiff.extra.length > 0) {
  fail(
    `docs/mobile/api.md 端点表与契约目录不一致：文档缺少 [${routeDiff.missing.join(', ')}]，文档多出 [${routeDiff.extra.join(', ')}]`
  )
}
console.log(`文档端点：${dedupeCount(documentedRoutes)} 个，与契约一致`)
function dedupeCount(values) {
  return new Set(values).size
}

function section(startMarker, endMarker) {
  const start = docs.indexOf(startMarker)
  if (start < 0) return ''
  const end = docs.indexOf(endMarker, start + startMarker.length)
  return end < 0 ? docs.slice(start) : docs.slice(start, end)
}

const capabilitySection = section('## 6. 能力目录与权限语义', '## 7. ')
const documentedCapabilities = []
for (const line of capabilitySection.split('\n')) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|')) continue
  const cells = trimmed.slice(1, -1).split('|').map((cell) => cleanCell(cell.trim()))
  if (cells.length < 3 || !/^[a-z]+:[a-z-]+$/.test(cells[0])) continue
  documentedCapabilities.push({ id: cells[0], categoryLabel: cells[1], defaultText: cells[2] })
}
if (documentedCapabilities.length !== contract.MOBILE_CAPABILITY_CATALOG.length) {
  fail(
    `文档能力目录数量为 ${documentedCapabilities.length}，契约目录为 ${contract.MOBILE_CAPABILITY_CATALOG.length}`
  )
}
for (let index = 0; index < contract.MOBILE_CAPABILITY_CATALOG.length; index += 1) {
  const expected = contract.MOBILE_CAPABILITY_CATALOG[index]
  const actual = documentedCapabilities[index]
  if (!actual) {
    fail(`文档缺少能力：${expected.id}`)
    continue
  }
  if (actual.id !== expected.id) fail(`文档能力顺序/名称漂移：期望 ${expected.id}，实际 ${actual.id}`)
  if (actual.categoryLabel !== expected.categoryLabel) {
    fail(`文档能力分类漂移：${expected.id} 期望 ${expected.categoryLabel}，实际 ${actual.categoryLabel}`)
  }
  const documentedGrantable = !actual.defaultText.startsWith('自动授予')
  if (documentedGrantable !== expected.grantable) {
    fail(`文档能力授权默认可变性漂移：${expected.id}`)
  }
}

const errorSection = section('## 8. 错误码表', '## 9. ')
const documentedErrors = []
for (const line of errorSection.split('\n')) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|')) continue
  const cells = trimmed.slice(1, -1).split('|').map((cell) => cell.trim())
  if (cells.length < 3) continue
  const codes = [...cells[0].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((match) => match[1])
  const status = Number(cells[1])
  if (codes.length === 0 || !Number.isInteger(status)) continue
  for (const code of codes) documentedErrors.push({ code, status })
}
for (const code of contract.MOBILE_ERROR_CODES) {
  const found = documentedErrors.find((entry) => entry.code === code)
  if (!found) {
    fail(`文档缺少错误码：${code}`)
    continue
  }
  if (found.status !== contract.MOBILE_ERROR_STATUS_BY_CODE[code]) {
    fail(
      `文档错误码 HTTP 状态漂移：${code} 期望 ${contract.MOBILE_ERROR_STATUS_BY_CODE[code]}，实际 ${found.status}`
    )
  }
}
const unknownDocumentedErrors = documentedErrors
  .map((entry) => entry.code)
  .filter((code) => !contract.MOBILE_ERROR_CODES.includes(code))
if (unknownDocumentedErrors.length > 0) fail(`文档出现未冻结错误码：${unknownDocumentedErrors.join(', ')}`)

const eventSection = section('## 7. WebSocket 事件通道', '## 8. ')
const documentedEvents = {}
for (const line of eventSection.split('\n')) {
  if (!line.includes('.changed') || !line.includes('`')) continue
  const tokenPattern = /`([a-z_]+\.changed)`|（([a-z_]+:[a-z_-]+)）|；/g
  let pending = []
  let match
  while ((match = tokenPattern.exec(line)) !== null) {
    if (match[1]) pending.push(match[1])
    else if (match[2]) {
      for (const eventName of pending) documentedEvents[eventName] = match[2]
      pending = []
    } else if (match[0] === '；') pending = []
  }
}
for (const [eventName, capability] of Object.entries(contract.MOBILE_EVENT_CAPABILITIES)) {
  if (!documentedEvents[eventName]) fail(`文档缺少事件映射：${eventName}`)
  else if (documentedEvents[eventName] !== capability) {
    fail(`文档事件能力漂移：${eventName} 期望 ${capability}，实际 ${documentedEvents[eventName]}`)
  }
}
for (const eventName of Object.keys(documentedEvents)) {
  if (!Object.prototype.hasOwnProperty.call(contract.MOBILE_EVENT_CAPABILITIES, eventName)) {
    fail(`文档出现未冻结事件：${eventName}`)
  }
}
if (!docs.includes('`' + contract.MOBILE_API_PREFIX + '`')) fail('docs/mobile/api.md 缺少当前 API 基础路径')
if (!eventSection.includes(contract.MOBILE_WEBSOCKET_PATH)) {
  fail('docs/mobile/api.md 缺少 WebSocket 路由')
}

if (failures.length > 0) {
  console.error(`移动端契约漂移检查失败（${failures.length} 项）：`)
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}
console.log(
  `移动端契约漂移检查通过：能力 ${contract.MOBILE_CAPABILITY_CATALOG.length}，错误码 ${contract.MOBILE_ERROR_CODES.length}，事件 ${Object.keys(contract.MOBILE_EVENT_CAPABILITIES).length}，端点 ${contract.MOBILE_ROUTES.length}`
)
