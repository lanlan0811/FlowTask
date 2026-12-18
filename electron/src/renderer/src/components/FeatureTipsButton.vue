<script setup lang="ts">
import { ref } from 'vue'
import { QuestionFilled, Close } from '@element-plus/icons-vue'

interface TipItem {
  title: string
  desc: string
}

interface Props {
  /** 提示标题 */
  title?: string
  /** 步骤列表 */
  tips: TipItem[]
  /** 按钮尺寸 */
  size?: 'small' | 'default' | 'large'
}

withDefaults(defineProps<Props>(), {
  title: '操作提示',
  size: 'small'
})

const visible = ref(false)

function close(): void {
  visible.value = false
}
</script>

<template>
  <el-popover
    v-model:visible="visible"
    placement="bottom"
    :width="320"
    trigger="click"
    popper-class="feature-tips-popover"
  >
    <template #reference>
      <el-button
        :size="size"
        :icon="QuestionFilled"
        :title="title"
        class="feature-tips-btn"
      />
    </template>

    <div class="tips-panel">
      <div class="tips-header">
        <span class="tips-title">{{ title }}</span>
        <el-button link :icon="Close" size="small" @click="close" />
      </div>
      <ol class="tips-list">
        <li v-for="(tip, idx) in tips" :key="idx" class="tip-item">
          <div class="tip-index">{{ idx + 1 }}</div>
          <div class="tip-body">
            <div class="tip-title">{{ tip.title }}</div>
            <div class="tip-desc">{{ tip.desc }}</div>
          </div>
        </li>
      </ol>
    </div>
  </el-popover>
</template>

<style scoped>
.feature-tips-btn {
  color: var(--text-secondary);
}

.tips-panel {
  margin: -4px -8px;
}

.tips-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
}

.tips-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.tips-list {
  list-style: none;
  margin: 0;
  padding: 8px 12px;
  max-height: 360px;
  overflow-y: auto;
}

.tip-item {
  display: flex;
  gap: 10px;
  padding: 8px 0;
}

.tip-item + .tip-item {
  border-top: 1px dashed var(--border-color);
}

.tip-index {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: var(--active-bg);
  color: var(--primary-color);
  font-size: 12px;
  font-weight: 600;
}

.tip-body {
  flex: 1;
  min-width: 0;
}

.tip-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
}

.tip-desc {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}
</style>
