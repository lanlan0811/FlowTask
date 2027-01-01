import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { useSettings } from '@/hooks/useSettings'
import { findPath } from '@/lib/tree'
import { cn } from '@/lib/utils'

const SECTIONS = [
  {
    prefix: '/tasks',
    label: '任务',
    description: '把想法变成可调度、可验收、可追溯的工作'
  },
  {
    prefix: '/brainstorms',
    label: '头脑风暴',
    description: '从种子想法到可执行的需求与验收要点'
  },
  {
    prefix: '/cognitive',
    label: '认知',
    description: 'FCVM 认知虚拟机 / 连续感知与调控'
  },
  {
    prefix: '/templates',
    label: '模板',
    description: '把可复用任务子树保存下来，下次一次展开'
  },
  {
    prefix: '/skills',
    label: '技能',
    description: '查看、复制、下载或一键安装 FlowTask Skill'
  },
  {
    prefix: '/logs',
    label: '日志',
    description: '所有写操作与外部调用都有记录'
  },
  {
    prefix: '/mcp',
    label: 'MCP 配置',
    description: '把外部 Agent 接入本地 FlowTask'
  },
  {
    prefix: '/dsh-plugin',
    label: 'DSH 插件',
    description: '选择并安装 DSH 插件，管理头脑风暴画布配对与执行可视化'
  },
  {
    prefix: '/settings',
    label: '设置',
    description: '本地服务、令牌、界面偏好、备份与数据目录'
  }
] as const

function currentSection(pathname: string) {
  return SECTIONS.find(
    (section) => pathname === section.prefix || pathname.startsWith(`${section.prefix}/`)
  )
}

export function AppTopbar() {
  const { pathname } = useLocation()
  const settings = useSettings()
  const section = currentSection(pathname)
  const running = settings.data?.serverRunning
  const port = settings.data?.actualPort ?? settings.data?.configuredPort
  const taskId = pathname.match(/^\/tasks\/([^/]+)$/)?.[1] ?? null
  const brainstormId = pathname.match(/^\/brainstorms\/([^/]+)$/)?.[1] ?? null

  const tree = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 }),
    enabled: Boolean(taskId)
  })
  const brainstorms = useQuery({
    queryKey: ['brainstorms', 'list', 'all'],
    queryFn: () => window.flowtask.brainstorm.list({ limit: 100 }),
    enabled: Boolean(brainstormId)
  })

  let description = section?.description ?? '本地任务调度中心'
  if (taskId) {
    const path = findPath(tree.data ?? [], taskId)
    if (path.length > 0) description = path.map((node) => node.title).join(' / ')
  }
  if (brainstormId) {
    const storm = brainstorms.data?.items.find((item) => item.id === brainstormId)
    if (storm) description = `${storm.title} / 节点图与提议`
  }

  return (
    <header className="ft-topbar">
      <div className="ft-topbar-title">
        <span className="whitespace-nowrap text-xl font-medium text-foreground">
          {section?.label ?? '工作台'}
        </span>
        <span className="ft-topbar-sub">{description}</span>
      </div>
      <div className="ft-topbar-actions">
        <span className="ft-service">
          <span
            className={cn(
              'ft-dot',
              running === true && 'ft-dot--green',
              running === false && 'ft-dot--red'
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
        <span className="ts-badge">本地优先</span>
        <Link to="/logs?tab=notifications" className="ts-icon-btn" aria-label="通知日志" title="通知日志">
          <Bell className="ts-icon" />
        </Link>
        <Link to="/settings" className="ts-avatar ts-avatar--sm" title="本机用户 · 打开设置">
          本
        </Link>
      </div>
    </header>
  )
}
