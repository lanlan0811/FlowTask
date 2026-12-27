// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { McpConfigPage } from './McpConfigPage'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const STDIO_JSON = JSON.stringify({
  mcpServers: {
    flowtask: {
      command: 'C:\\Users\\private-user\\FlowTask.exe',
      args: ['C:\\Users\\private-user\\mcp-stdio\\index.cjs'],
      env: { FLOWTASK_DATA_DIR: 'C:\\Users\\private-user\\data' }
    }
  }
})

const HTTP_JSON = JSON.stringify({
  mcpServers: {
    flowtask: {
      url: 'http://127.0.0.1:3456/mcp',
      headers: { Authorization: 'Bearer token-that-must-never-enter-prompt' }
    }
  }
})

function agents() {
  return {
    agents: [
      {
        id: 'trae-cn' as const,
        name: 'Trae CN',
        description: 'Trae CN 全局 MCP',
        configPath: 'C:\\Users\\private-user\\mcp.json',
        available: true,
        status: 'configured' as const
      },
      {
        id: 'dsh' as const,
        name: 'DSH',
        description: 'DSH 全局 MCP',
        configPath: 'C:\\Users\\private-user\\.dsh\\cordis.patch.yml',
        available: true,
        status: 'not_configured' as const
      }
    ]
  }
}

function skills() {
  return {
    agents: [
      {
        id: 'trae-cn' as const,
        name: 'Trae CN',
        description: '全局 Skill',
        skillPath: 'C:\\Users\\private-user\\.trae-cn\\skills\\flowtask\\SKILL.md',
        available: true,
        status: 'installed' as const
      }
    ]
  }
}

function mount(options: { rejectConfig?: boolean; rejectCopy?: boolean } = {}) {
  const writeText = options.rejectCopy
    ? vi.fn().mockRejectedValue(new Error('clipboard denied'))
    : vi.fn().mockResolvedValue(undefined)
  const mcpConfig = options.rejectConfig
    ? vi.fn().mockRejectedValue(new Error('配置服务不可用'))
    : vi.fn(async ({ transport }: { transport: 'stdio' | 'http' }) => ({
        transport,
        json: transport === 'stdio' ? STDIO_JSON : HTTP_JSON
      }))
  const get = vi.fn().mockResolvedValue({
    version: '2.6.6',
    configuredPort: 3456,
    actualPort: 3456,
    serverRunning: true
  })
  window.flowtask = {
    clipboard: { writeText },
    settings: {
      get,
      mcpConfig,
      mcpAgents: vi.fn().mockResolvedValue(agents()),
      agentSkills: vi.fn().mockResolvedValue(skills()),
      configureMcpAgent: vi.fn(),
      installAgentSkill: vi.fn()
    }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/mcp']}>
        <McpConfigPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { writeText, mcpConfig }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('McpConfigPage 接入信息与外部 AI 提示词', () => {
  it('不展示固定工具目录或固定 7 工具数量，保留服务状态与 Agent 接入', async () => {
    mount()
    expect(await screen.findByRole('heading', { name: 'MCP 配置' })).toBeTruthy()
    expect(screen.getByText('运行中')).toBeTruthy()
    await screen.findByText('Trae CN')
    expect(screen.queryByText(/7 个固定工具/)).toBeNull()
    expect(screen.queryByText(/固定 7 个粗粒度工具/)).toBeNull()
    expect(screen.queryByRole('heading', { name: /固定工具/ })).toBeNull()
    expect(screen.queryByText('get_next_task')).toBeNull()
    expect(screen.getByRole('link', { name: /查看 Skill 文档/ })).toBeTruthy()
  })

  it('复制外部 AI 配置提示词：随传输变化、包含安全与串行约束、不含配置中的秘密或路径', async () => {
    const user = userEvent.setup()
    const { writeText } = mount()
    await screen.findByRole('heading', { name: '给其他外部 AI 的配置提示词' })

    await user.click(screen.getByTestId('mcp-prompt-copy'))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const stdioPrompt = (writeText.mock.calls[0]?.[0] as { text: string }).text
    expect(stdioPrompt).toContain('stdio')
    expect(stdioPrompt).toContain('保留其他')
    expect(stdioPrompt).toContain('用户粘贴')
    expect(stdioPrompt).toContain('不要把 HTTP 令牌写入仓库、日志或回复')
    expect(stdioPrompt).toContain('只调用一次 get_next_task')
    expect(stdioPrompt).toContain('严格串行')
    expect(stdioPrompt).toContain('不要并行或批量')
    expect(stdioPrompt).toContain('CONCURRENT_CALL_REJECTED')
    expect(stdioPrompt).toContain('技能页')
    expect(stdioPrompt).not.toContain('private-user')
    expect(stdioPrompt).not.toContain('mcp-stdio')
    expect(stdioPrompt).not.toContain('token-that-must-never-enter-prompt')

    await user.click(screen.getByRole('tab', { name: 'Streamable HTTP 配置' }))
    await waitFor(() => expect(screen.getByTestId('mcp-prompt-copy').textContent).toContain('复制提示词'))
    await user.click(screen.getByTestId('mcp-prompt-copy'))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    const httpPrompt = (writeText.mock.calls[1]?.[0] as { text: string }).text
    expect(httpPrompt).toContain('Streamable HTTP')
    expect(httpPrompt).not.toContain('token-that-must-never-enter-prompt')
    expect(HTTP_JSON).toContain('token-that-must-never-enter-prompt')
    expect(toast.success).toHaveBeenCalledWith('配置提示词已复制')
  })

  it('配置生成失败时禁用配置复制并保留提示词入口，剪贴板失败给出重试提示', async () => {
    const user = userEvent.setup()
    mount({ rejectConfig: true, rejectCopy: true })
    await screen.findByRole('heading', { name: '给其他外部 AI 的配置提示词' })
    expect(await screen.findByText(/配置生成失败：配置服务不可用/)).toBeTruthy()
    const configCopy = screen.getByRole('button', { name: '复制配置' }) as HTMLButtonElement
    expect(configCopy.disabled).toBe(true)
    await user.click(screen.getByTestId('mcp-prompt-copy'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('复制失败，请重试'))
    expect(toast.success).not.toHaveBeenCalledWith('配置提示词已复制')
  })
})
