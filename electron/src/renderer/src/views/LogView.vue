<script setup lang="ts">
import { ref } from 'vue'
import MessageLogTab from '@/components/logs/MessageLogTab.vue'
import OperationLogTab from '@/components/logs/OperationLogTab.vue'
import RequestLogTab from '@/components/logs/RequestLogTab.vue'
import McpLogTab from '@/components/logs/McpLogTab.vue'

const activeTab = ref<'message' | 'operation' | 'request' | 'mcp'>('message')
</script>

<template>
  <div class="log-view">
    <el-tabs v-model="activeTab" class="log-tabs">
      <el-tab-pane label="消息日志" name="message">
        <MessageLogTab />
      </el-tab-pane>
      <el-tab-pane label="操作日志" name="operation">
        <OperationLogTab />
      </el-tab-pane>
      <el-tab-pane label="请求日志" name="request">
        <RequestLogTab />
      </el-tab-pane>
      <el-tab-pane label="MCP 服务日志" name="mcp">
        <McpLogTab />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<style scoped>
.log-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 12px;
}

.log-tabs {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 0 16px 16px;
}

.log-tabs :deep(.el-tabs__content) {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.log-tabs :deep(.el-tab-pane) {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>
