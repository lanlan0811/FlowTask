import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  HardDriveDownload,
  Info,
  KeyRound,
  Palette,
  PlugZap,
  RefreshCw,
  Server
} from 'lucide-react'
import { toast } from 'sonner'
import type { McpTransport, ThemePreference } from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LoadingState, ErrorState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { useSettings } from '@/hooks/useSettings'
import { copyText, errorMessage, formatDateTime } from '@/lib/format'

export function SettingsPage() {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const [revealToken, setRevealToken] = useState(false)
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false)
  const [portInput, setPortInput] = useState('')
  const [savingPort, setSavingPort] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [preferenceBusy, setPreferenceBusy] = useState(false)
  const [mcpTransport, setMcpTransport] = useState<McpTransport>('stdio')
  const [rotating, setRotating] = useState(false)

  const mcpConfig = useQuery({
    queryKey: ['settings', 'mcpConfig', mcpTransport],
    queryFn: () => window.flowtask.settings.mcpConfig({ transport: mcpTransport }),
    enabled: Boolean(settings.data)
  })

  if (settings.isLoading) {
    return <div className="p-6"><LoadingState label="加载设置…" /></div>
  }
  if (settings.isError || !settings.data) {
    return (
      <div className="p-6">
        <ErrorState message={settings.error ? errorMessage(settings.error) : '设置加载失败'} onRetry={() => void settings.refetch()} />
      </div>
    )
  }
  const data = settings.data
  const portValue = portInput || String(data.configuredPort)

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text)
    if (ok) toast.success(`${label}已复制`)
    else toast.error('复制失败，请手动选择文本复制')
  }

  const rotateToken = async () => {
    setRotating(true)
    try {
      await window.flowtask.settings.rotateToken({})
      await queryClient.invalidateQueries()
      setRevealToken(true)
      toast.success('令牌已轮换，旧令牌立即失效')
      setRotateConfirmOpen(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setRotating(false)
    }
  }

  const savePort = async () => {
    const parsed = Number(portValue)
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      toast.error('端口必须是 1024–65535 的整数')
      return
    }
    setSavingPort(true)
    try {
      await window.flowtask.settings.setPort({ port: parsed })
      await queryClient.invalidateQueries()
      setPortInput('')
      toast.success('本地服务端口已更新并重启服务')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSavingPort(false)
    }
  }

  const updatePreferences = async (patch: {
    theme?: ThemePreference
    notificationsEnabled?: boolean
    closeToTray?: boolean
  }) => {
    setPreferenceBusy(true)
    try {
      await window.flowtask.settings.updatePreferences(patch)
      await queryClient.invalidateQueries()
      toast.success('偏好已更新')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setPreferenceBusy(false)
    }
  }

  const backupNow = async () => {
    setBackingUp(true)
    try {
      const result = await window.flowtask.settings.backupNow({})
      await queryClient.invalidateQueries()
      toast.success(`备份完成：${result.path}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBackingUp(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="grid gap-5">
        <PageHeader
          eyebrow="SETTINGS"
          title="设置"
          description="本地服务、MCP 接入、界面偏好、备份与数据目录。所有配置只保存在本机。"
        />

        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Server className="size-4 text-primary" />本地 API 服务</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={data.serverRunning ? 'success' : 'danger'}>
                  {data.serverRunning ? '运行中' : '未运行'}
                </Badge>
                <span className="text-sm text-muted-foreground">仅监听 127.0.0.1</span>
              </div>
              <div className="grid gap-0 text-sm">
                <div className="flex items-center justify-between border-b border-border/60 py-2">
                  <span className="text-muted-foreground">配置端口</span>
                  <span className="font-mono">{data.configuredPort}</span>
                </div>
                <div className="flex items-center justify-between border-b border-border/60 py-2">
                  <span className="text-muted-foreground">实际端口</span>
                  <span className="font-mono">{data.actualPort ?? '—'}</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-muted-foreground">API 基地址</span>
                  <span className="font-mono text-xs">http://127.0.0.1:{data.actualPort ?? data.configuredPort}</span>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="service-port">修改服务端口</Label>
                <div className="flex gap-2">
                  <Input
                    id="service-port"
                    inputMode="numeric"
                    value={portValue}
                    onChange={(event) => setPortInput(event.target.value)}
                  />
                  <Button onClick={() => void savePort()} disabled={savingPort}>
                    {savingPort ? '应用中…' : '保存并重启'}
                  </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  保存后本地 API 会停止并重新启动。如果端口被占用，会自动尝试后续端口，实际端口以上方为准。
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><KeyRound className="size-4 text-primary" />API 访问令牌</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <p className="text-xs leading-relaxed text-muted-foreground">
                除 <code className="rounded bg-muted px-1">GET /health</code> 外，所有 <code className="rounded bg-muted px-1">/api/*</code> 与 <code className="rounded bg-muted px-1">/mcp</code> 请求都需要携带此令牌。令牌保存在本机 config.json，不会写入数据库或日志。
              </p>
              <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3">
                <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">
                  {revealToken ? data.apiToken : '•'.repeat(Math.min(data.apiToken.length, 48))}
                </code>
                <Button variant="ghost" size="icon" onClick={() => setRevealToken((value) => !value)} aria-label={revealToken ? '隐藏令牌' : '显示令牌'}>
                  {revealToken ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => void copy(data.apiToken, '令牌')}>
                  <Copy />
                  复制令牌
                </Button>
                <Button variant="outline" size="sm" onClick={() => void copy(`Bearer ${data.apiToken}`, 'Authorization 请求头')}>
                  <Copy />
                  复制 Bearer 头
                </Button>
                <Button variant="destructive" size="sm" onClick={() => setRotateConfirmOpen(true)}>
                  <RefreshCw />
                  轮换令牌
                </Button>
              </div>
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                轮换后旧令牌立即失效，需要更新所有外部 IDE 的 HTTP / MCP 配置；stdio 桥每次调用都会读取最新配置，无需更新令牌。
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><PlugZap className="size-4 text-primary" />MCP 接入配置</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                内置 MCP 服务固定提供 7 个粗粒度工具；stdio 配置以 Electron 可执行文件启动单文件桥接脚本，桥进程通过 <code className="rounded bg-muted px-1">FLOWTASK_DATA_DIR</code> 读取配置，不携带令牌。
              </p>
              <Tabs value={mcpTransport} onValueChange={(value) => setMcpTransport(value as McpTransport)}>
                <TabsList className="w-fit">
                  <TabsTrigger value="stdio">stdio 配置</TabsTrigger>
                  <TabsTrigger value="http">Streamable HTTP 配置</TabsTrigger>
                </TabsList>
                <TabsContent value="stdio" className="mt-3 grid gap-2">
                  <p className="text-xs text-muted-foreground">
                    无需填写令牌。适合 Cursor、Trae 等支持 command/args/env 的 MCP 客户端。
                  </p>
                  <ConfigBlock json={mcpConfig.data?.json ?? ''} loading={mcpConfig.isLoading} onCopy={() => void copy(mcpConfig.data?.json ?? '', 'stdio 配置')} />
                </TabsContent>
                <TabsContent value="http" className="mt-3 grid gap-2">
                  <p className="text-xs text-muted-foreground">
                    使用 Streamable HTTP 传输，请求头携带当前令牌。令牌轮换或端口变更后需要重新复制。
                  </p>
                  <ConfigBlock json={mcpConfig.data?.json ?? ''} loading={mcpConfig.isLoading} onCopy={() => void copy(mcpConfig.data?.json ?? '', 'HTTP 配置')} />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Palette className="size-4 text-primary" />界面与托盘</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">主题</div>
                  <div className="text-xs text-muted-foreground">跟随系统或固定浅色、深色</div>
                </div>
                <Select
                  value={data.preferences.theme}
                  onValueChange={(value) => void updatePreferences({ theme: value as ThemePreference })}
                  disabled={preferenceBusy}
                >
                  <SelectTrigger className="w-[130px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="system">跟随系统</SelectItem>
                    <SelectItem value="light">浅色</SelectItem>
                    <SelectItem value="dark">深色</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium"><Bell className="size-3.5" />到期系统通知</div>
                  <div className="text-xs text-muted-foreground">主进程每 30 秒检查，每个任务与截止时间只提醒一次</div>
                </div>
                <Switch
                  checked={data.preferences.notificationsEnabled}
                  disabled={preferenceBusy}
                  onCheckedChange={(checked) => void updatePreferences({ notificationsEnabled: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">关闭窗口时隐藏到托盘</div>
                  <div className="text-xs text-muted-foreground">托盘可显示窗口、查看到期数量与退出</div>
                </div>
                <Switch
                  checked={data.preferences.closeToTray}
                  disabled={preferenceBusy}
                  onCheckedChange={(checked) => void updatePreferences({ closeToTray: checked })}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Database className="size-4 text-primary" />数据目录与备份</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="grid gap-1 rounded-lg border border-border bg-muted/20 p-3 text-xs">
                <div className="font-medium text-foreground">数据目录</div>
                <div className="break-all font-mono text-muted-foreground">{data.dataDir}</div>
                <div className="mt-2 font-medium text-foreground">数据库</div>
                <div className="break-all font-mono text-muted-foreground">{data.dbPath}</div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm">
                  <span className="font-medium">数据库备份</span>
                  <span className="ml-2 text-xs text-muted-foreground">启动迁移前与手动备份都会写入 backups/，最多保留 10 份</span>
                </div>
                <Button variant="outline" onClick={() => void backupNow()} disabled={backingUp}>
                  <HardDriveDownload />
                  {backingUp ? '备份中…' : '立即备份'}
                </Button>
              </div>
              {data.backups.length === 0 ? (
                <p className="text-xs text-muted-foreground">还没有备份。</p>
              ) : (
                <div className="grid max-h-44 gap-1 overflow-y-auto rounded-lg border border-border p-2 text-xs">
                  {data.backups.map((backup) => (
                    <div key={backup.name} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-muted/40">
                      <span className="truncate font-mono">{backup.name}</span>
                      <span className="shrink-0 text-muted-foreground">{formatDateTime(backup.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Info className="size-4 text-primary" />关于</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">简程 FlowTask</span>
                <Badge variant="default">v{data.version}</Badge>
                <span className="text-xs text-muted-foreground">本地优先的 Vibe Coding 任务调度中心</span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                不内置模型；外部 AI 通过 MCP / 本地 REST 接入。任务树、双层验收、问题闭环、头脑风暴、模板、证据、Git 关联与审计回滚全部在本机完成。旧版数据库与配置不会被读取或写入。
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">Electron</Badge>
                <Badge variant="outline">TypeScript</Badge>
                <Badge variant="outline">React</Badge>
                <Badge variant="outline">SQLite</Badge>
                <Badge variant="outline">Fastify</Badge>
                <Badge variant="outline">MCP SDK</Badge>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={rotateConfirmOpen}
        onOpenChange={setRotateConfirmOpen}
        title="轮换 API 令牌"
        description="轮换后旧令牌立即失效，所有使用旧令牌的 REST 和 MCP HTTP 客户端都会收到 401。stdio 桥会自动读取新配置。确认继续？"
        confirmLabel={rotating ? '轮换中…' : '确认轮换'}
        destructive
        disabled={rotating}
        onConfirm={() => void rotateToken()}
      />
    </div>
  )
}

function ConfigBlock({
  json,
  loading,
  onCopy
}: {
  json: string
  loading: boolean
  onCopy: () => void
}) {
  return (
    <div className="grid gap-2">
      <div className="relative">
        {loading ? (
          <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-muted/20 text-sm text-muted-foreground">
            生成配置…
          </div>
        ) : (
          <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed">{json}</pre>
        )}
        <Button
          size="sm"
          variant="outline"
          className="absolute right-2 top-2"
          onClick={onCopy}
          disabled={loading}
        >
          <Copy />
          复制
        </Button>
      </div>
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <CheckCircle2 className="size-3.5 text-emerald-600" />
        配置不写入工作区文件；仅包含连接所需信息。
      </div>
    </div>
  )
}
