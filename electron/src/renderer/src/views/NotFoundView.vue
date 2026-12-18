<script setup lang="ts">
// 404 页面 - 使用 ErrorView 组件，作为 catch-all 兜底路由
import ErrorView from '@/components/ErrorView.vue'
</script>

<template>
  <ErrorView type="404" />
</template>
