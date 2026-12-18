import { useMemo } from 'react'
import type { TaskTreeNode } from '@flowtask/contracts'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { isDescendant } from '@/lib/tree'

export const ROOT_TASK_VALUE = '__root__'

function flatten(nodes: TaskTreeNode[], depth = 0): Array<{ id: string; label: string }> {
  const result: Array<{ id: string; label: string }> = []
  for (const node of nodes) {
    result.push({ id: node.id, label: `${'　'.repeat(depth)}${node.title}` })
    result.push(...flatten(node.children, depth + 1))
  }
  return result
}

export function TaskSelect({
  tasks,
  value,
  onChange,
  placeholder = '选择任务',
  includeRoot = false,
  rootLabel = '作为根任务',
  excludeSubtreeId,
  disabled,
  className
}: {
  tasks: TaskTreeNode[]
  value: string | null
  onChange: (value: string | null) => void
  placeholder?: string
  includeRoot?: boolean
  rootLabel?: string
  excludeSubtreeId?: string
  disabled?: boolean
  className?: string
}) {
  const options = useMemo(() => {
    if (!excludeSubtreeId) return flatten(tasks)
    const excluded = new Set<string>()
    const mark = (nodes: TaskTreeNode[]): void => {
      for (const node of nodes) {
        if (isDescendant(node, excludeSubtreeId)) excluded.add(node.id)
        mark(node.children)
      }
    }
    mark(tasks)
    return flatten(tasks).filter((item) => !excluded.has(item.id))
  }, [tasks, excludeSubtreeId])

  const selectValue = value ?? (includeRoot ? ROOT_TASK_VALUE : undefined)

  return (
    <Select
      value={selectValue}
      onValueChange={(next) => onChange(next === ROOT_TASK_VALUE ? null : next)}
      disabled={disabled}
    >
      <SelectTrigger className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {includeRoot ? <SelectItem value={ROOT_TASK_VALUE}>{rootLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
