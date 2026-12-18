<script setup lang="ts">
// TaskPreviewCard 在新 Tool Call 架构中不再使用
// 任务创建由 AI 通过 create_task 工具自动完成，无需用户确认
// 此组件保留以备将来可能的使用场景
</script>

<template>
  <div class="task-preview-card">
    <p style="color: var(--text-secondary); font-size: 12px;">
      AI 建议的任务将通过 Tool Call 自动创建，请至 AI 对话页面查看结果
    </p>
  </div>
</template>

<style scoped>
.task-preview-card {
  padding: 12px;
  border-radius: 8px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
}
</style>