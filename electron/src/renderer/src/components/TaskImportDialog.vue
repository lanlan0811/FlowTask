<script setup lang="ts">
import { ref, computed } from 'vue'
import { Upload, Document, Check } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { importProject } from '@/api/task'
import type { ExportedProjectData } from '@/api/task'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'imported'): void
}>()

// 选中的文件名
const fileName = ref('')
// 文件内容文本（用于预览）
const fileContent = ref('')
// 解析后的数据
const parsedData = ref<ExportedProjectData | null>(null)
// 解析错误信息
const parseError = ref('')
// 导入中状态
const importing = ref(false)

// 是否可导入（数据已解析且无错误）
const canImport = computed(() => parsedData.value !== null && parseError.value === '' && !importing.value)

// 项目基本信息预览
const projectInfo = computed(() => {
  if (!parsedData.value?.project) return null
  const project = parsedData.value.project
  // 统计任务总数和验收标准总数
  let taskCount = 0
  let criteriaCount = 0
  const countRecursive = (node: typeof project) => {
    taskCount++
    criteriaCount += node.acceptanceCriteriaList?.length || 0
    if (node.children) {
      node.children.forEach(countRecursive)
    }
  }
  countRecursive(project)
  return {
    title: project.title,
    version: parsedData.value.version,
    exportedAt: parsedData.value.exportedAt,
    taskCount,
    criteriaCount
  }
})

// 关闭弹窗
function handleClose(): void {
  emit('update:modelValue', false)
}

// 重置状态
function resetState(): void {
  fileName.value = ''
  fileContent.value = ''
  parsedData.value = null
  parseError.value = ''
  importing.value = false
}

// 弹窗关闭动画结束时重置状态
function onClosed(): void {
  resetState()
}

// 处理文件选择（el-upload on-change 回调）
function handleUploadChange(file: { raw: File }): void {
  handleFileChange(file.raw)
}

// 处理文件选择
async function handleFileChange(file: File): Promise<void> {
  resetState()
  fileName.value = file.name

  // 校验文件类型
  if (!file.name.toLowerCase().endsWith('.json')) {
    parseError.value = '请选择 JSON 格式的文件'
    return
  }

  try {
    const text = await file.text()
    fileContent.value = text
    parseFileContent(text)
  } catch (err) {
    parseError.value = `文件读取失败：${err instanceof Error ? err.message : '未知错误'}`
  }
}

// 解析文件内容
function parseFileContent(text: string): void {
  parseError.value = ''
  parsedData.value = null

  if (!text.trim()) {
    parseError.value = '文件内容为空'
    return
  }

  try {
    const data = JSON.parse(text)
    // 基本校验：顶层结构
    if (!data || typeof data !== 'object') {
      parseError.value = 'JSON 格式错误：根节点必须为对象'
      return
    }
    if (!data.project || typeof data.project !== 'object') {
      parseError.value = 'JSON 格式错误：缺少 project 字段或字段类型不正确'
      return
    }
    if (!data.project.title || typeof data.project.title !== 'string') {
      parseError.value = 'JSON 格式错误：项目标题（title）不能为空'
      return
    }

    parsedData.value = data as ExportedProjectData
  } catch (err) {
    parseError.value = `JSON 解析失败：${err instanceof Error ? err.message : '格式错误'}`
  }
}

// 执行导入
async function handleImport(): Promise<void> {
  if (!parsedData.value || !canImport.value) return

  importing.value = true
  try {
    const result = await importProject(parsedData.value)
    ElMessage.success(`导入成功：新增 ${result.taskCount} 个任务`)
    emit('imported')
    handleClose()
  } catch (err) {
    const msg = err instanceof Error ? err.message : '未知错误'
    ElMessage.error(`导入失败：${msg}`)
  } finally {
    importing.value = false
  }
}

