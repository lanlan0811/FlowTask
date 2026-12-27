import { useState } from 'react'
import { FolderOpen, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import {
  DELIVERY_BASE_CHECKS,
  DELIVERY_CHECK_DEFINITIONS,
  DELIVERY_DEFAULT_MAX_OUTPUT_BYTES,
  DELIVERY_DEFAULT_TIMEOUT_MS,
  getDeliveryCheckDefinition,
  type DeliveryCheckKey,
  type DeliveryPolicy,
  type DeliveryProfile,
  type DeliveryRunnerCommand
} from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

interface CommandDraft {
  executable: string
  argsText: string
  cwd: string
  timeoutMs: string
  maxOutputBytes: string
}

function draftFor(command: DeliveryRunnerCommand | undefined): CommandDraft {
  return {
    executable: command?.executable ?? '',
    argsText: command?.args.join('\n') ?? '',
    cwd: command?.cwd ?? '.',
    timeoutMs: String(command?.timeoutMs ?? DELIVERY_DEFAULT_TIMEOUT_MS),
    maxOutputBytes: String(command?.maxOutputBytes ?? DELIVERY_DEFAULT_MAX_OUTPUT_BYTES)
  }
}

function defaultRequired(profile: DeliveryProfile): DeliveryCheckKey[] {
  if (profile === 'custom') return []
  return profile === 'bugfix' ? [...DELIVERY_BASE_CHECKS, 'regression_test'] : [...DELIVERY_BASE_CHECKS]
}

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function positiveInt(value: string, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

export function PolicyDialog({
  rootTaskId,
  policy,
  enforced: initialEnforced,
  onClose,
  onSaved
}: {
  rootTaskId: string
  policy: DeliveryPolicy | null
  enforced: boolean
  onClose: () => void
  onSaved: () => Promise<void> | void
}) {
  const initialProfile = policy?.profile ?? 'development'
  const [profile, setProfile] = useState<DeliveryProfile>(initialProfile)
  const [enforced, setEnforced] = useState(initialEnforced)
  const [required, setRequired] = useState<DeliveryCheckKey[]>(
    policy?.requiredChecks ?? defaultRequired(initialProfile)
  )
  const [optional, setOptional] = useState<DeliveryCheckKey[]>(policy?.optionalChecks ?? [])
  const [workspaceRoot, setWorkspaceRoot] = useState(policy?.workspaceRoot ?? '')
  const [includePaths, setIncludePaths] = useState((policy?.snapshotIncludePaths ?? []).join('\n'))
  const [excludePaths, setExcludePaths] = useState((policy?.snapshotExcludePaths ?? []).join('\n'))
  const [commands, setCommands] = useState<Record<string, CommandDraft>>(() =>
    Object.fromEntries(
      DELIVERY_CHECK_DEFINITIONS.filter((item) => item.commandBacked).map((item) => [
        item.checkKey,
        draftFor(policy?.commands.find((command) => command.checkKey === item.checkKey))
      ])
    )
  )
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const requiredSet = new Set(required)
  const optionalSet = new Set(optional)
  const locked =
    profile === 'custom'
      ? new Set<DeliveryCheckKey>()
      : new Set<DeliveryCheckKey>(defaultRequired(profile))

  function changeProfile(next: DeliveryProfile): void {
    setProfile(next)
    if (next !== 'custom') {
      const nextRequired = defaultRequired(next)
      setRequired(nextRequired)
      setOptional((previous) => previous.filter((key) => !nextRequired.includes(key)))
    }
    if (next !== 'custom') setEnforced(true)
  }

  function toggleRequired(key: DeliveryCheckKey): void {
    if (locked.has(key)) return
    setOptional((previous) => previous.filter((item) => item !== key))
    setRequired((previous) =>
      previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]
    )
  }

  function toggleOptional(key: DeliveryCheckKey): void {
    if (locked.has(key) || requiredSet.has(key)) return
    setOptional((previous) =>
      previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]
    )
  }

  function updateCommand(key: string, patch: Partial<CommandDraft>): void {
    setCommands((previous) => ({
      ...previous,
      [key]: { ...(previous[key] ?? draftFor(undefined)), ...patch }
    }))
  }

  async function pickWorkspace(): Promise<void> {
    try {
      const selected = await window.flowtask.deliveryGate.pickWorkspace()
      if (selected) setWorkspaceRoot(selected)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function pickExecutable(key: string): Promise<void> {
    try {
      const selected = await window.flowtask.deliveryGate.pickExecutable()
      if (selected) updateCommand(key, { executable: selected })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function save(): Promise<void> {
    const requiredChecks = DELIVERY_CHECK_DEFINITIONS.map((item) => item.checkKey).filter((key) =>
      requiredSet.has(key)
    )
    const optionalChecks = DELIVERY_CHECK_DEFINITIONS.map((item) => item.checkKey).filter(
      (key) => optionalSet.has(key) && !requiredSet.has(key)
    )
    const selected = new Set([...requiredChecks, ...optionalChecks])
    const commandInputs: DeliveryRunnerCommand[] = DELIVERY_CHECK_DEFINITIONS.filter(
      (item) => item.commandBacked && selected.has(item.checkKey)
    ).flatMap((item) => {
      const draft = commands[item.checkKey] ?? draftFor(undefined)
      const executable = draft.executable.trim()
      if (!executable) return []
      return [
        {
          checkKey: item.checkKey as DeliveryRunnerCommand['checkKey'],
          executable,
          args: splitLines(draft.argsText),
          cwd: draft.cwd.trim() || '.',
          timeoutMs: positiveInt(draft.timeoutMs, DELIVERY_DEFAULT_TIMEOUT_MS),
          maxOutputBytes: positiveInt(draft.maxOutputBytes, DELIVERY_DEFAULT_MAX_OUTPUT_BYTES)
        }
      ]
    })
    if (requiredChecks.length === 0) {
      toast.error('至少选择一个必检项')
      return
    }
    if (!workspaceRoot.trim()) {
      toast.error('请先选择绑定工作区')
      return
    }
    setBusy(true)
    try {
      await window.flowtask.deliveryGate.savePolicy({
        rootTaskId,
        profile,
        enforced: profile === 'custom' ? enforced : true,
        requiredChecks,
        optionalChecks,
        workspaceRoot: workspaceRoot.trim(),
        snapshotIncludePaths: splitLines(includePaths),
        snapshotExcludePaths: splitLines(excludePaths),
        commands: commandInputs
      })
      toast.success('交付门禁策略已保存，旧快照验证将按规则失效')
      // 保存已经成功，刷新缓存不应阻塞关闭对话框；自动启动与新事件可能让
      // 多次查询交错，等待 invalidateQueries 完成只会让用户误以为保存卡住。
      void onSaved()
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    if (!confirmRemove) {
      setConfirmRemove(true)
      return
    }
    setBusy(true)
    try {
      await window.flowtask.deliveryGate.removePolicy({ rootTaskId })
      toast.success('已恢复自动强制默认策略（旧验证失效，历史记录保留）')
      void onSaved()
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>门禁设置</DialogTitle>
          <DialogDescription>
            交付门禁默认自动强制，不需要手动启用或开始。这里只调整工作区、检查项与命令；外部 AI
            可通过 MCP 绑定工作区，但不能关闭门禁、修改检查项或命令，也不能替代人工审核。development /
            bugfix 保持强制，必检工程项缺少可执行命令时会进入 blocked，不会跳过。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="gate-policy-profile">工作类型</Label>
              <select
                id="gate-policy-profile"
                data-testid="gate-policy-profile"
                className="ts-select h-9 rounded-md border border-input bg-card px-3 text-sm"
                value={profile}
                onChange={(event) => changeProfile(event.target.value as DeliveryProfile)}
              >
                <option value="development">development · 功能开发</option>
                <option value="bugfix">bugfix · 缺陷修复</option>
                <option value="custom">custom · 自定义</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              {profile === 'custom' ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    data-testid="gate-enforced"
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    checked={enforced}
                    onChange={(event) => setEnforced(event.target.checked)}
                  />
                  强制启用（关闭后仅提示，不阻断 FCVM 完成）
                </label>
              ) : (
                <span className="text-sm text-muted-foreground">
                  强制启用：保存后不可由 AI 关闭，基础必检项锁定。
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="gate-workspace">绑定工作区（绝对路径）</Label>
            <div className="flex gap-2">
              <Input
                id="gate-workspace"
                data-testid="gate-workspace"
                value={workspaceRoot}
                onChange={(event) => setWorkspaceRoot(event.target.value)}
                placeholder="选择或填写项目工作区目录"
              />
              <Button type="button" variant="outline" onClick={() => void pickWorkspace()}>
                <FolderOpen className="size-4" />
                选择目录
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              快照会读取工作区内实际文件内容（Git 跟踪、未跟踪和显式 include 的产物）；只排除下方明确列出的路径。
            </p>
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <Label>检查项</Label>
              <span className="text-xs text-muted-foreground">
                已选必检 {required.length} 项 · 可选 {optional.length} 项
              </span>
            </div>
            <div className="grid max-h-[310px] gap-2 overflow-y-auto rounded-md border border-border p-3">
              {DELIVERY_CHECK_DEFINITIONS.map((definition) => {
                const checked = requiredSet.has(definition.checkKey)
                const isLocked = locked.has(definition.checkKey)
                return (
                  <div key={definition.checkKey} className="rounded-md border border-border/70 p-2">
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        data-testid={`gate-check-toggle-${definition.checkKey}`}
                        className="mt-1 size-4 accent-[var(--primary)]"
                        checked={checked}
                        disabled={isLocked}
                        onChange={() => toggleRequired(definition.checkKey)}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{definition.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {definition.checkKey} · {definition.kind}
                          {isLocked ? ' · 基础必检锁定' : ''}
                          {checked && definition.commandBacked && !commands[definition.checkKey]?.executable.trim()
                            ? ' · 未配置可执行命令（运行时将阻断）'
                            : ''}
                        </span>
                      </span>
                    </label>
                    {!isLocked ? (
                      <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          data-testid={`gate-check-optional-${definition.checkKey}`}
                          className="size-3.5 accent-[var(--primary)]"
                          checked={optionalSet.has(definition.checkKey)}
                          disabled={checked}
                          onChange={() => toggleOptional(definition.checkKey)}
                        />
                        仅记录（选检，不阻断）
                      </label>
                    ) : null}
                    {(checked || optionalSet.has(definition.checkKey)) && definition.commandBacked ? (
                      <div className="mt-3 grid gap-2 border-t border-border/60 pt-3">
                        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                          <Input
                            aria-label={`${definition.title} 可执行文件`}
                            data-testid={`gate-command-exe-${definition.checkKey}`}
                            value={commands[definition.checkKey]?.executable ?? ''}
                            onChange={(event) =>
                              updateCommand(definition.checkKey, { executable: event.target.value })
                            }
                            placeholder="可执行文件绝对路径（Windows 仅 .exe/.com）"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void pickExecutable(definition.checkKey)}
                          >
                            选择文件
                          </Button>
                        </div>
                        <Textarea
                          aria-label={`${definition.title} 参数`}
                          data-testid={`gate-command-args-${definition.checkKey}`}
                          className="min-h-14 font-mono text-xs"
                          value={commands[definition.checkKey]?.argsText ?? ''}
                          onChange={(event) =>
                            updateCommand(definition.checkKey, { argsText: event.target.value })
                          }
                          placeholder="每行一个参数，不经过 shell 解释"
                        />
                        <div className="grid gap-2 sm:grid-cols-3">
                          <Input
                            aria-label={`${definition.title} 工作目录`}
                            data-testid={`gate-command-cwd-${definition.checkKey}`}
                            value={commands[definition.checkKey]?.cwd ?? '.'}
                            onChange={(event) =>
                              updateCommand(definition.checkKey, { cwd: event.target.value })
                            }
                            placeholder="."
                          />
                          <Input
                            aria-label={`${definition.title} 超时毫秒`}
                            type="number"
                            value={commands[definition.checkKey]?.timeoutMs ?? ''}
                            onChange={(event) =>
                              updateCommand(definition.checkKey, { timeoutMs: event.target.value })
                            }
                          />
                          <Input
                            aria-label={`${definition.title} 输出上限字节`}
                            type="number"
                            value={commands[definition.checkKey]?.maxOutputBytes ?? ''}
                            onChange={(event) =>
                              updateCommand(definition.checkKey, { maxOutputBytes: event.target.value })
                            }
                          />
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          命令以 shell:false 直接执行，参数逐行原样传入；工作目录必须在绑定工作区内。
                        </p>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {optional.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                已保留的选检项：{optional.map((key) => getDeliveryCheckDefinition(key).title).join('、')}
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="gate-include-paths">额外纳入快照的路径（每行一个）</Label>
              <Textarea
                id="gate-include-paths"
                className="min-h-16 font-mono text-xs"
                value={includePaths}
                onChange={(event) => setIncludePaths(event.target.value)}
                placeholder="dist（即使被 .gitignore 忽略也纳入）"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="gate-exclude-paths">明确排除的路径（每行一个）</Label>
              <Textarea
                id="gate-exclude-paths"
                className="min-h-16 font-mono text-xs"
                value={excludePaths}
                onChange={(event) => setExcludePaths(event.target.value)}
                placeholder="logs（不参与交付快照）"
              />
            </div>
          </div>

          {confirmRemove ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              恢复自动默认会替换当前用户自定义的工作区、检查项和命令，旧 PASS
              立即失效；门禁仍然强制生效，历史记录保留。此操作只属于当前桌面用户。若本任务确实不适用门禁，请选择
              custom 并明确关闭强制。
            </div>
          ) : null}
        </div>

        <DialogFooter className={cn('justify-between gap-2 sm:justify-between')}>
          <div>
            {policy ? (
              <Button
                type="button"
                variant="ghost"
                data-testid="gate-policy-remove"
                disabled={busy}
                onClick={() => void remove()}
                className="text-destructive hover:text-destructive"
              >
                <RotateCcw className="size-4" />
                {confirmRemove ? '确认恢复自动默认' : '恢复自动默认'}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button
              type="button"
              data-testid="gate-policy-save"
              disabled={busy}
              onClick={() => void save()}
            >
              <Save className="size-4" />
              {busy ? '保存中…' : '保存门禁设置'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
