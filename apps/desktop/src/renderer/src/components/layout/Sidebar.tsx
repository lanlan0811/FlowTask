import { Fragment, useEffect, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  Clock,
  Layers,
  ListTodo,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  SquareTerminal
} from 'lucide-react'
import { BrandMark } from '@/components/common/BrandMark'
import {
  ACTIVE_COGNITIVE_STATUSES,
  countActiveBrainstorms,
  countActiveCognitiveSessions,
  countActiveTasks,
  isNavCountVisible
} from '@/lib/nav-counts'
import { flattenTree } from '@/lib/tree'
import { cn } from '@/lib/utils'

const NAV_GROUPS = [
  {
    label: '工作',
    items: [
      { to: '/tasks', key: 'tasks', label: '任务', icon: ListTodo },
      { to: '/brainstorms', key: 'brainstorms', label: '头脑风暴', icon: MessageCircle },
      { to: '/cognitive', key: 'cognitive', label: '认知', icon: RefreshCw },
      { to: '/delivery-gate', key: 'delivery-gate', label: '交付门禁', icon: ShieldCheck }
    ]
  },
  {
    label: '资源',
    items: [
      { to: '/templates', key: 'templates', label: '模板', icon: Layers },
      { to: '/skills', key: 'skills', label: '技能', icon: BookOpen },
      { to: '/logs', key: 'logs', label: '日志', icon: Clock }
    ]
  },
  {
    label: '接入与配置',
    items: [
      { to: '/mcp', key: 'mcp', label: 'MCP 配置', icon: SquareTerminal },
      { to: '/dsh-plugin', key: 'dsh-plugin', label: 'DSH 插件', icon: PlugZap },
      { to: '/settings', key: 'settings', label: '设置', icon: Settings }
    ]
  }
] as const

const SIDEBAR_COLLAPSED_KEY = 'flowtask.sidebar.collapsed'

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function Sidebar({ onNewTask }: { onNewTask: () => void }) {
  const [collapsed, setCollapsed] = useState(readCollapsedPreference)

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0')
    } catch {
      // 本地偏好不可写时仍允许折叠当前会话，不阻塞界面。
    }
  }, [collapsed])

  async function countActiveBrainstormPages(): Promise<number> {
    let count = 0
    let cursor: string | undefined
    for (;;) {
      const page = await window.flowtask.brainstorm.list({
        status: 'active',
        limit: 100,
        ...(cursor ? { cursor } : {})
      })
      count += countActiveBrainstorms(page.items)
      if (!page.nextCursor) return count
      cursor = page.nextCursor
    }
  }

  async function countActiveCognitivePages(): Promise<number> {
    let count = 0
    for (const status of ACTIVE_COGNITIVE_STATUSES) {
      let cursor: string | undefined
      for (;;) {
        const page = await window.flowtask.cognitive.list({
          status,
          limit: 100,
          ...(cursor ? { cursor } : {})
        })
        count += countActiveCognitiveSessions(page.items)
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
    }
    return count
  }

  const tasksQuery = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 })
  })
  const brainstormsQuery = useQuery({
    queryKey: ['brainstorms', 'nav-count'],
    queryFn: countActiveBrainstormPages
  })
  const cognitiveQuery = useQuery({
    queryKey: ['cognitive', 'nav-count'],
    queryFn: countActiveCognitivePages
  })
  const escalatedCognitiveQuery = useQuery({
    queryKey: ['cognitive', 'sessions', 'escalated'],
    queryFn: () => window.flowtask.cognitive.list({ status: 'escalated', limit: 100 })
  })
  const escalatedCount = escalatedCognitiveQuery.data?.items.length ?? 0

  const counts: Record<string, number | undefined> = {
    tasks: tasksQuery.data ? countActiveTasks(flattenTree(tasksQuery.data)) : undefined,
    brainstorms: brainstormsQuery.data,
    cognitive: cognitiveQuery.data
  }

  return (
    <aside
      className="ts-sidebar ft-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-testid="primary-sidebar"
    >
      <Link
        to="/tasks"
        className="ft-brand"
        aria-label="简程 FlowTask，返回任务页"
        title={collapsed ? '简程 FlowTask' : undefined}
      >
        <span className="ft-brandmark" style={{ background: 'transparent', boxShadow: 'none' }}>
          <BrandMark className="size-9" />
        </span>
        <span className="ft-brandtext">
          <strong>简程 FlowTask</strong>
          <span>LOCAL TASK DESK</span>
        </span>
      </Link>

      <button
        type="button"
        className="ts-icon-btn ft-sidebar-toggle"
        aria-expanded={!collapsed}
        aria-controls="ft-primary-nav"
        aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'}
        title={collapsed ? '展开侧边栏' : '折叠侧边栏'}
        data-testid="sidebar-collapse-toggle"
        onClick={() => setCollapsed((value) => !value)}
      >
        {collapsed ? (
          <PanelLeftOpen className="ts-icon" aria-hidden="true" />
        ) : (
          <PanelLeftClose className="ts-icon" aria-hidden="true" />
        )}
      </button>

      <button
        className="ts-btn ts-btn--primary ft-newtask"
        type="button"
        onClick={onNewTask}
        data-testid="sidebar-new-task"
        aria-label="新建任务"
        title={collapsed ? '新建任务' : undefined}
      >
        <Plus className="ts-icon" />
        <span>新建任务</span>
      </button>

      <nav className="ft-nav" id="ft-primary-nav" aria-label="主导航">
        {NAV_GROUPS.map((group) => (
          <Fragment key={group.label}>
            <p className="ft-navlabel">{group.label}</p>
            {group.items.map((item) => {
              const Icon = item.icon
              const count = counts[item.key]
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  data-testid={`nav-${item.key}`}
                  aria-label={collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn('ts-sidebar__item ft-navitem', isActive && 'ft-navitem--active')
                  }
                >
                  <Icon className="ts-icon" />
                  <span className="ft-navtext">{item.label}</span>
                  {isNavCountVisible(count) ? (
                    <span className="ft-navcount" data-testid={`nav-${item.key}-count`}>
                      {count}
                    </span>
                  ) : null}
                  {item.key === 'cognitive' && escalatedCount > 0 ? (
                    <span
                      className="ft-navattention ml-1 rounded bg-amber-500/20 px-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                      data-testid="nav-cognitive-attention"
                      title="待人工处理的认知会话"
                    >
                      待人工 {escalatedCount}
                    </span>
                  ) : null}
                </NavLink>
              )
            })}
          </Fragment>
        ))}
      </nav>
    </aside>
  )
}
