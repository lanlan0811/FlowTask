<script setup lang="ts">
import { ref, reactive, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { type Task, type AcceptanceCriterionInput } from '@/api/task'
import { useTaskStore } from '@/stores/task'
import { Plus, Delete, MagicStick } from '@element-plus/icons-vue'

const props = defineProps<{
  modelValue: boolean
  parentId?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'created', task: Task): void
}>()

const store = useTaskStore()
const router = useRouter()
const submitting = ref(false)

// 是否为顶层任务（项目级）
const isProjectLevel = computed(() => !props.parentId)

const form = reactive({
  title: '',
  description: '',
  priority: 'medium',
  endTime: '' as string,
  acceptanceCriteria: [] as AcceptanceCriterionInput[]
})

const priorityOptions = [
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '紧急', value: 'urgent' }
]

const dialogVisible = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val)
})

onMounted(async () => {
})

function resetForm() {
  form.title = ''
  form.description = ''
  form.priority = 'medium'
  form.endTime = ''
  form.acceptanceCriteria = []
}

/** 新增一条验收标准 */
function addAcceptanceCriterion() {
  form.acceptanceCriteria.push({ content: '', status: 'pending' })
}

/** 删除指定索引的验收标准 */
function removeAcceptanceCriterion(index: number) {
  form.acceptanceCriteria.splice(index, 1)
}

async function handleSubmit() {
  if (!form.title.trim()) return
  submitting.value = true
  try {
    const validCriteria = form.acceptanceCriteria.filter((c) => c.content.trim())
    const data: Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] } = {
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      priority: form.priority,
      endTime: form.endTime || undefined,
      parentId: props.parentId || undefined,
      status: 'pending',
      progress: 0
    }
    if (validCriteria.length > 0) {
      data.acceptanceCriteria = validCriteria.map((c) => ({
        content: c.content.trim(),
        status: c.status || 'pending',
        notes: c.notes || null
      }))
    }
    const created = await store.addTask(data)
    emit('created', created)
    dialogVisible.value = false
    resetForm()
  } catch (e) {
    console.error('创建任务失败:', e)
  } finally {
    submitting.value = false
  }
}

function handleClose() {
  dialogVisible.value = false
  resetForm()
}

// 先头脑风暴再创建（项目级入口）
function handleBrainstormFirst() {
  const title = form.title.trim()
  // 关闭对话框
  dialogVisible.value = false
  // 跳转到头脑风暴页面，携带已填写的标题和描述
  router.push({
    path: '/brainstorm',
    query: {
      source: 'project',
      title: title,
      description: form.description.trim()
    }
  })
  resetForm()
}
</script>

<template>
  <el-dialog
    v-model="dialogVisible"
    :title="parentId ? '新建子任务' : '新建任务'"
    width="520px"
    :close-on-click-modal="false"
    @close="handleClose"
  >
    <el-form label-position="top" @submit.prevent="handleSubmit">
      <el-form-item label="标题" required>
        <el-input v-model="form.title" placeholder="请输入任务标题" maxlength="100" />
      </el-form-item>

      <el-form-item label="描述">
        <el-input
          v-model="form.description"
          type="textarea"
          placeholder="请输入任务描述（可选）"
          :rows="3"
        />
      </el-form-item>

      <div class="form-row">
        <el-form-item label="优先级" class="form-row-item">
          <el-select v-model="form.priority" placeholder="选择优先级">
            <el-option
              v-for="opt in priorityOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="截止时间" class="form-row-item">
          <el-date-picker
            v-model="form.endTime"
            type="datetime"
            placeholder="选择截止时间"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
          />
        </el-form-item>
      </div>

      <!-- 验收标准动态列表 -->
      <el-form-item label="验收标准">
        <div class="acceptance-list">
          <div
            v-for="(criterion, index) in form.acceptanceCriteria"
            :key="index"
            class="acceptance-item"
          >
            <el-input
              v-model="criterion.content"
              placeholder="输入验收标准内容"
              type="textarea"
              :autosize="{ minRows: 1, maxRows: 3 }"
            />
            <el-button
              :icon="Delete"
              text
              type="danger"
              @click="removeAcceptanceCriterion(index)"
            />
          </div>
          <el-button
            :icon="Plus"
            text
            type="primary"
            @click="addAcceptanceCriterion"
          >
            添加验收标准
          </el-button>
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="handleClose">取消</el-button>
      <el-button
        v-if="isProjectLevel"
        :icon="MagicStick"
        @click="handleBrainstormFirst"
      >
        先头脑风暴再创建
      </el-button>
      <el-button type="primary" :loading="submitting" @click="handleSubmit">
        创建
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.form-row {
  display: flex;
  gap: 16px;
}

.form-row-item {
  flex: 1;
}

.form-row-item :deep(.el-select),
.form-row-item :deep(.el-date-editor) {
  width: 100%;
}

:deep(.el-form-item__label) {
  font-size: 13px;
  color: var(--text-secondary);
}

/* 验收标准列表 */
.acceptance-list {
  width: 100%;
}

.acceptance-item {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  margin-bottom: 8px;
}

.acceptance-item .el-input {
  flex: 1;
}
</style>
