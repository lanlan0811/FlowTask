import { NavLink } from 'react-router-dom'
import {
  BrainCircuit,
  FileStack,
  Lightbulb,
  ListTodo,
  PlugZap,
  ScrollText,
  Settings
} from 'lucide-react'
import { BrandMark } from '@/components/common/BrandMark'
import { useSettings } from '@/hooks/useSettings'
import { cn } from '@/lib/utils'

const NAV_GROUPS = [
  {
    label: '工作',
    items: [
      { to: '/tasks', label: '任务', icon: ListTodo },
      { to: '/cognitive', label: '认知', icon: BrainCircuit },
      { to: '/brainstorms', label: '头脑风暴', icon: Lightbulb }
    ]
  },
  {
    label: '资源与接入',
    items: [
      { to: '/templates', label: '模板', icon: FileStack },
      { to: '/logs', label: '日志', icon: ScrollText },
      { to: '/mcp', label: 'MCP 配置', icon: PlugZap },
      { to: '/settings', label: '设置', icon: Settings }
    ]
  }
] as const

export function Sidebar() {
  const settings = useSettings()
  const running = settings.data?.serverRunning

  return (
    <aside className="flex h-full w-[248px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-3 py-4 text-sidebar-foreground">
      <div className="flex items-center gap-3 px-2 pb-4">
        <BrandMark className="size-9" />
        <div className="min-w-0">
          <div className="truncate text-base font-medium text-foreground">简程 FlowTask</div>
          <div className="text-[10px] tracking-[0.1em] text-muted-foreground">LOCAL TASK DESK</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="flex flex-col gap-1">
            <div className="px-3 pb-1 pt-3 text-[11px] font-medium text-muted-foreground">
              {group.label}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  data-testid={`nav-${item.to.slice(1)}`}
                  className={({ isActive }) =>
                    cn(
                      'group flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                      isActive
                        ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                        : 'text-sidebar-foreground hover:bg-secondary hover:text-foreground'
                    )
                  }
                >
                  <Icon className="size-4" />
                  <span>{item.label}</span>
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="mt-4 rounded-md border border-sidebar-border bg-background p-3">
        <div className="flex items-center gap-2 text-[11px] font-medium text-foreground">
          <span
            className={cn(
              'size-2 rounded-full',
              running === true ? 'bg-success' : running === false ? 'bg-destructive' : 'bg-muted-foreground/40'
            )}
          />
          {running === true ? '本地服务已连接' : running === false ? '本地服务未运行' : '数据只在本机'}
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          任务、验收与日志保存在本机 SQLite；外部 AI 仅通过本地令牌接口接入。
        </p>
      </div>
    </aside>
  )
}
