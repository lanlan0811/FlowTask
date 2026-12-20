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
import { formatDateTime } from '@/lib/format'

export function AuditLogDialog({
  log,
  onOpenChange,
  onRollback
}: {
  log: AuditLog | null
  onOpenChange: (open: boolean) => void
  onRollback?: (log: AuditLog) => void
}) {
  return (
    <Dialog open={Boolean(log)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="audit-log-dialog">
        <DialogHeader>
          <DialogTitle>操作详情</DialogTitle>
          <DialogDescription>{log?.summary ?? ''}</DialogDescription>
        </DialogHeader>
        {log ? (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{log.action}</Badge>
              <Badge variant="secondary">{log.entityType}</Badge>
              <SourceBadge source={log.source} />
              <span className="text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</span>
              <span className="text-xs text-muted-foreground">操作者：{log.actor}</span>
              {log.rollbackable ? <Badge variant="success">可回滚</Badge> : <Badge variant="muted">仅审计</Badge>}
            </div>
            <div className="text-xs text-muted-foreground">实体 ID：<span className="font-mono">{log.entityId}</span></div>
            <details className="rounded-lg border border-border p-3 text-xs" open>
              <summary className="cursor-pointer font-medium text-foreground">操作前快照</summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
                {log.before == null ? 'null' : JSON.stringify(log.before, null, 2)}
              </pre>
            </details>
            <details className="rounded-lg border border-border p-3 text-xs">
              <summary className="cursor-pointer font-medium text-foreground">操作后快照</summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
                {log.after == null ? 'null' : JSON.stringify(log.after, null, 2)}
              </pre>
            </details>
          </div>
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
