import { useQuery } from '@tanstack/react-query'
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
import type { AuditLog } from '@flowtask/contracts'
import { SourceBadge } from '@/components/common/Badges'
import { LoadingState } from '@/components/common/EmptyState'
import { errorMessage, formatDateTime } from '@/lib/format'

export function AuditLogDialog({
  log,
  onOpenChange,
  onRollback
}: {
  log: AuditLog | null
  onOpenChange: (open: boolean) => void
  onRollback?: (log: AuditLog) => void
}) {
  // The list is requested in summaryOnly mode (no before/after snapshots).
  // Load the full audit record only once the detail dialog is open.
  const detailQuery = useQuery({
    queryKey: ['logs', 'auditDetail', log?.id],
    queryFn: () => window.flowtask.logs.auditDetail({ logId: log?.id ?? '' }),
    enabled: Boolean(log)
  })
  const detail = detailQuery.data ?? log

  return (
    <Dialog open={Boolean(log)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="audit-log-dialog">
        <DialogHeader>
          <DialogTitle>操作详情</DialogTitle>
          <DialogDescription>{detail?.summary ?? ''}</DialogDescription>
        </DialogHeader>
        {log ? (
          detailQuery.isLoading ? (
            <LoadingState label="正在读取操作详情…" />
          ) : detailQuery.isError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {errorMessage(detailQuery.error)}
            </div>
          ) : detail ? (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{detail.action}</Badge>
                <Badge variant="secondary">{detail.entityType}</Badge>
                <SourceBadge source={detail.source} />
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(detail.createdAt)}
                </span>
                <span className="text-xs text-muted-foreground">操作者：{detail.actor}</span>
                {detail.rollbackable ? (
                  <Badge variant="success">可回滚</Badge>
                ) : (
                  <Badge variant="muted">仅审计</Badge>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                实体 ID：<span className="font-mono">{detail.entityId}</span>
              </div>
              {detail.deviceId ? (
                <div className="text-xs text-muted-foreground">
                  设备 ID：<span className="font-mono">{detail.deviceId}</span>
                </div>
              ) : null}
              <details className="rounded-lg border border-border p-3 text-xs" open>
                <summary className="cursor-pointer font-medium text-foreground">
                  操作前快照
                </summary>
                <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
                  {detail.before == null ? 'null' : JSON.stringify(detail.before, null, 2)}
                </pre>
              </details>
              <details className="rounded-lg border border-border p-3 text-xs">
                <summary className="cursor-pointer font-medium text-foreground">
                  操作后快照
                </summary>
                <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
                  {detail.after == null ? 'null' : JSON.stringify(detail.after, null, 2)}
                </pre>
              </details>
            </div>
          ) : null
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          {log?.rollbackable && onRollback ? (
            <Button variant="destructive" onClick={() => onRollback(log)}>
              回滚预览
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
