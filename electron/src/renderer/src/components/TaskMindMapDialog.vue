<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import MindElixir from 'mind-elixir'
import type { MindElixirInstance, NodeObj, MindElixirData } from 'mind-elixir'
import 'mind-elixir/style.css'
import { fetchTaskTree, type Task } from '@/api/task'

const props = defineProps<{
  modelValue: boolean
  taskId: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const visible = ref(props.modelValue)
const loading = ref(false)
const mindMapContainer = ref<HTMLDivElement>()
const headerTitle = ref('')

let mindInstance: MindElixirInstance | null = null

watch(
  () => props.modelValue,
  (val) => {
    visible.value = val
    if (val && props.taskId) {
      nextTick(() => initMindMap())
    } else if (!val) {
      destroyMindMap()
    }
  }
)

watch(visible, (val) => {
  emit('update:modelValue', val)
})

// 状态映射
const statusMap: Record<string, { label: string; color: string }> = {
  pending: { label: '待开始', color: '#909399' },
  in_progress: { label: '进行中', color: '#409eff' },
  completed: { label: '已完成', color: '#67c23a' },
  cancelled: { label: '已取消', color: '#f56c6c' }
}

// 将 Task 树转换为 MindElixir NodeObj 数据结构
function taskToNodeObj(task: Task): NodeObj {
  const statusInfo = statusMap[task.status] || statusMap.pending
  const progressText = `${task.progress || 0}%`
  const node: NodeObj = {
    topic: task.title || '(未命名任务)',
    id: task.id,
    expanded: true,
    tags: [statusInfo.label, progressText],
    style: {
      color: statusInfo.color
    }
  }
  if (task.children && task.children.length > 0) {
    node.children = task.children.map((child) => taskToNodeObj(child))
  }
  return node
}

async function initMindMap() {
  if (!mindMapContainer.value || !props.taskId) return

  loading.value = true
  destroyMindMap()

  try {
    // 获取完整任务树（递归所有层级）
    const taskTree = await fetchTaskTree(props.taskId)
    headerTitle.value = taskTree.title || '任务思维导图'

    if (!mindMapContainer.value) return

    // 初始化 MindElixir
    mindInstance = new MindElixir({
      el: mindMapContainer.value,
      direction: MindElixir.LEFT,
      toolBar: true,
      keypress: true,
      overflowHidden: false,
      contextMenu: false,
      editable: false
    })

    // MindElixir 5.x 数据结构：{ nodeData: NodeObj }
    const data: MindElixirData = {
      nodeData: taskToNodeObj(taskTree)
    }
    mindInstance.init(data)
  } catch (e: unknown) {
    ElMessage.error('加载思维导图失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    loading.value = false
  }
}

function destroyMindMap() {
  if (mindInstance) {
    try {
      mindInstance.destroy()
    } catch {
      // 忽略销毁异常
    }
    mindInstance = null
  }
}

function handleClose() {
  visible.value = false
  destroyMindMap()
}

onBeforeUnmount(() => {
  destroyMindMap()
})
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="headerTitle ? `思维导图 - ${headerTitle}` : '任务思维导图'"
    width="85%"
    top="5vh"
    destroy-on-close
    align-center
    @close="handleClose"
  >
    <div class="mind-map-wrapper">
      <div v-if="loading" class="mind-map-loading">
        <el-icon class="is-loading" :size="32"><Loading /></el-icon>
        <span>加载思维导图中...</span>
      </div>
      <div ref="mindMapContainer" class="mind-map-container" :class="{ 'is-hidden': loading }"></div>
    </div>
  </el-dialog>
</template>

<style scoped>
.mind-map-wrapper {
  position: relative;
  width: 100%;
  height: 75vh;
  min-height: 400px;
  background-color: var(--card-bg, #fff);
  border-radius: 6px;
  overflow: hidden;
}

.mind-map-container {
  width: 100%;
  height: 100%;
}

.mind-map-container.is-hidden {
  visibility: hidden;
}

.mind-map-loading {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--text-secondary, #909399);
  background-color: var(--card-bg, #fff);
  z-index: 10;
}

/* MindElixir 内部样式微调 */
.mind-map-wrapper :deep(#map) {
  height: 100%;
}

.mind-map-wrapper :deep(.mind-elixir) {
  height: 100%;
}
</style>
