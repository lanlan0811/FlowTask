<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'

const props = defineProps<{
  visible: boolean
  version: string
  releaseNotes: string
  isCritical: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', val: boolean): void
  (e: 'action', action: 'download' | 'later' | 'skip'): void
}>()

const localVisible = ref(props.visible)

watch(() => props.visible, (val) => {
  localVisible.value = val
})

watch(localVisible, (val) => {
  emit('update:visible', val)
})

const parsedNotes = computed(() => {
  return (props.releaseNotes || '').replace(/\\n/g, '\n')
})

function handleDownload(): void {
  emit('action', 'download')
  localVisible.value = false
}

function handleLater(): void {
  emit('action', 'later')
  localVisible.value = false
}

async function handleSkip(): Promise<void> {
  try {
    await window.api.addSkippedVersion(props.version)
    ElMessage.success(`已跳过版本 v${props.version}`)
  } catch {
    ElMessage.error('跳过版本失败')
  }
  emit('action', 'skip')
  localVisible.value = false
}
</script>

<template>
  <el-dialog
    :model-value="localVisible"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    width="480px"
    top="25vh"
    class="update-prompt-dialog"
    @update:model-value="localVisible = $event"
  >
    <template #header>
      <div class="update-dialog-header">
        <span class="update-dialog-title">发现新版本 v{{ version }}</span>
        <el-tag v-if="isCritical" type="danger" effect="dark" size="small" class="critical-badge">关键更新</el-tag>
      </div>
    </template>

    <div class="update-dialog-body">
      <div v-if="isCritical" class="critical-notice">
        <el-alert
          title="此版本包含关键安全更新或重要功能修复，建议立即更新"
          type="warning"
          :closable="false"
          show-icon
        />
      </div>
      <div class="release-notes-section">
        <h4 class="notes-title">更新说明</h4>
        <div class="release-notes-content">
          <pre v-if="parsedNotes" class="notes-text">{{ parsedNotes }}</pre>
          <span v-else class="notes-empty">暂无更新说明</span>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="update-dialog-footer">
        <el-button
          v-if="!isCritical"
          text
          @click="handleSkip"
        >
          跳过此版本
        </el-button>
        <el-button @click="handleLater">
          稍后
        </el-button>
        <el-button
          type="primary"
          :autofocus="isCritical"
          @click="handleDownload"
        >
          立即更新
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.update-dialog-header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.update-dialog-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
}

.critical-badge {
  font-weight: 600;
}

.update-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.critical-notice {
  margin-bottom: 4px;
}

.release-notes-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.notes-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.release-notes-content {
  background-color: var(--hover-bg);
  border-radius: 6px;
  padding: 12px 16px;
  max-height: 240px;
  overflow-y: auto;
}

.notes-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
}

.notes-empty {
  font-size: 13px;
  color: var(--text-secondary);
}

.update-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
