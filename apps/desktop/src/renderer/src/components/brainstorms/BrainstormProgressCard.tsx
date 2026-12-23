import { Fragment } from 'react'
import { ChevronRight, Info, Undo2 } from 'lucide-react'
import type { BrainstormDrift, BrainstormStage, BrainstormUndoState } from '@flowtask/contracts'
import { STAGE_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const STAGES: BrainstormStage[] = ['idea', 'clarify', 'structure', 'finalized']

export interface BrainstormProgressCardProps {
  stage: BrainstormStage
  drift: BrainstormDrift
  undo: BrainstormUndoState
  readOnly: boolean
  nextVersionNo: number
  className?: string
  onStageChange: (stage: BrainstormStage) => void
  onUndo: () => void
}

export function BrainstormProgressCard({
  stage,
  drift,
  undo,
  readOnly,
  nextVersionNo,
  className,
  onStageChange,
  onUndo
}: BrainstormProgressCardProps) {
  const driftText =
    drift.state === 'never_finalized'
      ? '尚未定稿：当前草稿还没有版本基线。'
      : drift.state === 'clean'
        ? `与最新版本 v${drift.baseVersionNo} 一致。`
        : `草稿已偏离 v${drift.baseVersionNo}：新增 ${drift.added} · 修改 ${drift.modified} · 移除 ${drift.removed}。旧版本保持不可变。`

  return (
    <section className={cn('ft-progress', className)} aria-label="阶段与进度">
      <div className="ft-progress-head">
        <span className="ft-progress-kicker">阶段与进度</span>
        {readOnly ? <span className="ft-progress-readonly">只读</span> : null}
      </div>
      <div className="ft-progress-stages" role="group" aria-label="推进阶段">
        {STAGES.map((item, index) => {
          const active = stage === item
          const passed = STAGES.indexOf(stage) >= index
          return (
            <Fragment key={item}>
              <button
                type="button"
                className={cn(
                  'ft-stagepill',
                  active ? 'ft-stagepill--active' : passed ? 'ft-stagepill--done' : undefined
                )}
                aria-current={active ? 'step' : undefined}
                disabled={readOnly}
                onClick={() => onStageChange(item)}
              >
                {STAGE_LABEL[item]}
              </button>
              {index < STAGES.length - 1 ? <ChevronRight className="ts-icon" aria-hidden="true" /> : null}
            </Fragment>
          )
        })}
      </div>
      <p className="ft-progress-note">
        阶段由人推进，提示而非强制门禁；定稿会生成不可变版本 v{nextVersionNo}。
      </p>
      <div
        className={cn('ft-progress-drift', drift.state === 'dirty' && 'ft-progress-drift--dirty')}
        data-testid="brainstorm-drift"
      >
        <Info className="ts-icon" aria-hidden="true" />
        <span>
          {driftText}
          {readOnly ? ' 已归档：只读，恢复为进行中后才能编辑或生成任务。' : ''}
        </span>
      </div>
      {undo.available ? (
        <button
          type="button"
          className="ts-btn ts-btn--ghost ts-btn--sm ft-progress-undo"
          disabled={readOnly}
          onClick={onUndo}
        >
          <Undo2 className="ts-icon" aria-hidden="true" />
          撤销{undo.summary ? `：${undo.summary}` : ''}
        </button>
      ) : null}
    </section>
  )
}
