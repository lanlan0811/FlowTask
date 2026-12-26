// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrainstormFilterPopover } from './BrainstormFilterPopover'

const initialFilters = { type: 'all', status: 'all', source: 'all', round: 'all' }

afterEach(cleanup)

describe('BrainstormFilterPopover', () => {
  it('筛选弹层按 ARIA 名称打开，修改控件只发出对应字段 patch', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const onReset = vi.fn()
    render(
      <BrainstormFilterPopover
        value={initialFilters}
        rounds={[{ id: 'r1', roundNo: 1, title: '澄清需求' }]}
        onChange={onChange}
        onReset={onReset}
      />
    )
    await user.click(screen.getByTestId('brainstorm-filter-trigger'))
    expect(await screen.findByRole('dialog', { name: '筛选节点' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '重置筛选' }).hasAttribute('disabled')).toBe(true)

    await user.selectOptions(screen.getByLabelText('按节点类型筛选'), 'requirement')
    await user.selectOptions(screen.getByLabelText('按节点状态筛选'), 'proposed')
    await user.selectOptions(screen.getByLabelText('按轮次筛选'), 'r1')
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([
      { type: 'requirement' },
      { status: 'proposed' },
      { round: 'r1' }
    ])
  })

  it('已启用筛选时显示计数且重置按钮可用', async () => {
    const user = userEvent.setup()
    const onReset = vi.fn()
    render(
      <BrainstormFilterPopover
        value={{ ...initialFilters, type: 'idea', status: 'proposed' }}
        rounds={[]}
        onChange={vi.fn()}
        onReset={onReset}
      />
    )
    const trigger = screen.getByTestId('brainstorm-filter-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('筛选，已启用 2 项')
    await user.click(trigger)
    await user.click(await screen.findByRole('button', { name: '重置筛选' }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })
})
