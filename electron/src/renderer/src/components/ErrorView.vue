<script setup lang="ts">
/**
 * ErrorView - Electron 端通用错误页组件
 * 支持 404 / 500 / 网络错误 三种类型
 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'

const props = withDefaults(defineProps<{
  type?: '404' | '500' | 'network'
  title?: string
  description?: string
}>(), {
  type: '404',
  title: '',
  description: ''
})

const router = useRouter()

const defaultTitles: Record<string, string> = {
  '404': '页面不存在',
  '500': '服务器错误',
  'network': '网络连接失败'
}

const defaultDescs: Record<string, string> = {
  '404': '您访问的页面不存在或已被移除',
  '500': '服务器内部错误，请稍后重试',
  'network': '请检查网络连接后重试'
}

const displayTitle = computed(() => props.title || defaultTitles[props.type])
const displayDesc = computed(() => props.description || defaultDescs[props.type])

function goHome() {
  router.push('/')
}
</script>

<template>
  <div class="error-view">
    <div class="error-code">{{ type === 'network' ? '!' : type }}</div>
    <h2 class="error-title">{{ displayTitle }}</h2>
    <p class="error-desc">{{ displayDesc }}</p>
    <el-button type="primary" @click="goHome">返回首页</el-button>
  </div>
</template>

<style scoped>
.error-view {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background-color: var(--content-bg);
}

.error-code {
  font-size: 64px;
  font-weight: 700;
  color: var(--primary-color);
  line-height: 1;
  margin-bottom: 16px;
}

.error-title {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 600;
  color: var(--text-primary);
}

.error-desc {
  margin: 0 0 24px;
  font-size: 14px;
  color: var(--text-secondary);
  text-align: center;
}
</style>
