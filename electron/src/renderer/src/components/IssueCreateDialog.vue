<script setup lang="ts">
import { ref, reactive, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  createIssue,
  updateIssue,
  type Issue,
  type IssueSeverity,
  type IssueAcceptanceMode
} from '@/api/issue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    taskId: string
    /** 对话框模式：create 新建 / edit 编辑 */
    mode?: 'create' | 'edit'
    /** 编辑模式下传入的问题对象 */
    editingIssue?: Issue | null
  }>(),
  {
    mode: 'create',
    editingIssue: null
  }
)

const emit = defineEmits<{
  (e: 'update:visible', val: boolean): void
  (e: 'created'): void
  (e: 'updated'): void
}>()

const form = reactive({
  title: '',
  description: '',
  severity: 'normal' as IssueSeverity,
  acceptanceCriteria: '',
  acceptanceMode: 'ai_self' as IssueAcceptanceMode
})

const submitting = ref(false)

// 重置表单
function resetForm() {
  form.title = ''
  form.description = ''
  form.severity = 'normal'
  form.acceptanceCriteria = ''
  form.acceptanceMode = 'ai_self'
}

// 用问题数据填充表单
function fillForm(issue: Issue) {
  form.title = issue.title
  form.description = issue.description
  form.severity = issue.severity
  form.acceptanceCriteria = issue.acceptanceCriteria
  form.acceptanceMode = issue.acceptanceMode
}

watch(
  () => props.visible,
  (val) => {
    if (val) {
      if (props.mode === 'edit' && props.editingIssue) {
        fillForm(props.editingIssue)
      } else {
        resetForm()
      }
    }
  }
)

// 严重级别选项
const severityOptions = [
  { label: '致命（阻断核心流程）', value: 'fatal' },
  { label: '严重（影响核心功能）', value: 'serious' },
  { label: '一般（影响次要功能）', value: 'normal' },
  { label: '建议（改进性建议）', value: 'suggestion' }
]

// 验收模式选项
const modeOptions = [
  { label: 'AI 自验（高效模式）', value: 'ai_self' },
  { label: '用户抽查', value: 'user_spot' },
  { label: '人工验收（可信模式）', value: 'user_manual' }
]

// 提交创建/编辑
async function handleSubmit() {
  if (!form.title.trim()) {
    ElMessage.warning('请输入问题标题')
    return
  }
  if (!form.acceptanceCriteria.trim()) {
    ElMessage.warning('请输入验收标准')
    return
  }

  submitting.value = true
  try {
    if (props.mode === 'edit' && props.editingIssue) {
      await updateIssue(props.editingIssue.id, {
        title: form.title,
        description: form.description,
        severity: form.severity,
        acceptanceCriteria: form.acceptanceCriteria
      })
      ElMessage.success('问题已更新')
      emit('update:visible', false)
      emit('updated')
    } else {
      await createIssue({
        taskId: props.taskId,
        title: form.title,
        description: form.description,
        severity: form.severity,
        acceptanceCriteria: form.acceptanceCriteria,
        acceptanceMode: form.acceptanceMode
      })
      ElMessage.success('问题已创建')
      emit('update:visible', false)
      emit('created')
    }
  } catch (err) {
    ElMessage.error(`${props.mode === 'edit' ? '更新' : '创建'}失败: ${(err as Error).message}`)
  } finally {
    submitting.value = false
  }
}

function handleClose() {
  emit('update:visible', false)
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="mode === 'edit' ? '编辑问题' : '新建问题'"
    width="600px"
    @update:model-value="handleClose"
  >
    <el-form :model="form" label-width="100px" label-position="right">
      <el-form-item label="问题标题" required>
        <el-input v-model="form.title" placeholder="请输入问题简要描述" />
      </el-form-item>

      <el-form-item label="严重级别">
        <el-select v-model="form.severity" style="width: 100%">
          <el-option
            v-for="opt in severityOptions"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="详细描述">
        <el-input
          v-model="form.description"
          type="textarea"
          :rows="4"
          placeholder="请输入问题的完整上下文"
        />
      </el-form-item>

      <el-form-item label="验收标准" required>
        <el-input
          v-model="form.acceptanceCriteria"
          type="textarea"
          :rows="3"
          placeholder="判定修复是否成功的具体条件"
        />
      </el-form-item>

      <el-form-item v-if="mode === 'create'" label="验收模式">
        <el-select v-model="form.acceptanceMode" style="width: 100%">
          <el-option
            v-for="opt in modeOptions"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
        <div class="form-tip">
          致命/严重级别问题将在验收时强制使用人工验收模式
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="handleClose">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="handleSubmit">
        {{ mode === 'edit' ? '保存' : '创建' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.form-tip {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
</style>
