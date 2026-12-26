import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/format'

export function AutoStartSetting() {
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const query = useQuery({
    queryKey: ['autostart'],
    queryFn: () => window.flowtask.autostart.get({})
  })
  const state = query.data
  const supported = state?.supported === true
  const enabled = state?.enabled === true

  const update = async (next: boolean) => {
    setSaving(true)
    try {
      const saved = await window.flowtask.autostart.set({ enabled: next })
      queryClient.setQueryData(['autostart'], saved)
      toast.success(next ? '已开启开机自启动' : '已关闭开机自启动')
    } catch (error) {
      toast.error(errorMessage(error))
      await query.refetch()
    } finally {
      setSaving(false)
    }
  }

  const hint = saving
    ? '正在保存开机自启动设置…'
    : query.isError
      ? `读取开机自启动失败：${errorMessage(query.error)}`
      : query.isLoading
        ? '正在读取开机自启动状态…'
        : !supported
          ? '仅已安装的 Windows 版本可用；当前环境不会修改系统启动项。'
          : enabled
            ? '登录 Windows 后会在托盘静默启动，不弹出主窗口。'
            : '默认关闭；开启后登录 Windows 时静默启动到托盘。'

  return (
    <div className="ft-switchrow">
      <div className="ft-switchtext">
        <strong>开机自启动</strong>
        <span id="autostart-hint" data-testid="autostart-hint" aria-live="polite">
          {hint}
        </span>
      </div>
      {query.isError ? (
        <button
          type="button"
          className="ts-btn ts-btn--secondary ts-btn--sm"
          data-testid="autostart-retry"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? '重试中…' : '重试'}
        </button>
      ) : null}
      <input
        className="ft-toggle"
        type="checkbox"
        role="switch"
        aria-label="开机自启动"
        aria-describedby="autostart-hint"
        checked={enabled}
        disabled={saving || query.isLoading || query.isError || !supported}
        onChange={(event) => void update(event.target.checked)}
        data-testid="autostart-switch"
      />
    </div>
  )
}
