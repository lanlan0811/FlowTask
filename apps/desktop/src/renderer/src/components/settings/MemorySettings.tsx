import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Gauge, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { MemoryStatus } from '@flowtask/contracts'
import { CanvasBadge } from '@/components/common/CanvasBadges'
import { SettingsPanelHeader } from '@/components/settings/SettingsPanelHeader'
import { useSettings } from '@/hooks/useSettings'
import { errorMessage, formatDateTime } from '@/lib/format'

function formatMiB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

function reasonLabel(reason: string | null | undefined): string {
  if (!reason) return ''
  if (reason === 'manual') return '手动'
  if (reason === 'auto' || reason === 'auto:memory-threshold') return '内存超过阈值'
  if (reason === 'auto:low-memory-threshold') return '低内存档位超过阈值'
  if (reason === 'auto:hidden-window') return '窗口隐藏时回收'
  if (reason === 'auto:background-pressure') return '后台压力升高'
  return reason.startsWith('auto') ? '自动' : reason
}

export function MemorySettings() {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const [busy, setBusy] = useState(false)
  const [optimizing, setOptimizing] = useState(false)
  const statusQuery = useQuery({
    queryKey: ['memory', 'status'],
    queryFn: () => window.flowtask.memory.status({}),
    refetchInterval: 15_000
  })
  const status = statusQuery.data
  const auto = settings.data?.preferences.memoryAutoOptimize ?? true

  const toggleAuto = async (enabled: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await window.flowtask.settings.updatePreferences({ memoryAutoOptimize: enabled })
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      await queryClient.invalidateQueries({ queryKey: ['memory'] })
      toast.success(enabled ? '已开启自动内存优化' : '已关闭自动内存优化')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const optimizeNow = async () => {
    if (optimizing) return
    setOptimizing(true)
    try {
      const next: MemoryStatus = await window.flowtask.memory.optimize({})
      queryClient.setQueryData(['memory', 'status'], next)
      toast.success('内存优化已完成')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setOptimizing(false)
    }
  }

  return (
    <section
      className="ft-card ft-settings-section"
      id="memory"
      data-testid="memory-settings-section"
    >
      <SettingsPanelHeader
        icon={Gauge}
        title="内存与性能"
        description="在当前页面不被中断的前提下，自动回收可重建缓存与动画解码占用。"
        badge={
          <CanvasBadge tone={status?.lowMemoryTier ? 'info' : 'neutral'}>
            {status?.lowMemoryTier ? '低内存档位（2GB 优先）' : '标准档位'}
          </CanvasBadge>
        }
      />
      <div className="ft-cardbody">
        <div className="ft-switchrow">
          <div className="ft-switchtext">
            <strong>自动内存优化</strong>
            <span>
              默认开启。内存超过阈值且已过冷却时间时，自动释放非当前页面的缓存、暂停动画壁纸解码并清理代码缓存；不会结束进程或打断写入。
              低内存档位还会缩短查询缓存寿命并降低动画解码尺寸。
            </span>
          </div>
          <input
            className="ft-toggle"
            type="checkbox"
            role="switch"
            aria-label="自动内存优化"
            checked={auto}
            disabled={busy}
            onChange={(event) => void toggleAuto(event.target.checked)}
            data-testid="memory-auto-optimize-switch"
          />
        </div>

        <div className="ft-kvrows" style={{ marginTop: 12 }}>
          <div className="ft-kvrow">
            <span>当前应用私有内存</span>
            <strong>{status ? formatMiB(status.privateBytes) : '读取中…'}</strong>
          </div>
          <div className="ft-kvrow">
            <span>当前工作集</span>
            <strong>{status ? formatMiB(status.workingSetBytes) : '—'}</strong>
          </div>
          <div className="ft-kvrow">
            <span>自动优化阈值</span>
            <strong>{status ? formatMiB(status.thresholdBytes) : '—'}</strong>
          </div>
          <div className="ft-kvrow">
            <span>回落复位阈值</span>
            <strong>{status ? formatMiB(status.lowThresholdBytes) : '—'}</strong>
          </div>
          <div className="ft-kvrow">
            <span>上次优化</span>
            <strong>
              {status?.lastOptimizationAt ? formatDateTime(status.lastOptimizationAt) : '尚未执行'}
              {status?.lastReason ? `（${reasonLabel(status.lastReason)}）` : ''}
            </strong>
          </div>
        </div>

        <div className="ft-btnrow" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => void optimizeNow()}
            disabled={optimizing}
            data-testid="memory-optimize-now"
          >
            {optimizing ? (
              <RefreshCw className="ts-icon animate-spin" />
            ) : (
              <Gauge className="ts-icon" />
            )}
            {optimizing ? '正在优化…' : '立即优化'}
          </button>
          <span className="ft-hint">
            优化只回收可重建缓存；未保存的表单、正在进行的写入与当前页面不受影响。
          </span>
        </div>
      </div>
    </section>
  )
}
