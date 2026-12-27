// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { TaskTreeNode } from '@flowtask/contracts'
import { TaskTreePanel, type TaskTreeActions } from './TaskTreePanel'

afterEach(() => cleanup())

const actions = {
  selectedId: 'task-selected',
  collapsedIds: new Set<string>(),
  onToggle: vi.fn(),
  onCreateChild: vi.fn(),
  onMoveUp: vi.fn(),
  onMoveDown: vi.fn(),
  onMove: vi.fn(),
  onDelete: vi.fn(),
  onSaveTemplate: vi.fn()
} satisfies TaskTreeActions

const nodes = [
  {
    id: 'task-selected',
    title: '被选中的任务',
    status: 'in_progress',
    priority: 'urgent',
    progressPercent: 60,
    children: []
  },
  {
    id: 'task-other',
    title: '未选中的任务',
    status: 'pending',
    priority: 'medium',
    progressPercent: null,
    children: []
  }
] as unknown as TaskTreeNode[]

describe('任务树选中态', () => {
  it('只有选中任务获得高对比选中类与 aria-current，未选中任务保持原样', () => {
    render(
      <MemoryRouter initialEntries={['/tasks/task-selected']}>
        <TaskTreePanel nodes={nodes} actions={actions} />
      </MemoryRouter>
    )
    const selectedRow = screen.getByTestId('task-node-task-selected')
    const otherRow = screen.getByTestId('task-node-task-other')
    const selectedButton = within(selectedRow).getByText('被选中的任务').closest('button')
    const otherButton = within(otherRow).getByText('未选中的任务').closest('button')
    expect(selectedRow.className).toContain('ft-treerow--active')
    expect(selectedButton?.getAttribute('aria-current')).toBe('page')
    expect(otherRow.className).not.toContain('ft-treerow--active')
    expect(otherButton?.getAttribute('aria-current')).toBeNull()
    const action = within(selectedRow).getByRole('button', { name: '新建子任务' })
    expect(action.className).toContain('ft-treerow-action')
    expect(action.className).toContain('group-focus-within:flex')
    expect(within(selectedRow).getByTestId('task-progress-task-selected').textContent).toBe('60%')
    expect(within(selectedRow).getByText('紧急')).toBeTruthy()
    expect(within(otherRow).getByRole('button', { name: '新建子任务' }).className).toContain(
      'ft-treerow-action'
    )
    expect(within(otherRow).queryByText('紧急')).toBeNull()
  })
})
