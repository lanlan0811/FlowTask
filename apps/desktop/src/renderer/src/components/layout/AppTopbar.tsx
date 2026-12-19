import { useLocation } from 'react-router-dom'
import { useSettings } from '@/hooks/useSettings'
import { cn } from '@/lib/utils'

const SECTIONS = [
  { prefix: '/tasks', label: '任务', description: '本地任务调度中心' },
  { prefix: '/cognitive', label: '认知', description: 'FCVM 认知虚拟机 / 连续感知与调控' },
  { prefix: '/brainstorms', label: '头脑风暴', description: '从种子想法到可执行需求' },
  { prefix: '/templates', label: '模板', description: '可复用任务子树' },
  { prefix: '/logs', label: '日志', description: '写操作与外部调用记录' },
  { prefix: '/mcp', label: 'MCP 配置', description: '本地 MCP 服务接入' },
  { prefix: '/settings', label: '设置', description: '本地服务、令牌与数据' }
] as const

function currentSection(pathname: string) {
  return SECTIONS.find((section) => pathname === section.prefix || pathname.startsWith(`${section.prefix}/`))
}

export function AppTopbar() {
  const { pathname } = useLocation()
  const settings = useSettings()
  const section = currentSection(pathname)
  const running = settings.data?.serverRunning
  const port = settings.data?.actualPort ?? settings.data?.configuredPort

  return (
    <header className="flex h-16 flex-none items-center justify-between gap-4 border-b border-border bg-card px-6">
      <div className="flex min-w-0 items-baseline gap-3">
        <span className="whitespace-nowrap text-xl font-medium text-foreground">{section?.label ?? '工作台'}</span>
        <span className="hidden truncate text-sm text-muted-foreground xl:inline">
          {section?.description ?? '本地任务调度中心'}
        </span>
      </div>
      <div className="flex flex-none items-center gap-2">
        <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border bg-background px-3 py-1.5 text-[11px] text-muted-foreground">
          <span
            className={cn(
              'size-2 rounded-full',
              running === true ? 'bg-success' : running === false ? 'bg-destructive' : 'bg-muted-foreground/40'
            )}
          />
          {running === true
            ? port
              ? `本地服务 · 127.0.0.1:${port}`
              : '本地服务 · 已连接'
            : running === false
              ? '本地服务未运行'
              : '本地服务'}
        </span>
      </div>
    </header>
  )
}
