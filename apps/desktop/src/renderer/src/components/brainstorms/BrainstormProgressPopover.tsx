import { useState } from 'react'
import { ListTree } from 'lucide-react'
import { STAGE_LABEL } from '@/lib/labels'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BrainstormProgressCard, type BrainstormProgressCardProps } from '@/components/brainstorms/BrainstormProgressCard'

function driftSummary(props: Pick<BrainstormProgressCardProps, 'drift' | 'readOnly'>): string {
  if (props.readOnly) return '已归档只读'
  if (props.drift.state === 'never_finalized') return '尚未定稿'
  if (props.drift.state === 'clean') return `与 v${props.drift.baseVersionNo} 一致`
  return `已偏离 v${props.drift.baseVersionNo}`
}

export function BrainstormProgressPopover(props: Omit<BrainstormProgressCardProps, 'className'>) {
  const [open, setOpen] = useState(false)
  const summary = driftSummary(props)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ts-btn ts-btn--secondary ts-btn--sm"
          data-testid="brainstorm-progress-trigger"
          aria-label={`阶段与进展：${STAGE_LABEL[props.stage]}，${summary}`}
        >
          <ListTree className="ts-icon" aria-hidden="true" />
          <span>阶段与进展</span>
          <span className="ft-progress-trigger-meta">
            {STAGE_LABEL[props.stage]} · {summary}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" aria-label="阶段与进展">
        <BrainstormProgressCard
          {...props}
          className="ft-progress--popover"
          onStageChange={(stage) => {
            props.onStageChange(stage)
            setOpen(false)
          }}
          onUndo={() => {
            props.onUndo()
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
