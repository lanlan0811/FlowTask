<script setup lang="ts">
import { computed } from 'vue'
import type { Task } from '@/api/task'
import { useTaskStore } from '@/stores/task'
import TaskNode from './TaskNode.vue'

defineOptions({ name: 'TaskTree' })

const props = withDefaults(
  defineProps<{
    tasks?: Task[]
    depth?: number
  }>(),
  {
    tasks: undefined,
    depth: 0
  }
)

const emit = defineEmits<{
  (e: 'add-child', parentId: string): void
  (e: 'edit', task: Task): void
  (e: 'delete', id: string): void
  (e: 'reset', id: string): void
  (e: 'view-mindmap', task: Task): void
  (e: 'refresh'): void
  (e: 'expand-all'): void
  (e: 'collapse-all'): void
}>()

const store = useTaskStore()

const displayTasks = computed(() => {
  const tasks = props.tasks ?? store.tasks
  if (store.hideCompleted) {
    return store.filterVisibleTasks(tasks)
  }
  return tasks
})

function isExpanded(task: Task): boolean {
  return store.expandedIds.has(task.id)
}

function getVisibleChildren(task: Task): Task[] {
  return store.getSortedVisibleChildren(task)
}

function hasVisibleChildren(task: Task): boolean {
  if (!task.children?.length) return false
  const visible = store.getSortedVisibleChildren(task)
  return visible.length > 0
}

// ===== 拖拽排序处理 =====

/**
 * 处理 TaskNode 或嵌套 TaskTree 传递上来的 drop 事件
 * 调用 store 进行环检测和 API 更新
 */
async function handleDrop(payload: { draggedId: string; targetId: string; position: 'before' | 'after' | 'inside' }) {
  await store.handleTaskDrop(payload.draggedId, payload.targetId, payload.position)
}
</script>

<template>
  <div class="task-tree">
    <div v-for="task in displayTasks" :key="task.id">
      <TaskNode
        :task="task"
        :depth="depth"
        @add-child="(id: string) => emit('add-child', id)"
        @edit="(t: Task) => emit('edit', t)"
        @delete="(id: string) => emit('delete', id)"
        @reset="(id: string) => emit('reset', id)"
        @view-mindmap="(t: Task) => emit('view-mindmap', t)"
        @refresh="() => emit('refresh')"
        @expand-all="() => emit('expand-all')"
        @collapse-all="() => emit('collapse-all')"
        @drop="handleDrop"
      />
      <div v-if="hasVisibleChildren(task) && isExpanded(task)" class="task-children">
        <TaskTree
          :tasks="getVisibleChildren(task)"
          :depth="depth + 1"
          @add-child="(id: string) => emit('add-child', id)"
          @edit="(t: Task) => emit('edit', t)"
          @delete="(id: string) => emit('delete', id)"
          @reset="(id: string) => emit('reset', id)"
          @view-mindmap="(t: Task) => emit('view-mindmap', t)"
          @refresh="() => emit('refresh')"
          @expand-all="() => emit('expand-all')"
          @collapse-all="() => emit('collapse-all')"
          @drop="handleDrop"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.task-tree {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.task-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: expandIn 0.2s ease;
}

@keyframes expandIn {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
