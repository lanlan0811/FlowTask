import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

export interface AppContext {
  app: ElectronApplication
  page: Page
  dataDir: string
  userDataDir: string
  token: string
  port: number
  apiBase: string
  consoleErrors: string[]
  close: () => Promise<void>
}

export interface LaunchAppOptions {
  env?: Record<string, string>
  /** Extra switches passed to Electron (for explicit lifecycle scenarios). */
  extraArgs?: string[]
  /** Reuse an existing isolated data directory (for restart/persistence tests). */
  dataDir?: string
  userDataDir?: string
  /** Keep the temp dirs after close, so the caller can relaunch against them. */
  keepData?: boolean
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForFile(filePath: string, timeoutMs: number): Promise<void> {
  const started = Date.now()
  while (!fs.existsSync(filePath)) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待文件超时：${filePath}`)
    }
    await sleep(100)
  }
}

export async function launchApp(options: LaunchAppOptions = {}): Promise<AppContext> {
  const root = process.cwd()
  const dataDir =
    options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-data-'))
  const userDataDir =
    options.userDataDir ??
    fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-userdata-'))
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(userDataDir, { recursive: true })
  const app = await electron.launch({
    args: [
      '--disable-gpu',
      ...(options.extraArgs ?? []),
      `--user-data-dir=${userDataDir}`,
      path.join(root, 'apps', 'desktop')
    ],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      ...(options.env ?? {})
    }
  })
  const consoleErrors: string[] = []
  const page = await app.firstWindow({ timeout: 60_000 })
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message)
  })
  await waitForFile(path.join(dataDir, 'server.json'), 60_000)
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) as {
    apiToken: string
  }
  const runtime = JSON.parse(fs.readFileSync(path.join(dataDir, 'server.json'), 'utf8')) as {
    port: number
  }
  return {
    app,
    page,
    dataDir,
    userDataDir,
    token: config.apiToken,
    port: runtime.port,
    apiBase: `http://127.0.0.1:${runtime.port}`,
    consoleErrors,
    close: async () => {
      await app.close().catch(() => undefined)
      await sleep(200)
      if (options.keepData) return
      for (const dir of [dataDir, userDataDir]) {
        try {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        } catch {
          // 清理失败不影响测试结论
        }
      }
    }
  }
}

export async function rest<T = unknown>(
  context: AppContext,
  urlPath: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${context.apiBase}${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${context.token}`,
      'content-type': 'application/json',
      'x-flowtask-client': 'e2e-rest',
      ...(init.headers ?? {})
    }
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`REST ${init.method ?? 'GET'} ${urlPath} 失败：HTTP ${response.status} ${text}`)
  }
  return (text ? JSON.parse(text) : null) as T
}

export async function connectMcp(context: AppContext, name = 'e2e-mcp'): Promise<Client> {
  const client = new Client({ name, version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(`${context.apiBase}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${context.token}`,
        'x-flowtask-client': name
      }
    }
  })
  await client.connect(transport)
  return client
}

export function parseTextResult<T>(result: unknown): T {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content
  const text = content?.find((item) => item.type === 'text')?.text ?? 'null'
  return JSON.parse(text) as T
}

export async function ensureBrainstormAsideOpen(page: Page): Promise<void> {
  const toggle = page.getByTestId('brainstorm-aside-toggle')
  await toggle.waitFor()
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  await page.locator('#brainstorm-aside').waitFor({ state: 'visible' })
}
