// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { TaskTemplate, TemplateTaskDefinition } from '@flowtask/contracts'
import { TemplatesPage } from './TemplatesPage'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

function definition(
  title: string,
  stages: string[],
  options: { priority?: TemplateTaskDefinition['priority']; manual?: boolean } = {}
): TemplateTaskDefinition {
  return {
    title,
    description: `${title}的说明`,
    priority: options.priority ?? 'medium',
    blockDeep: false,
    acceptanceCriteria: [
      { content: `${title}验收`, requireManualReview: options.manual ?? false }
    ],
    children: stages.map((stage) => ({
      title: stage,
      description: `${stage}阶段说明`,
      priority: 'high',
      blockDeep: false,
      acceptanceCriteria: [
        { content: `${stage}验收`, requireManualReview: false }
      ],
      children: []
    }))
  }
}

function template(
  id: string,
  name: string,
  builtIn: boolean,
  taskDefinition: TemplateTaskDefinition,
  description = `${name}的说明`
): TaskTemplate {
  return {
    id,
    name,
    description,
    definition: taskDefinition,
    nodeCount: 1 + taskDefinition.children.length,
    builtIn,
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z'
  }
}

const BUILT_INS: TaskTemplate[] = [
  template(
    '7c1d2e3f-4a5b-4c6d-8e7f-100000000001',
    '调研与方案评审',
    true,
    definition('调研与方案评审', ['界定问题与约束', '收集证据与备选方案', '形成建议并评审'], {
      manual: true
    })
  ),
  template(
    '7c1d2e3f-4a5b-4c6d-8e7f-100000000002',
    '功能开发闭环',
    true,
    definition('功能开发闭环', ['确认需求与验收', '实现与自测', '集成回归与文档', '交付确认'], {
      priority: 'high'
    })
  ),
  template(
    '7c1d2e3f-4a5b-4c6d-8e7f-100000000003',
    '缺陷修复闭环',
    true,
    definition('缺陷修复闭环', ['复现与影响范围', '根因定位', '修复与防复发测试', '回归验证与关闭'], {
      priority: 'high'
    })
  ),
  template(
    '7c1d2e3f-4a5b-4c6d-8e7f-100000000004',
    '审查与安全加固',
    true,
    definition('审查与安全加固', ['确定基线与范围', '独立审查', '整改与验证', '复核关闭'], {
      priority: 'high'
    })
  ),
  template(
    '7c1d2e3f-4a5b-4c6d-8e7f-100000000005',
    '版本发布检查',
    true,
    definition('发布资产核验', ['发布范围与说明', '质量门禁全绿', '构建与升级冒烟', '发布与资产核验'], {
      priority: 'urgent',
      manual: true
    })
  )
]

