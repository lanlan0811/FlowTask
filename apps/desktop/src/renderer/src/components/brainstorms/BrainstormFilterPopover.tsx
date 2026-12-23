import { SlidersHorizontal } from 'lucide-react'
import type { BrainstormNodeType } from '@flowtask/contracts'
import { NODE_STATUS_LABEL, NODE_TYPE_LABEL } from '@/lib/labels'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface BrainstormFilters {
  type: string
  status: string
  source: string
  round: string
}

interface BrainstormFilterPopoverProps {
  value: BrainstormFilters
  rounds: Array<{ id: string; roundNo: number; title: string }>
  onChange: (patch: Partial<BrainstormFilters>) => void
  onReset: () => void
}

const STATUSES = ['proposed', 'accepted', 'rejected', 'merged'] as const

export function BrainstormFilterPopover({ value, rounds, onChange, onReset }: BrainstormFilterPopoverProps) {
  const activeCount = Object.values(value).filter((item) => item !== 'all').length

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ts-btn ts-btn--secondary ts-btn--sm"
          data-testid="brainstorm-filter-trigger"
          aria-label={activeCount > 0 ? `筛选，已启用 ${activeCount} 项` : '筛选'}
        >
          <SlidersHorizontal className="ts-icon" aria-hidden="true" />
          筛选
          {activeCount > 0 ? <span className="ft-filter-count">{activeCount}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80" aria-label="筛选节点">
        <div className="ft-filter-head">
          <strong>筛选节点</strong>
          <span className="ft-tiny ft-muted">筛选会同步作用于画布、大纲与提议箱</span>
        </div>
        <div className="ft-filter-fields">
          <label className="ft-filter-field">
            <span>节点类型</span>
            <select
              aria-label="按节点类型筛选"
              className="ft-select"
              value={value.type}
              onChange={(event) => onChange({ type: event.target.value })}
            >
              <option value="all">全部类型</option>
              {(Object.keys(NODE_TYPE_LABEL) as BrainstormNodeType[]).map((type) => (
                <option key={type} value={type}>
                  {NODE_TYPE_LABEL[type]}
                </option>
              ))}
            </select>
          </label>
          <label className="ft-filter-field">
            <span>节点状态</span>
            <select
              aria-label="按节点状态筛选"
              className="ft-select"
              value={value.status}
              onChange={(event) => onChange({ status: event.target.value })}
            >
              <option value="all">全部状态</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {NODE_STATUS_LABEL[status]}
                </option>
              ))}
            </select>
          </label>
          <label className="ft-filter-field">
            <span>节点来源</span>
            <select
              aria-label="按来源筛选"
              className="ft-select"
              value={value.source}
              onChange={(event) => onChange({ source: event.target.value })}
            >
              <option value="all">全部来源</option>
              <option value="user">用户</option>
              <option value="external">外部 AI</option>
            </select>
          </label>
          <label className="ft-filter-field">
            <span>所属轮次</span>
            <select
              aria-label="按轮次筛选"
              className="ft-select"
              value={value.round}
              onChange={(event) => onChange({ round: event.target.value })}
            >
              <option value="all">全部轮次</option>
              {rounds.map((round) => (
                <option key={round.id} value={round.id}>
                  第 {round.roundNo} 轮 · {round.title}
                </option>
              ))}
              <option value="__none__">未分轮</option>
            </select>
          </label>
        </div>
        <div className="ft-filter-actions">
          <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" disabled={activeCount === 0} onClick={onReset}>
            重置筛选
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
