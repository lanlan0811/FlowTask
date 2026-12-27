// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { SkillDocView, SkillZipDownloadResult } from '@flowtask/contracts'
import { SkillsPage } from './SkillsPage'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const SHA256 = 'a'.repeat(64)
const CONTENT = [
  '---',
  'name: flowtask',
  'description: 当需要与 FlowTask 交互时使用。',
  '---',
  '',
  '<!-- managed-by: flowtask-skill -->',
  '',
  '# FlowTask MCP 使用指南',
  '',
  'FlowTask 通过 MCP 提供工具。',
  '',
  '## 何时使用',
  '',
  '当用户要求查看或更新 FlowTask 任务时使用。',
  '',
  '## 调用节奏（必须）',
  '',
  '### 串行调用',
  '',
  '严格要求：一轮只发一个调用。',
  '',
  '```md',
  '## 代码围栏里的伪标题',
  '```',
  '',
  '## 工具速查',
  '',
  '- `get_next_task`：读取下一个任务。',
  ''
].join('\n')

const ARCHIVE = {
  fileName: 'flowtask-skill.zip' as const,
  entryName: 'flowtask/SKILL.md' as const,
  sizeBytes: 4096,
  sha256: SHA256
}

const DOC: SkillDocView = {
  name: 'flowtask',
  description: '当需要与 FlowTask 交互时使用。',
  content: CONTENT,
  archive: ARCHIVE
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

interface MountOptions {
  get?: ReturnType<typeof vi.fn>
  downloadZip?: ReturnType<typeof vi.fn>
  writeText?: ReturnType<typeof vi.fn>
}

function mount(options: MountOptions = {}) {
  const get = options.get ?? vi.fn().mockResolvedValue(DOC)
  const downloadZip =
    options.downloadZip ??
    vi.fn().mockResolvedValue({ cancelled: false, archive: ARCHIVE } satisfies SkillZipDownloadResult)
  const writeText = options.writeText ?? vi.fn().mockResolvedValue(undefined)
  window.flowtask = {
    skillDocs: { get, downloadZip },
    clipboard: { writeText }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/skills']}>
        <SkillsPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { get, downloadZip, writeText, queryClient }
}

describe('SkillsPage 文档、目录与归档', () => {
  it('展示内置 Skill 文档、归档文件名/大小/SHA-256，且不在正文里显示 frontmatter', async () => {
    mount()
    expect(await screen.findByRole('heading', { name: 'FlowTask 技能' })).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'FlowTask MCP 使用指南' })).toBeTruthy()
    expect(screen.getByText('FlowTask 通过 MCP 提供工具。')).toBeTruthy()
    expect(screen.queryByText(/name: flowtask/)).toBeNull()
    expect(screen.queryByText(/^---$/)).toBeNull()

    const archive = screen.getByRole('region', { name: '可安装归档' })
    expect(within(archive).getByTestId('skill-zip-name').textContent).toBe('flowtask-skill.zip')
    expect(within(archive).getByTestId('skill-zip-size').textContent).toBe('4.0 KB')
    expect(within(archive).getByText(/4,096 字节/)).toBeTruthy()
    expect(within(archive).getByTestId('skill-sha256').textContent).toBe(SHA256)
    expect(within(archive).getAllByText('flowtask/SKILL.md').length).toBeGreaterThan(0)
    expect(within(archive).getByText(/标准 CRC32/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /到 MCP 配置页一键安装/ }).getAttribute('href')).toBe(
      '/mcp'
    )
  })

  it('目录只包含真实章节并可跳转聚焦到对应标题，代码围栏中的伪标题不会进入目录', async () => {
    const user = userEvent.setup()
    mount()
    const toc = await screen.findByRole('navigation', { name: '文档目录' })
    expect(within(toc).getByText('4 个章节')).toBeTruthy()
    const buttons = within(toc).getAllByRole('button')
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      '何时使用',
      '调用节奏（必须）',
      '串行调用',
      '工具速查'
    ])
    expect(within(toc).queryByText('代码围栏里的伪标题')).toBeNull()

    const target = screen.getByRole('heading', { level: 2, name: '调用节奏（必须）' })
    expect(target.id).toBe('doc-调用节奏必须')
    await user.click(within(toc).getByRole('button', { name: '调用节奏（必须）' }))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'smooth',
      block: 'start'
    })
    expect(document.activeElement).toBe(target)
  })

  it('复制原文传递完整 Markdown 字符串（含 frontmatter 与归属标记），失败时给出重试提示', async () => {
    const user = userEvent.setup()
    const { writeText } = mount()
    await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })
    await user.click(screen.getByTestId('skill-copy'))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText).toHaveBeenCalledWith({ text: CONTENT })
    expect(toast.success).toHaveBeenCalledWith('Skill 原文已复制')

    cleanup()
    vi.clearAllMocks()
    mount({ writeText: vi.fn().mockRejectedValue(new Error('clipboard denied')) })
    await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })
    await user.click(screen.getByTestId('skill-copy'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('复制失败，请重试'))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('保存 ZIP 调用主进程下载入口：成功显示归档文件名，取消不报错也不误报成功', async () => {
    const user = userEvent.setup()
    const { downloadZip } = mount()
    await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })
    await user.click(screen.getByTestId('skill-download'))
    await waitFor(() => expect(downloadZip).toHaveBeenCalledWith({}))
    expect(toast.success).toHaveBeenCalledWith('已保存 flowtask-skill.zip')

    cleanup()
    vi.clearAllMocks()
    const cancelled = mount({
      downloadZip: vi.fn().mockResolvedValue({ cancelled: true, archive: null })
    })
    await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })
    await user.click(screen.getByTestId('skill-download-side'))
    await waitFor(() => expect(cancelled.downloadZip).toHaveBeenCalledWith({}))
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('保存失败显示真实错误，并允许重新保存', async () => {
    const user = userEvent.setup()
    const downloadZip = vi
      .fn()
      .mockRejectedValueOnce(new Error('无法写入 ZIP 归档，请检查保存位置与文件权限'))
      .mockResolvedValueOnce({ cancelled: false, archive: ARCHIVE })
    mount({ downloadZip })
    await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })
    await user.click(screen.getByTestId('skill-download'))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('无法写入 ZIP 归档，请检查保存位置与文件权限')
    )
    expect((screen.getByTestId('skill-download') as HTMLButtonElement).disabled).toBe(false)
    await user.click(screen.getByTestId('skill-download'))
    await waitFor(() => expect(downloadZip).toHaveBeenCalledTimes(2))
    expect(toast.success).toHaveBeenCalledWith('已保存 flowtask-skill.zip')
  })

  it('读取失败时禁用复制和保存，显示真实错误并可重试', async () => {
    const user = userEvent.setup()
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error('内置 FlowTask Skill 模板缺失，请重新安装 FlowTask'))
      .mockResolvedValueOnce(DOC)
    mount({ get })
    await screen.findByText('内置 FlowTask Skill 模板缺失，请重新安装 FlowTask')
    expect((screen.getByTestId('skill-copy') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('skill-download') as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('heading', { name: 'flowtask/SKILL.md' })).toBeTruthy()
    expect((screen.getByTestId('skill-copy') as HTMLButtonElement).disabled).toBe(false)
  })
})
