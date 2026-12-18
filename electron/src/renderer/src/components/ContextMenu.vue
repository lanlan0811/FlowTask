<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { contextMenu } from '@/composables/contextMenu'
import type { ContextMenuItem } from '@/composables/contextMenu'

defineOptions({ name: 'ContextMenu' })

const menuRef = ref<HTMLElement>()

const adjustedStyle = computed(() => {
  if (!menuRef.value) {
    return {
      left: contextMenu.x.value + 'px',
      top: contextMenu.y.value + 'px'
    }
  }
  const menuWidth = menuRef.value.offsetWidth || 180
  const menuHeight = menuRef.value.offsetHeight || 200
  const padding = 8
  const maxX = window.innerWidth - menuWidth - padding
  const maxY = window.innerHeight - menuHeight - padding
  return {
    left: Math.min(contextMenu.x.value, maxX) + 'px',
    top: Math.min(contextMenu.y.value, maxY) + 'px'
  }
})

function handleItemClick(item: ContextMenuItem): void {
  if (item.type === 'separator' || item.enabled === false) return
  contextMenu.select(item.action ?? null)
}

function handleMouseDown(e: MouseEvent): void {
  if (menuRef.value && !menuRef.value.contains(e.target as Node)) {
    contextMenu.close()
  }
}

function handleKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    contextMenu.close()
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleMouseDown)
  document.addEventListener('keydown', handleKeyDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleMouseDown)
  document.removeEventListener('keydown', handleKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="context-menu">
      <div
        v-if="contextMenu.visible.value"
        ref="menuRef"
        :style="adjustedStyle"
        class="context-menu"
      >
        <template v-for="(item, index) in contextMenu.items.value" :key="index">
          <div
            v-if="item.type === 'separator'"
            class="context-menu-divider"
          />
          <div
            v-else
            class="context-menu-item"
            :class="{
              'is-disabled': item.enabled === false
            }"
            @click="handleItemClick(item)"
          >
            {{ item.label }}
          </div>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.context-menu {
  position: fixed;
  z-index: 9999;
  min-width: 160px;
  padding: 4px 0;
  background-color: var(--card-bg, #fff);
  border: 1px solid var(--border-color, #dcdfe6);
  border-radius: 8px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.12);
  user-select: none;
  overflow: hidden;
}

.context-menu-item {
  display: flex;
  align-items: center;
  padding: 7px 16px;
  font-size: 13px;
  color: var(--text-primary, #303133);
  cursor: pointer;
  transition: background-color 0.15s;
  white-space: nowrap;
}

.context-menu-item:hover {
  background-color: var(--hover-bg, #f5f7fa);
}

.context-menu-item.is-disabled {
  color: var(--text-secondary, #c0c4cc);
  cursor: not-allowed;
}

.context-menu-item.is-disabled:hover {
  background-color: transparent;
}

.context-menu-divider {
  height: 1px;
  margin: 4px 8px;
  background-color: var(--border-color, #dcdfe6);
}

.context-menu-enter-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.context-menu-leave-active {
  transition: opacity 0.08s ease;
}

.context-menu-enter-from {
  opacity: 0;
  transform: scale(0.95);
}

.context-menu-leave-to {
  opacity: 0;
}
</style>
