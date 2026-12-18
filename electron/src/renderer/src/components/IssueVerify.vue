<script setup lang="ts">
import { ref, reactive, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { Check, Close } from '@element-plus/icons-vue'
import {
  verifyIssue,
  type Issue,
  type IssueAcceptanceMode
} from '@/api/issue'

const props = defineProps<{
  issue: Issue
}>()

const emit = defineEmits<{
  (e: 'verified', issue: Issue): void
  (e: 'cancel'): void
}>()

// 是否核心问题（强制人工验收）
const isCoreIssue = computed(
  () => props.issue.severity === 'fatal' || props.issue.severity === 'serious'
)

// 表单数据
const form = reactive({
  passed: true,
  notes: '',
  mode: (isCoreIssue.value ? 'user_manual' : 'ai_self') as IssueAcceptanceMode,
  contextAppend: ''
})

const submitting = ref(false)

// 可选验收模式
const modeOptions = computed(() => {
  const options: Array<{ label: string; value: IssueAcceptanceMode }> = [
    { label: 'AI 自验（高效模式）', value: 'ai_self' },
    { label: '用户抽查', value: 'user_spot' }
  ]
  // 核心问题强制人工验收，且不可切换
  if (isCoreIssue.value) {
    return [{ label: '人工验收（可信模式，核心问题强制）', value: 'user_manual' }]
  }
  options.push({ label: '人工验收（可信模式）', value: 'user_manual' })
  return options
})

// 提交验收
async function handleSubmit() {
  if (!form.passed && !form.contextAppend) {
    ElMessage.warning('验收未通过时需要补充上下文信息')
    return
  }

  submitting.value = true
  try {
    const updated = await verifyIssue(props.issue.id, {
      passed: form.passed,
      notes: form.notes,
      mode: form.mode,
      contextAppend: form.passed ? undefined : form.contextAppend
    })
    ElMessage.success(form.passed ? '验收通过' : '验收未通过，已回退到修复中')
    emit('verified', updated)
  } catch (err) {
    ElMessage.error(`验收提交失败: ${(err as Error).message}`)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="issue-verify">
    <div class="verify-header">
      <h4>验收操作</h4>
      <div class="issue-info">
        <span class="issue-title">{{ issue.title }}</span>
      </div>
    </div>

    <!-- 验收标准展示 -->
    <el-alert type="info" :closable="false" show-icon style="margin-bottom: 16px">
      <template #title>验收标准</template>
      <div class="criteria-text">{{ issue.acceptanceCriteria }}</div>
    </el-alert>

    <!-- 核心问题提示 -->
    <el-alert
      v-if="isCoreIssue"
      title="核心问题（致命/严重级别）必须使用人工验收模式"
      type="warning"
      :closable="false"
      show-icon
      style="margin-bottom: 16px"
    />

    <el-form :model="form" label-width="100px" label-position="top">
      <el-form-item label="验收结果">
        <el-radio-group v-model="form.passed">
          <el-radio :value="true">
            <el-icon color="#67c23a"><Check /></el-icon>
            通过
          </el-radio>
          <el-radio :value="false">
            <el-icon color="#f56c6c"><Close /></el-icon>
            未通过
          </el-radio>
        </el-radio-group>
      </el-form-item>

      <el-form-item label="验收模式">
        <el-select v-model="form.mode" :disabled="isCoreIssue" style="width: 100%">
          <el-option
            v-for="opt in modeOptions"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="验收说明">
        <el-input
          v-model="form.notes"
          type="textarea"
          :rows="3"
          placeholder="请输入验收说明（可选）"
        />
      </el-form-item>

      <!-- 未通过时补充上下文 -->
      <el-form-item v-if="!form.passed" label="补充上下文">
        <el-input
          v-model="form.contextAppend"
          type="textarea"
          :rows="4"
          placeholder="请描述修复失败的具体原因和需要补充的上下文信息，将追加到问题的修复历史中"
        />
        <div class="form-tip">
          未通过验收时，问题状态将回退到「修复中」，并自动追加此上下文到修复历史
        </div>
      </el-form-item>
    </el-form>

    <div class="action-bar">
      <el-button @click="emit('cancel')">取消</el-button>
      <el-button
        type="primary"
        :loading="submitting"
        :icon="form.passed ? Check : Close"
        @click="handleSubmit"
      >
        {{ form.passed ? '确认通过' : '确认未通过' }}
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.issue-verify {
  padding: 8px;
}

.verify-header {
  margin-bottom: 16px;
}

.verify-header h4 {
  margin: 0 0 8px 0;
  font-size: 16px;
}

.issue-info {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.issue-title {
  font-weight: 500;
}

.criteria-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
}

.form-tip {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}

.action-bar {
  margin-top: 16px;
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
</style>
