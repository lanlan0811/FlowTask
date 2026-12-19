import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BookOpen, CheckCircle2, Copy, PlugZap, Settings2, Zap } from 'lucide-react'
import { toast } from 'sonner'
import type { McpTransport } from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { AgentPickerDialog } from '@/components/mcp/AgentPickerDialog'
import { useSettings } from '@/hooks/useSettings'
import { copyText, errorMessage } from '@/lib/format'

export function McpConfigPage() {
  const settings = useSettings()
  const [mcpTransport, setMcpTransport] = useState<McpTransport>('stdio')
  const [agentPickerOpen, setAgentPickerOpen] = useState(false)
  const [skillPickerOpen, setSkillPickerOpen] = useState(false)

  const mcpConfig = useQuery({
    queryKey: ['settings', 'mcpConfig', mcpTransport],
    queryFn: () => window.flowtask.settings.mcpConfig({ transport: mcpTransport }),
    enabled: Boolean(settings.data)
  })

  if (settings.isLoading) {
    return (
      <div className="p-6">
        <LoadingState label="加载 MCP 配置…" />
      </div>
    )
  }
  if (settings.isError || !settings.data) {
    return (
      <div className="p-6">
        <ErrorState
          message={settings.error ? errorMessage(settings.error) : 'MCP 配置加载失败'}
          onRetry={() => void settings.refetch()}
        />
      </div>
    )
  }

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text)
    if (ok) toast.success(`${label}已复制`)
    else toast.error('复制失败，请手动选择文本复制')
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="grid gap-5">
        <PageHeader
          eyebrow="EXTERNAL ACCESS"
          title="MCP 配置"
          description="将外部 IDE 与 AI 客户端接入本地 FlowTask MCP 服务，并安装 Skill 让 AI 知道如何调用。复制配置不会写入文件；一键配置会写入所选 Agent 的全局配置，不会写入工作区文件。"
        />

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <PlugZap className="size-4 text-primary" />
              MCP 接入配置
            </CardTitle>
            <Button
              size="sm"
              data-testid="mcp-one-click"
              onClick={() => setAgentPickerOpen(true)}
            >
              <Zap />
              一键配置
            </Button>
          </CardHeader>
          <CardContent className="grid gap-3">
            <p className="text-xs leading-relaxed text-muted-foreground">
              内置 MCP 服务固定提供 7 个粗粒度工具；stdio 配置以 Electron 可执行文件启动单文件桥接脚本，桥进程通过{' '}
              <code className="rounded bg-muted px-1">FLOWTASK_DATA_DIR</code> 读取配置，不携带令牌。
              一键配置会按当前选中的传输方式，写入 Agent 的全局配置并保留其已有配置。
            </p>
            <Tabs
              value={mcpTransport}
              onValueChange={(value) => setMcpTransport(value as McpTransport)}
            >
              <TabsList className="w-fit">
                <TabsTrigger value="stdio">stdio 配置</TabsTrigger>
                <TabsTrigger value="http">Streamable HTTP 配置</TabsTrigger>
              </TabsList>
              <TabsContent value="stdio" className="mt-3 grid gap-2">
                <p className="text-xs text-muted-foreground">
                  无需填写令牌。适合 Cursor、Trae 等支持 command/args/env 的 MCP 客户端。
                </p>
                <ConfigBlock
                  json={mcpConfig.data?.json ?? ''}
                  loading={mcpConfig.isLoading}
                  onCopy={() => void copy(mcpConfig.data?.json ?? '', 'stdio 配置')}
                />
              </TabsContent>
              <TabsContent value="http" className="mt-3 grid gap-2">
                <p className="text-xs text-muted-foreground">
                  使用 Streamable HTTP 传输，请求头携带当前令牌。令牌轮换或端口变更后需要重新复制。
                </p>
                <ConfigBlock
                  json={mcpConfig.data?.json ?? ''}
                  loading={mcpConfig.isLoading}
                  onCopy={() => void copy(mcpConfig.data?.json ?? '', 'HTTP 配置')}
                />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="size-4 text-primary" />
              AI 使用 Skill
            </CardTitle>
            <Button
              size="sm"
              variant="outline"
              data-testid="agent-skill-install"
              onClick={() => setSkillPickerOpen(true)}
            >
              <Zap />
              一键安装 Skill
            </Button>
          </CardHeader>
          <CardContent className="grid gap-3">
            <p className="text-xs leading-relaxed text-muted-foreground">
              MCP 提供工具，但 AI 还需要 Skill 才知道何时领取任务、更新状态、记录证据、提交验收和处理问题。
              两个步骤相互独立；之前已完成 MCP 一键配置的 Agent，直接安装 Skill 即可。
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              FlowTask 的 <code className="rounded bg-muted px-1">flowtask</code> Skill
              会写入所选 Agent 的全局 skills 目录。安装后请新开对话；如果 Agent 没有显示
              Skill，请完全退出并重启该 Agent。
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            API 令牌与本地服务端口在设置中管理；旋转令牌或修改端口后，请回到这里重新复制或一键更新对应配置。
          </p>
          <Button asChild variant="outline" size="sm">
            <Link to="/settings">
              <Settings2 />
              前往设置
            </Link>
          </Button>
        </div>
      </div>
      <AgentPickerDialog
        open={agentPickerOpen}
        onOpenChange={setAgentPickerOpen}
        transport={mcpTransport}
      />
      <AgentPickerDialog
        open={skillPickerOpen}
        onOpenChange={setSkillPickerOpen}
        mode="skill"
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
          <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-background text-sm text-muted-foreground">
            生成配置…
          </div>
        ) : (
          <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-secondary-foreground">
            {json}
          </pre>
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
        <CheckCircle2 className="size-3.5 text-success" />
        复制不会写入任何文件；一键配置写入所选 Agent 的全局配置。
      </div>
    </div>
  )
}