// 格式化 JSON 预览（限制长度避免卡顿）
const formattedPreview = computed(() => {
  if (!fileContent.value) return ''
  // 超过 5000 字符时截断
  if (fileContent.value.length > 5000) {
    return fileContent.value.slice(0, 5000) + '\n\n... (内容已截断，仅显示前 5000 字符)'
  }
  try {
    return JSON.stringify(JSON.parse(fileContent.value), null, 2)
  } catch {
    return fileContent.value
  }
})
</script>

<template>
  <el-dialog
    :model-value="props.modelValue"
    title="导入项目"
    width="640px"
    :close-on-click-modal="false"
    @update:model-value="handleClose"
    @closed="onClosed"
  >
    <div class="import-dialog-content">
      <!-- 文件选择区域 -->
      <div class="file-section">
        <el-upload
          :auto-upload="false"
          :show-file-list="false"
          accept=".json"
          :on-change="handleUploadChange"
        >
          <el-button type="primary" :icon="Upload">
            选择 JSON 文件
          </el-button>
        </el-upload>
        <span v-if="fileName" class="file-name">
          <el-icon><Document /></el-icon>
          {{ fileName }}
        </span>
      </div>

      <!-- 解析错误提示 -->
      <el-alert
        v-if="parseError"
        :title="parseError"
        type="error"
        :closable="false"
        show-icon
        class="error-alert"
      />

      <!-- 项目信息预览 -->
      <div v-if="projectInfo" class="project-info">
        <div class="info-header">
          <el-icon color="#67c23a" :size="18"><Check /></el-icon>
          <span class="info-title">数据校验通过</span>
        </div>
        <div class="info-grid">
          <div class="info-item">
            <span class="info-label">项目标题</span>
            <span class="info-value">{{ projectInfo.title }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">版本</span>
            <span class="info-value">{{ projectInfo.version }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">导出时间</span>
            <span class="info-value">{{ new Date(projectInfo.exportedAt).toLocaleString('zh-CN') }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">任务总数</span>
            <span class="info-value">{{ projectInfo.taskCount }} 个</span>
          </div>
          <div class="info-item">
            <span class="info-label">验收标准</span>
            <span class="info-value">{{ projectInfo.criteriaCount }} 条</span>
          </div>
        </div>
      </div>

      <!-- JSON 内容预览 -->
      <div v-if="fileContent" class="preview-section">
        <div class="preview-header">
          <span class="preview-title">内容预览</span>
          <span class="preview-hint">（仅显示前 5000 字符）</span>
        </div>
        <pre class="preview-content">{{ formattedPreview }}</pre>
      </div>

      <!-- 空状态提示 -->
      <div v-if="!fileContent && !parseError" class="empty-hint">
        <el-icon :size="32" color="#909399"><Upload /></el-icon>
        <p>请选择导出的 JSON 文件</p>
        <p class="empty-sub-hint">导入后将以增量方式追加为新项目，不影响已有数据</p>
      </div>
    </div>

    <template #footer>
      <el-button @click="handleClose">取消</el-button>
      <el-button
        type="primary"
        :loading="importing"
        :disabled="!canImport"
        @click="handleImport"
      >
        {{ importing ? '导入中...' : '确认导入' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.import-dialog-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.file-section {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.file-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--text-primary);
}

.error-alert {
  margin: 0;
}

.project-info {
  background-color: var(--hover-bg, rgba(64, 158, 255, 0.04));
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 12px 16px;
}

.info-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.info-title {
  font-size: 14px;
  font-weight: 600;
  color: #67c23a;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px 16px;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.info-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.info-value {
  font-size: 13px;
  color: var(--text-primary);
  word-break: break-word;
}

.preview-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.preview-header {
  display: flex;
  align-items: center;
  gap: 4px;
}

.preview-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.preview-hint {
  font-size: 12px;
  color: var(--text-secondary);
}

.preview-content {
  max-height: 240px;
  overflow-y: auto;
  background-color: var(--hover-bg, #f5f7fa);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-primary);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.empty-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-hint p {
  margin: 0;
  font-size: 13px;
}

.empty-sub-hint {
  font-size: 12px !important;
  color: var(--text-secondary);
}
</style>
