import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Boxes, ChevronRight, PlugZap, RefreshCw, ShieldCheck } from 'lucide-react'
import type { DshPluginStatus } from '@flowtask/contracts'

function stateLabel(plugin: DshPluginStatus): string {
  switch (plugin.state) {
    case 'current': return '已安装'
    case 'missing': return '未安装'
    case 'outdated': return '可更新'
    case 'disabled': return '已禁用'
    case 'broken': return '需修复'
    case 'incompatible': return '不兼容'
    case 'source-missing': return '随包资源缺失'
    default: return '等待 DSH'
  }
}

function stateTone(plugin: DshPluginStatus): string {
  if (plugin.state === 'current') return 'text-[var(--ts-color-status-success)]'
  if (plugin.state === 'missing') return 'ft-muted'
  if (plugin.state === 'outdated' || plugin.state === 'broken') return 'text-[var(--ts-color-status-warning)]'
  if (plugin.state === 'incompatible' || plugin.state === 'source-missing') return 'text-destructive'
  return 'ft-muted'
}

export function DshPluginPage() {
  const catalog = useQuery({
    queryKey: ['dsh-plugin', 'catalog'],
    queryFn: () => window.flowtask.dsh.desktopPlugins(),
    staleTime: 30_000,
    refetchOnWindowFocus: false
  })

  return (
    <div className="ft-content h-full" data-testid="dsh-plugin-page">
      <div className="ft-page-head">
        <div>
          <h2>DSH 插件</h2>
          <p>
            选择要接入 DSH 的 FlowTask 插件。每个插件独立安装、更新和修复；安装与启用由 DSH
            Desktop 自己的安装程序完成，FlowTask 不直接改写 DSH 配置。
          </p>
        </div>
      </div>

      {catalog.isLoading ? (
        <div className="ft-card p-6" data-testid="dsh-plugin-catalog-loading">
          正在读取 DSH 插件目录…
        </div>
      ) : catalog.isError || !catalog.data ? (
        <div className="ft-card p-6" data-testid="dsh-plugin-catalog-error">
          <p className="font-medium">DSH 插件目录读取失败</p>
          <p className="ft-tiny ft-muted mt-1">
            {catalog.error instanceof Error ? catalog.error.message : '请重试'}
          </p>
          <button
            type="button"
            className="ts-btn ts-btn--secondary ts-btn--sm mt-3"
            onClick={() => void catalog.refetch()}
          >
            <RefreshCw className="ts-icon" />
            重试
          </button>
        </div>
      ) : (
        <>
          <div
            className="ft-card mb-4 flex flex-wrap items-center justify-between gap-3 p-4"
            data-testid="dsh-plugin-catalog-summary"
          >
            <div className="flex items-start gap-3">
              <Boxes className="ts-icon mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium">
                  {catalog.data.state === 'ready'
                    ? `已识别 DSH ${catalog.data.desktopVersion ?? ''}`
                    : '暂时无法读取 DSH Desktop 状态'}
                </p>
                <p className="ft-tiny ft-muted mt-1">
                  {catalog.data.reason ??
                    '选择插件查看兼容性、安装状态和可用操作。安装前请完全退出 DSH。'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {catalog.data.dshRunning ? (
                <span className="ts-badge whitespace-nowrap">DSH 正在运行</span>
              ) : null}
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                disabled={catalog.isFetching}
                onClick={() => void catalog.refetch()}
              >
                <RefreshCw className={`ts-icon${catalog.isFetching ? ' animate-spin' : ''}`} />
                {catalog.isFetching ? '检测中…' : '重新检测'}
              </button>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2" data-testid="dsh-plugin-catalog">
            {catalog.data.plugins.map((plugin) => (
              <article
                key={plugin.id}
                className="ft-card flex min-h-64 flex-col p-5"
                data-testid={`dsh-plugin-card-${plugin.id}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-muted/40">
                      <PlugZap className="ts-icon" />
                    </span>
                    <div>
                      <h3 className="text-base font-semibold">{plugin.title}</h3>
                      <p className="ft-tiny ft-muted mt-1">{plugin.packageName}</p>
                    </div>
                  </div>
                  <span className="ts-badge whitespace-nowrap">{stateLabel(plugin)}</span>
                </div>
                <p className="mt-4 text-sm text-muted-foreground">{plugin.description}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {plugin.capabilities.map((capability) => (
                    <span key={capability} className="ts-badge">{capability}</span>
                  ))}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="ft-muted">随包版本</dt>
                    <dd className="mt-0.5 font-medium">{plugin.version ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="ft-muted">DSH 兼容性</dt>
                    <dd className={`mt-0.5 font-medium ${stateTone(plugin)}`}>
                      {plugin.enginesDsh ?? '未声明范围'}
                    </dd>
                  </div>
                </dl>
                <p className={`mt-4 text-xs ${stateTone(plugin)}`}>
                  {plugin.reason ?? (plugin.state === 'current' ? '已安装并启用。' : '可查看详情并安装。')}
                </p>
                <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                  <span className="ft-tiny ft-muted">
                    {plugin.installedVersion ? `DSH 已记录 ${plugin.installedVersion}` : '尚未记录安装版本'}
                  </span>
                  <Link
                    to={`/dsh-plugin/${plugin.id}`}
                    className="ts-btn ts-btn--primary ts-btn--sm inline-flex"
                    data-testid={`dsh-plugin-open-${plugin.id}`}
                  >
                    {plugin.state === 'current' ? '管理插件' : '查看并安装'}
                    <ChevronRight className="ts-icon" />
                  </Link>
                </div>
              </article>
            ))}
          </div>

          <p className="ft-tiny ft-muted mt-4 flex items-start gap-2" data-testid="dsh-plugin-safety-note">
            <ShieldCheck className="ts-icon mt-0.5 shrink-0" />
            DSH Visualizer 只读展示 Session 与实时执行过程；FlowTask 头脑风暴插件仍使用独立配对凭据访问画布桥。
          </p>
        </>
      )}
    </div>
  )
}
