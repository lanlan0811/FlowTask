import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { AlertTriangle, CheckCircle2, History, Info } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { LoadingState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { errorMessage } from '@/lib/format'

export function RollbackDialog({
  open,
  onOpenChange,
  logId
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  logId: string | null
}) {
  const queryClient = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [rollingBack, setRollingBack] = useState(false)
  const preview = useQuery({
    queryKey: ['logs', 'rollbackPreview', logId],
    queryFn: () => window.flowtask.logs.rollbackPreview({ logId: logId as string }),
    enabled: open && Boolean(logId)
  })
  const detail = useQuery({
    queryKey: ['logs', 'auditDetail', logId],
    queryFn: () => window.flowtask.logs.auditDetail({ logId: logId as string }),
    enabled: open && Boolean(logId)
  })

  const runRollback = async () => {
    if (!logId) return
    setRollingBack(true)
    try {
      const result = await window.flowtask.logs.rollback({ logId })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.rollbackWrite)
      toast.success(
        `回滚完成：恢复 ${result.restoredTaskIds.length} 个任务，删除 ${result.deletedTaskIds.length} 个新建任务`
      )
      setConfirmOpen(false)
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setRollingBack(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl" data-testid="rollback-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="size-5 text-primary" />
              回滚预览
            </DialogTitle>
            <DialogDescription>
              回滚会把受影响的聚合快照恢复到操作前状态；证据、Git 提交与日志不参与回滚。
            </DialogDescription>
          </DialogHeader>
          {preview.isLoading ? (
            <LoadingState label="正在分析差异…" />
          ) : preview.isError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {errorMessage(preview.error)}
            </div>
          ) : preview.data ? (
            <div className="grid gap-4">
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={preview.data.canRollback ? 'success' : 'danger'}>
                    {preview.data.canRollback ? '可回滚' : '存在冲突'}
                  </Badge>
                  <span className="text-sm font-medium">{preview.data.summary}</span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">操作：{preview.data.action}</div>
              </div>

              {preview.data.changes.length > 0 ? (
                <div className="grid gap-2">
                  <div className="text-sm font-medium">差异预览</div>
                  <ul className="grid gap-1.5 rounded-lg border border-border p-3 text-sm">
                    {preview.data.changes.map((change, index) => (
                      <li key={index} className="flex items-start gap-2">
                        <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
                        <span className="leading-relaxed">{change}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-border p-3 text-sm text-muted-foreground">
                  <CheckCircle2 className="size-4 text-emerald-600" />
                  当前状态已与回滚目标一致。
                </div>
              )}

              {preview.data.conflicts.length > 0 ? (
                <div className="grid gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                  <div className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="size-4" />
                    无法回滚的冲突
                  </div>
                  {preview.data.conflicts.map((conflict, index) => (
                    <div key={index} className="pl-6 text-xs leading-relaxed">
                      {conflict}
                    </div>
                  ))}
                </div>
              ) : null}

              {preview.data.warnings.length > 0 ? (
                <div className="grid gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
                  <div className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="size-4" />
                    注意
                  </div>
                  {preview.data.warnings.map((warning, index) => (
                    <div key={index} className="pl-6 text-xs leading-relaxed">
                      {warning}
                    </div>
                  ))}
                </div>
              ) : null}

              {detail.data ? (
                <details className="rounded-lg border border-border p-3 text-xs">
                  <summary className="cursor-pointer font-medium text-foreground">查看快照（操作前 / 操作后）</summary>
                  <div className="mt-3 grid gap-3">
                    <SnapshotBlock title="操作前快照" value={detail.data.before} />
                    <SnapshotBlock title="操作后快照" value={detail.data.after} />
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
            <Button
              variant="destructive"
              disabled={!preview.data?.canRollback}
              onClick={() => setConfirmOpen(true)}
            >
              回滚…
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="确认回滚"
        description="回滚会覆盖该操作之后对相关任务的修改，并删除该操作新建且没有新增依从关系的任务。该操作本身也会写入审计。"
        confirmLabel={rollingBack ? '回滚中…' : '确认回滚'}
        destructive
        disabled={rollingBack}
        onConfirm={() => void runRollback()}
      />
    </>
  )
}

function SnapshotBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <div className="mb-1 font-medium text-muted-foreground">{title}</div>
      <pre className="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
        {value == null ? 'null' : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  )
}
