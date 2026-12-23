import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export function BrainstormCanvasHelpPopover() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm">
          <Info className="ts-icon" aria-hidden="true" />
          画布说明
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-96" aria-label="画布说明详情">
        <div className="ft-help">
          <div className="ft-help-head">
            <Info className="ts-icon" aria-hidden="true" />
            <strong>画布说明</strong>
          </div>
          <p>虚线节点来自外部 AI 提议；采纳后才进入正式内容，拒绝会级联拒绝其提议后代。</p>
          <p>外部 AI 只能提议，以下正式内容均由用户采纳。</p>
          <p>节点可拖拽，位置会自动保存。</p>
        </div>
      </PopoverContent>
    </Popover>
  )
}
