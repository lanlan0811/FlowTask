import { useState } from 'react'
import { CheckCircle2, Download, RotateCw, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import type { UpdateSourceId } from '@flowtask/contracts'
import { Markdown } from '@/components/common/Markdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useUpdater } from '@/hooks/useUpdater'
import { errorMessage, formatBytes, formatDateTime } from '@/lib/format'

const SOURCE_LABELS: Record<UpdateSourceId, string> = {
  github: 'GitHub（境外源）',
  gitcode: 'GitCode（国内源）'
}

export function UpdateDialog() {
  const { state, dialogOpen, dismiss, download, install } = useUpdater()
  const [busy, setBusy] = useState<'download' | 'install' | null>(null)
  if (!state || !state.update) return null
  const update = state.update
  const phase = state.phase
  const downloading = phase === 'downloading'
  const downloaded = phase === 'downloaded'
  const installing = phase === 'installing'
  const locked = downloading || installing
  const downloadSource = state.download?.source ?? update.source
  const percent = state.download?.percent ?? null
  const receivedBytes = state.download?.receivedBytes ?? 0
  const totalBytes = state.download?.totalBytes ?? update.sizeBytes ?? null

  const startDownload = async () => {
    setBusy('download')
    try {
      await download()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  const startInstall = async () => {
    setBusy('install')
    try {
      await install()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
    >
      <DialogContent
        className="max-w-2xl"
        data-testid="update-dialog"
        onEscapeKeyDown={(event) => {
          if (locked) event.preventDefault()
        }}
        onPointerDownOutside={(event) => {
          if (locked) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            发现新版本
            <Badge variant="default" data-testid="update-version">v{update.version}</Badge>
          </DialogTitle>
          <DialogDescription>
            当前版本 v{state.currentVersion} · 更新源 {SOURCE_LABELS[update.source]} · 发布时间{' '}
            {formatDateTime(update.publishedAt)}
            {update.sizeBytes !== null ? ` · 安装包 ${formatBytes(update.sizeBytes)}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div
          className="max-h-[46vh] overflow-y-auto rounded-lg border border-border bg-muted/20 p-4"
          data-testid="update-notes"
        >
          <Markdown>{update.notes.trim() ? update.notes : '该版本没有发布说明。'}</Markdown>
        </div>

        {downloading && (
          <div className="grid gap-2" data-testid="update-progress">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${percent ?? 0}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>正在从 {SOURCE_LABELS[downloadSource]} 下载安装包…</span>
              <span>
                {percent !== null ? `${percent}% · ` : ''}
                {formatBytes(receivedBytes)}
                {totalBytes !== null ? ` / ${formatBytes(totalBytes)}` : ''}
              </span>
            </div>
          </div>
        )}

        {downloaded && (
          <div
            className="flex items-start gap-2 rounded-lg border border-success/30 bg-success-bg/60 p-3 text-xs leading-relaxed text-success"
            data-testid="update-verified"
          >
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <span>
              安装包已通过 SHA-256 校验（来源：{SOURCE_LABELS[downloadSource]}）。点击“退出并安装”后，
              应用会先启动安装程序完成校验与权限准备，安装程序确认就绪后应用才退出；若取消 Windows
              管理员授权或安装程序未能启动，应用会保持运行。更新只替换程序文件，不会删除任务、设置与插件。
            </span>
          </div>
        )}

        {state.error && (
          <div
            className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-bg/60 p-3 text-xs leading-relaxed text-danger"
            role="alert"
            data-testid="update-error"
          >
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <span>{state.error.message}</span>
          </div>
        )}

        {installing && (
          <div
            className="grid gap-1 rounded-lg border border-border bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground"
            data-testid="update-installing"
            role="status"
          >
            <span className="font-medium text-foreground">正在等待安装程序就绪…</span>
            <span>
              安装程序正在校验现有安装并准备权限。如出现 Windows 管理员授权请确认；就绪后应用会自动退出并继续更新。
              等待系统授权、解压或切换程序文件可能较慢，请保持安装窗口开启；取消授权或安装失败时 FlowTask
              会保持运行。
            </span>
          </div>
        )}

        <DialogFooter>
          {(phase === 'available' || phase === 'error') && (
            <Button
              variant="ghost"
              onClick={dismiss}
              disabled={busy !== null}
              data-testid="update-later-button"
            >
              稍后提醒
            </Button>
          )}
          {phase === 'available' && (
            <Button
              onClick={() => void startDownload()}
              disabled={busy !== null}
              data-testid="update-download-button"
            >
              <Download />
              {busy === 'download' ? '正在准备下载…' : '下载并更新'}
            </Button>
          )}
          {phase === 'error' && (
            <Button
              onClick={() => void startDownload()}
              disabled={busy !== null}
              data-testid="update-retry-button"
            >
              <RotateCw />
              {busy === 'download' ? '正在重试…' : '重试下载'}
            </Button>
          )}
          {phase === 'downloaded' && state.error && (
            <>
              <Button
                variant="ghost"
                onClick={dismiss}
                disabled={busy !== null}
                data-testid="update-later-button"
              >
                稍后安装
              </Button>
              <Button
                onClick={() => void startInstall()}
                disabled={busy !== null}
                data-testid="update-install-button"
              >
                <RotateCw />
                {busy === 'install' ? '正在重新启动安装程序…' : '重试安装'}
              </Button>
            </>
          )}
          {downloading && (
            <Button disabled data-testid="update-downloading-button">
              <Download />
              正在下载…
            </Button>
          )}
          {downloaded && !state.error && (
            <>
              <Button
                variant="ghost"
                onClick={dismiss}
                disabled={busy !== null}
                data-testid="update-later-button"
              >
                稍后安装
              </Button>
              <Button
                onClick={() => void startInstall()}
                disabled={busy !== null}
                data-testid="update-install-button"
              >
                <Download />
                {busy === 'install' ? '正在启动安装向导…' : '退出并安装'}
              </Button>
            </>
          )}
          {installing && (
            <Button disabled data-testid="update-installing-button">
              正在等待安装程序…
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
