import { NavLink } from 'react-router-dom'
import {
  BrainCircuit,
  FileStack,
  Lightbulb,
  ListTodo,
  PlugZap,
  ScrollText,
  Settings,
  Workflow
} from 'lucide-react'
import { cn } from '@/lib/utils'

const NAV_ITEMS = [
  { to: '/tasks', label: '任务', icon: ListTodo },
  { to: '/cognitive', label: '认知', icon: BrainCircuit },
  { to: '/brainstorms', label: '头脑风暴', icon: Lightbulb },
  { to: '/templates', label: '模板', icon: FileStack },
  { to: '/logs', label: '日志', icon: ScrollText },
  { to: '/mcp', label: 'MCP 配置', icon: PlugZap },
  { to: '/settings', label: '设置', icon: Settings }
] as const

export function Sidebar() {
  return (
    <aside className="flex h-full w-[218px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-3 py-4 text-sidebar-foreground">
      <div className="mb-6 flex items-center gap-3 px-2">
        <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
          <Workflow className="size-5" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight text-foreground">简程 FlowTask</div>
          <div className="text-[11px] text-muted-foreground">本地任务调度中心</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              data-testid={`nav-${item.to.slice(1)}`}
              className={({ isActive }) =>
                cn(
                  'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-sm'
                    : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                )
              }
            >
              <Icon className="size-4" />
              <span>{item.label}</span>
            </NavLink>
          )
        })}
      </nav>

      <div className="mt-4 rounded-lg border border-sidebar-border/80 bg-background/40 p-3">
        <div className="text-[11px] font-medium text-sidebar-foreground">数据只在本机</div>
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          任务、验收与日志全部保存在本机 SQLite，外部 AI 仅通过本地令牌接口接入。
        </p>
      </div>
    </aside>
  )
}