const USER_TEMPLATE = template(
  '11111111-1111-4111-8111-111111111111',
  '我的发布清单',
  false,
  {
    title: '上线检查',
    description: '上线前逐项确认',
    priority: 'high',
    blockDeep: true,
    acceptanceCriteria: [
      { content: '上线清单逐项确认', requireManualReview: true }
    ],
    children: [
      {
        title: '发布前检查',
        description: '确认构建与配置',
        priority: 'high',
        blockDeep: true,
        acceptanceCriteria: [{ content: '检查完成', requireManualReview: false }],
        children: []
      },
      {
        title: '灰度验证',
        description: '真实流量验证',
        priority: 'medium',
        blockDeep: false,
        acceptanceCriteria: [{ content: '灰度指标正常', requireManualReview: false }],
        children: []
      }
    ]
  },
  '上线前确认构建、配置与灰度指标'
)

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(items: TaskTemplate[]) {
  const list = vi.fn().mockResolvedValue({ items, nextCursor: null })
  const update = vi.fn().mockResolvedValue(items.find((item) => !item.builtIn) ?? items[0])
  const remove = vi.fn().mockResolvedValue(undefined)
  const apply = vi.fn().mockResolvedValue({
    templateId: BUILT_INS[2]!.id,
    rootTaskIds: ['root'],
    createdTaskIds: ['root', 'a', 'b']
  })
  window.flowtask = {
    templates: { list, update, delete: remove, apply },
    tasks: { tree: vi.fn().mockResolvedValue([]) }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/templates']}>
        <TemplatesPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { list, update, remove, apply, queryClient }
}

describe('TemplatesPage 内置模板与我的模板', () => {
  it('按来源分组展示 5 个内置模板和我的模板，内置模板不显示编辑或删除入口', async () => {
    mount([...BUILT_INS, USER_TEMPLATE])
    expect(await screen.findByRole('heading', { name: '任务模板' })).toBeTruthy()
    const builtInCard = await screen.findByTestId(`template-card-${BUILT_INS[0]!.id}`)
    const userCard = screen.getByTestId(`template-card-${USER_TEMPLATE.id}`)

    expect(screen.getByRole('heading', { name: '内置模板' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '我的模板' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '内置模板 5' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '我的模板 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部模板 6' })).toBeTruthy()
    expect(builtInCard.dataset.builtIn).toBe('true')
    expect(userCard.dataset.builtIn).toBe('false')
    expect(within(builtInCard).getByText('内置')).toBeTruthy()
    expect(within(builtInCard).getByText('内置只读 · 不写入数据库')).toBeTruthy()
    expect(within(userCard).getByText('我的模板')).toBeTruthy()

    expect(
      within(builtInCard).queryByRole('button', { name: /重命名/ })
    ).toBeNull()
    expect(
      within(builtInCard).queryByRole('button', { name: /模板操作/ })
    ).toBeNull()
    expect(within(builtInCard).queryByText('删除模板')).toBeNull()
    expect(
      within(builtInCard).getByRole('button', { name: '应用模板：调研与方案评审' })
    ).toBeTruthy()
    expect(within(userCard).getByRole('button', { name: '重命名' })).toBeTruthy()
    expect(
      within(userCard).getByRole('button', { name: '模板操作：我的发布清单' })
    ).toBeTruthy()
    expect(within(userCard).getByRole('group', { name: '模板属性' }).textContent).toContain(
      '深度阻断'
    )
    expect(within(userCard).getByText('3 项验收标准 · 1 项人工复核')).toBeTruthy()
  })

  it('阶段预览展示真实阶段，搜索可按阶段名称命中，来源筛选与清除筛选可用', async () => {
    const user = userEvent.setup()
    mount([...BUILT_INS, USER_TEMPLATE])
    await screen.findByTestId(`template-card-${BUILT_INS[2]!.id}`)
    const builtInCard = screen.getByTestId(`template-card-${BUILT_INS[2]!.id}`)
    const stageList = within(builtInCard).getByRole('list', {
      name: '缺陷修复闭环的阶段预览'
    })
    expect(within(stageList).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '01复现与影响范围',
      '02根因定位',
      '03修复与防复发测试',
      '04回归验证与关闭'
    ])
    expect(within(builtInCard).getByText('根节点 · 缺陷修复闭环')).toBeTruthy()

    const searchBox = screen.getByRole('searchbox', { name: '搜索模板' })
    await user.type(searchBox, '根因定位')
    expect(screen.getByTestId(`template-card-${BUILT_INS[2]!.id}`)).toBeTruthy()
    expect(screen.queryByTestId(`template-card-${BUILT_INS[1]!.id}`)).toBeNull()
    expect(screen.queryByTestId(`template-card-${USER_TEMPLATE.id}`)).toBeNull()
    expect(screen.getByText('筛选后显示 1 个模板')).toBeTruthy()

    await user.clear(searchBox)
    await user.type(searchBox, '灰度验证')
    expect(screen.getByTestId(`template-card-${USER_TEMPLATE.id}`)).toBeTruthy()
    expect(screen.queryByTestId(`template-card-${BUILT_INS[0]!.id}`)).toBeNull()

    await user.click(screen.getByRole('button', { name: '清空模板搜索' }))
    await user.click(screen.getByRole('button', { name: '我的模板 1' }))
    expect(screen.getByRole('heading', { name: '我的模板' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '内置模板' })).toBeNull()
    expect(screen.queryByTestId(`template-card-${BUILT_INS[0]!.id}`)).toBeNull()
    expect(screen.getByRole('button', { name: '我的模板 1' }).getAttribute('aria-pressed')).toBe(
      'true'
    )

    await user.click(screen.getByRole('button', { name: '内置模板 5' }))
    expect(screen.getByRole('heading', { name: '内置模板' })).toBeTruthy()
    expect(screen.queryByTestId(`template-card-${USER_TEMPLATE.id}`)).toBeNull()

    await user.type(searchBox, '不存在的关键词')
    expect(screen.getByRole('heading', { name: '没有匹配的模板' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '清除搜索与筛选' }))
    expect(screen.getByTestId(`template-card-${BUILT_INS[0]!.id}`)).toBeTruthy()
    expect(screen.getByTestId(`template-card-${USER_TEMPLATE.id}`)).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部模板 6' }).getAttribute('aria-pressed')).toBe(
      'true'
    )
  })

  it('点击卡片应用时把具体模板预选到弹窗，并提交该模板', async () => {
    const user = userEvent.setup()
    const { apply } = mount([...BUILT_INS, USER_TEMPLATE])
    await screen.findByTestId(`template-card-${BUILT_INS[2]!.id}`)
    await user.click(
      screen.getByRole('button', { name: '应用模板：缺陷修复闭环' })
    )
    expect(await screen.findByRole('heading', { name: '套用模板' })).toBeTruthy()
    const trigger = await screen.findByTestId('template-select')
    await waitFor(() => expect(trigger.textContent).toContain('缺陷修复闭环'))
    expect(trigger.textContent).toContain('内置')

    await user.click(screen.getByTestId('template-apply-submit'))
    await waitFor(() =>
      expect(apply).toHaveBeenCalledWith({
        templateId: BUILT_INS[2]!.id,
        parentTaskId: null
      })
    )
    expect(toast.success).toHaveBeenCalledWith('模板已应用，新建 3 个任务')
  })

  it('没有我的模板时保留内置模板，并引导到任务树另存', async () => {
    mount(BUILT_INS)
    expect(await screen.findByRole('heading', { name: '还没有我的模板' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '内置模板' })).toBeTruthy()
    const links = screen.getAllByRole('link', { name: /去任务树另存/ })
    expect(links.some((link) => link.getAttribute('href') === '/tasks')).toBe(true)
  })

  it('仅我的模板可重命名，保存后调用更新接口并关闭编辑弹窗', async () => {
    const user = userEvent.setup()
    const { update } = mount([...BUILT_INS, USER_TEMPLATE])
    await screen.findByTestId(`template-card-${USER_TEMPLATE.id}`)
    const userCard = screen.getByTestId(`template-card-${USER_TEMPLATE.id}`)
    await user.click(within(userCard).getByRole('button', { name: '重命名' }))
    expect(await screen.findByRole('heading', { name: '编辑模板' })).toBeTruthy()
    const nameInput = screen.getByLabelText('名称')
    await user.clear(nameInput)
    await user.type(nameInput, '新版发布清单')
    await user.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        templateId: USER_TEMPLATE.id,
        name: '新版发布清单',
        description: USER_TEMPLATE.description
      })
    )
    expect(toast.success).toHaveBeenCalledWith('模板已更新')
  })
})
