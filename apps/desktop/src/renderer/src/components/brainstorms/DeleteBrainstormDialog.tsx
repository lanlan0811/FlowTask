import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Brainstorm } from '@flowtask/contracts'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { errorMessage } from '@/lib/format'

/**
 * Whole-storm deletion is intentionally desktop-UI only. The shared workbench
 * and the DSH canvas bridge never receive this capability.
 */
export function DeleteBrainstormDialog({
  storm,
  onClose,
  onDeleted
}: {
  storm: Brainstorm | null
  onClose: () => void
  onDeleted?: (storm: Brainstorm) => void
}) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    if (!storm || busy) return
    const target = storm
    setBusy(true)
    try {
      await window.flowtask.brainstorm.delete({
        brainstormId: target.id,
        expectedRevision: target.revision
      })
      toast.success(`已删除头脑风暴「${target.title}」`)
      // Leave a deleted canvas before invalidating its active detail query.
      onDeleted?.(target)
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.brainstormDelete)
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      open={Boolean(storm)}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      title={storm ? `删除头脑风暴「${storm.title}」？` : '删除头脑风暴'}
      description={
        <>
          将删除整条头脑风暴，包括种子想法、节点草稿、轮次与版本入口。它会从“全部 / 进行中 /
          已归档”列表和画布中消失，界面不提供恢复。
          <br />
          历史版本、任务来源与审计仍会保留；已生成的任务不会被删除。此操作不可撤销。
        </>
      }
      confirmLabel={busy ? '正在删除…' : '确认删除'}
      destructive
      disabled={busy}
      onConfirm={() => void confirm()}
    />
  )
}
