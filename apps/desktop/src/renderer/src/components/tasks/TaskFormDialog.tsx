import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { Controller, useFieldArray, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Task, TaskPriority } from '@flowtask/contracts'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { TASK_PRIORITY_LABEL } from '@/lib/labels'
import { errorMessage, fromLocalInputValue, toLocalInputValue } from '@/lib/format'

const criterionSchema = z.object({
  content: z.string().trim().min(1, '验收标准不能为空').max(4000),
  requireManualReview: z.boolean()
})

const taskSchema = z.object({
  title: z.string().trim().min(1, '请输入任务标题').max(500),
  description: z.string().max(20000),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  dueAt: z.string(),
  blockDeep: z.boolean(),
  tags: z.string(),
  criteria: z.array(criterionSchema).max(100)
})

type TaskFormValues = z.infer<typeof taskSchema>

export function TaskFormDialog({
  open,
  onOpenChange,
  mode,
  parentId,
  task,
  onCreated
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'edit'
  parentId?: string | null
  task?: Task
  onCreated?: (task: Task) => void
}) {
  const queryClient = useQueryClient()
  const form = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema) as never,
    defaultValues: {
      title: '',
      description: '',
      priority: 'medium',
      dueAt: '',
      blockDeep: false,
      tags: '',
      criteria: []
    }
  })
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'criteria' })

  useEffect(() => {
    if (!open) return
    form.reset({
      title: task?.title ?? '',
      description: task?.description ?? '',
      priority: task?.priority ?? 'medium',
      dueAt: toLocalInputValue(task?.dueAt),
      blockDeep: task?.blockDeep ?? false,
      tags: task?.tags.join(', ') ?? '',
      criteria: []
    })
  }, [open, task?.id, form])

  const saving = form.formState.isSubmitting

  const submit = form.handleSubmit(async (values) => {
    try {
      const tags = values.tags
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
      let savedTask: Task
      if (mode === 'create') {
        savedTask = await window.flowtask.tasks.create({
          title: values.title,
          description: values.description,
          priority: values.priority,
          dueAt: fromLocalInputValue(values.dueAt),
          blockDeep: values.blockDeep,
          tags,
          parentId: parentId ?? null,
          acceptanceCriteria: values.criteria.map((criterion) => ({
            content: criterion.content,
            requireManualReview: criterion.requireManualReview
          }))
        })
        toast.success('任务已创建')
      } else if (task) {
        savedTask = await window.flowtask.tasks.update({
          taskId: task.id,
          title: values.title,
          description: values.description,
          priority: values.priority,
          dueAt: fromLocalInputValue(values.dueAt),
          blockDeep: values.blockDeep,
          tags
        })
        toast.success('任务已更新')
      } else {
        throw new Error('缺少要编辑的任务')
      }
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      onOpenChange(false)
      onCreated?.(savedTask)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{mode === 'create' ? (parentId ? '新建子任务' : '新建根任务') : '编辑任务'}</DialogTitle>
          <DialogDescription>
            {mode === 'create'
              ? '任务创建后进入待办状态。验收标准会随任务一起写入审计。'
              : '修改标题、描述、优先级、截止时间、标签和 blockDeep 会写入操作日志。'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="task-title">标题</Label>
            <Input id="task-title" autoFocus placeholder="例如：实现任务树拖拽排序" {...form.register('title')} />
            {form.formState.errors.title ? (
              <p className="text-xs text-destructive">{form.formState.errors.title.message}</p>
            ) : null}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="task-description">描述</Label>
            <Textarea
              id="task-description"
              rows={4}
              placeholder="补充背景、约束或可参考的文件（支持 Markdown）"
              {...form.register('description')}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>优先级</Label>
              <Controller
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={(value) => field.onChange(value as TaskPriority)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['low', 'medium', 'high', 'urgent'] as const).map((priority) => (
                        <SelectItem key={priority} value={priority}>
                          {TASK_PRIORITY_LABEL[priority]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="task-due">截止时间</Label>
              <Input id="task-due" type="datetime-local" {...form.register('dueAt')} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="task-tags">标签</Label>
            <Input id="task-tags" placeholder="以逗号分隔，例如：前端, 验收" {...form.register('tags')} />
          </div>
          <label className="flex items-start gap-3 rounded-lg border border-border bg-muted/30 p-3">
            <Controller
              control={form.control}
              name="blockDeep"
              render={({ field }) => (
                <Checkbox checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
              )}
            />
            <span>
              <span className="block text-sm font-medium">阻塞深入（blockDeep）</span>
              <span className="block text-xs leading-relaxed text-muted-foreground">
                先完成当前任务自身，再进入子任务；当前任务未完成时不会调度子树。
              </span>
            </span>
          </label>

          {mode === 'create' ? (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>验收标准</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => append({ content: '', requireManualReview: false })}
                >
                  <Plus />
                  添加标准
                </Button>
              </div>
              {fields.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                  暂无验收标准。任务级验收通过时可没有验收标准，但仍需处理完全部未解决问题。
                </p>
              ) : (
                <div className="grid gap-2">
                  {fields.map((field, index) => (
                    <div key={field.id} className="flex items-start gap-2 rounded-lg border border-border p-2">
                      <div className="flex-1">
                        <Input
                          placeholder={`验收标准 ${index + 1}`}
                          {...form.register(`criteria.${index}.content`)}
                        />
                        {form.formState.errors.criteria?.[index]?.content ? (
                          <p className="mt-1 text-xs text-destructive">
                            {form.formState.errors.criteria[index]?.content?.message}
                          </p>
                        ) : null}
                        <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                          <Controller
                            control={form.control}
                            name={`criteria.${index}.requireManualReview`}
                            render={({ field: manualField }) => (
                              <Checkbox
                                checked={manualField.value}
                                onCheckedChange={(checked) => manualField.onChange(checked === true)}
                              />
                            )}
                          />
                          需要人工复核（外部 AI 不能直接标记通过）
                        </label>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => remove(index)}
                        aria-label="删除验收标准"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? '保存中…' : mode === 'create' ? '创建任务' : '保存修改'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
