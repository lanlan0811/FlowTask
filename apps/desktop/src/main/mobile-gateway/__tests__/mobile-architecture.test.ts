import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const GATEWAY_DIR = path.resolve('apps/desktop/src/main/mobile-gateway')
const ADAPTER_FILE = path.resolve('apps/desktop/src/main/mobile-core-adapter.ts')

function gatewaySources(): Array<{ file: string; source: string }> {
  return fs
    .readdirSync(GATEWAY_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => ({
      file: entry.name,
      source: fs
        .readFileSync(path.join(GATEWAY_DIR, entry.name), 'utf8')
        .replace(/\r\n/g, '\n')
    }))
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = []
  const pattern = /\b(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g
  for (const match of source.matchAll(pattern)) specifiers.push(match[1]!)
  return specifiers
}

describe('M2 Gateway 静态依赖边界', () => {
  it('Gateway 与适配器只依赖白名单 Core 门面，不导入数据库、Repository 或私有实现', () => {
    const sources = [
      ...gatewaySources(),
      {
        file: 'mobile-core-adapter.ts',
        source: fs.readFileSync(ADAPTER_FILE, 'utf8').replace(/\r\n/g, '\n')
      }
    ]
    const forbiddenModule =
      /^(?:better-sqlite3|drizzle-orm|node:sqlite)$|(?:core-context|corecontext|repositor|packages\/core)|(?:^|\/)(?:db|database|schema)(?:\/|$)/i
    for (const { file, source } of sources) {
      for (const specifier of importSpecifiers(source)) {
        expect(specifier, `${file} -> ${specifier}`).not.toMatch(forbiddenModule)
        if (specifier === '@flowtask/core' || specifier.startsWith('@flowtask/core/')) {
          if (file === 'mobile-core-adapter.ts') {
            expect(specifier, file).toBe('@flowtask/core')
            expect(source, file).toContain("import type { FlowTaskCore } from '@flowtask/core'")
          } else {
            expect(file, `${file} 不得导入 Core 运行时`).toBe('desktop-controller.ts')
            expect(specifier, file).toBe('@flowtask/core')
            expect(source, file).toContain("import { FlowTaskError } from '@flowtask/core'")
          }
        }
      }
      expect(source, `${file} 不得直接打开或查询 SQLite`).not.toMatch(
        /\b(?:sqlite3|better-sqlite3|sqliteTable|prepare\s*\(|SELECT\s+.+\s+FROM)\b/i
      )
    }
    expect(sources.length).toBeGreaterThan(10)
  })

  it('Gateway 路由层不直接导入 Core 类型或实现，只通过 MobileCoreClient 与设备鉴权服务', () => {
    const mobileApi = fs
      .readFileSync(path.join(GATEWAY_DIR, 'mobile-api.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    expect(mobileApi).not.toMatch(/from\s+['"]@flowtask\/core(?:\/[^'"]*)?['"]/)
    expect(mobileApi).not.toMatch(/from\s+['"](?:better-sqlite3|drizzle-orm|node:sqlite)['"]/)
    expect(mobileApi).toMatch(
      /import\s*\{\s*IMPLEMENTED_MOBILE_CAPABILITIES\s*\}\s*from\s*['"]\.\/capabilities['"]/
    )
    expect(mobileApi).toMatch(/type MobileCoreClient/)
    expect(mobileApi).toContain('services.access.authorizeRequest(request.headers.authorization, required,')
    expect(mobileApi).toContain("remoteAddress: request.ip")
    expect(mobileApi).toContain('context.device.id')
    expect(mobileApi).toContain('context.device.name')
  })

  it('WSS 事件层不访问 Core 私有实现，只通过共享设备鉴权/复核/连接登记与冻结事件契约', () => {
    const events = fs
      .readFileSync(path.join(GATEWAY_DIR, 'events.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    expect(events).not.toMatch(/from\s+['"]@flowtask\/core(?:\/[^'"]*)?['"]/)
    expect(events).not.toMatch(/from\s+['"](?:better-sqlite3|drizzle-orm|node:sqlite)['"]/)
    expect(events).not.toMatch(/\b(?:sqlite3|sqliteTable|prepare\s*\(|SELECT\s+.+\s+FROM)\b/i)
    expect(events).toContain("from 'ws'")
    expect(events).toContain('MOBILE_WEBSOCKET_PATH')
    expect(events).toContain('this.access.authorizeRequest(')
    expect(events).toContain('this.access.revalidateContext(')
    expect(events).toContain('this.access.registerConnection(')
    expect(events).toContain('canReceiveMobileEvent(')
    expect(events).toContain('validateMobileEventNotification(')
    const mobileApi = fs
      .readFileSync(path.join(GATEWAY_DIR, 'mobile-api.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    expect(mobileApi).toContain('return attachMobileEventChannel(app, {')
  })

  it('桌面主进程只把 Core 领域事件转发给移动事件通道，关闭时释放事件中枢', () => {
    const main = fs
      .readFileSync(path.resolve('apps/desktop/src/main/index.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    const controller = fs
      .readFileSync(path.join(GATEWAY_DIR, 'desktop-controller.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    expect(main).toContain('mobileController?.publishDomainEvent(event)')
    expect(controller).toContain('this.eventHub = registerMobileApiRoutes(app, {')
    expect(controller).toContain('this.eventHub?.publishDomainEvent(event)')
    expect(controller).toContain('this.eventHub = null')
  })

  it('MobileCoreClient 与主进程适配器只暴露 23 个白名单移动方法', () => {
    const coreClient = fs
      .readFileSync(path.join(GATEWAY_DIR, 'core-client.ts'), 'utf8')
      .replace(/\r\n/g, '\n')
    const adapter = fs.readFileSync(ADAPTER_FILE, 'utf8').replace(/\r\n/g, '\n')
    const start = coreClient.indexOf('export interface MobileCoreClient {')
    expect(start).toBeGreaterThanOrEqual(0)
    const end = coreClient.indexOf('\n}', start)
    expect(end).toBeGreaterThan(start)
    const declarations = coreClient.slice(start, end)
    const methods = [...declarations.matchAll(/^ {2}([A-Za-z]+)\(/gm)].map((match) => match[1]!)
    expect(methods).toHaveLength(23)
    expect(new Set(methods).size).toBe(23)
    const adapterCalls = [...adapter.matchAll(/\bmobile\.([A-Za-z]+)\(/g)].map(
      (match) => match[1]!
    )
    expect(new Set(adapterCalls)).toEqual(new Set(methods))
    expect(adapter).not.toMatch(/reflection|Reflect\.|\[[^\]]+\]\s*\(/)
  })

  it('桌面渲染层 IPC/预加载不暴露 Core mobile 业务门面或绕过设备鉴权', () => {
    const sources = [
      'apps/desktop/src/main/ipc.ts',
      'apps/desktop/src/preload/index.ts',
      'apps/desktop/src/preload/ipc-limiter.ts'
    ].map((relative) => ({
      file: relative,
      source: fs.readFileSync(path.resolve(relative), 'utf8').replace(/\r\n/g, '\n')
    }))
    const forbidden =
      /(?:core\s*\.\s*mobile|mobile\.(?:createTask|updateTask|reportTaskProgress|createIssue|createEvidence|getDashboard|getAttention|getActivities|listTasks|getTaskTree|getTaskDetail|listIssues|getIssueDetail|listEvidence|listGitCommits|listCognitiveSessions|getCognitiveSessionDetail|listCognitiveCycles|getTaskDeliveryGate|listDeliveryGateRuns|getDeliveryGateRunDetail|listAudit|getAuditDetail|recordAudit)\b)/
    for (const { file, source } of sources) {
      expect(source, file).not.toMatch(forbidden)
      expect(source, file).not.toMatch(/['"]mobile\.(?:createTask|recordAudit)['"]/)
    }
  })
})
