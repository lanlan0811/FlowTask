<script setup lang="ts">
import { computed } from 'vue'
import { Clock, Document, Check } from '@element-plus/icons-vue'
import {
  type Issue,
  type IssueSeverity,
  type IssueStatus,
  parseContextHistory,
  SEVERITY_LABEL,
  SEVERITY_TAG_TYPE,
  STATUS_LABEL,
  STATUS_TAG_TYPE,
  ACCEPTANCE_MODE_LABEL
} from '@/api/issue'

const props = defineProps<{
  issue: Issue
}>()

const emit = defineEmits<{
  (e: 'edit', issue: Issue): void
  (e: 'verify'): void
}>()

// 解析上下文历史
const contextEntries = computed(() => parseContextHistory(props.issue.contextHistory))

// 是否核心问题（致命/严重级别，强制人工验收）
const isCoreIssue = computed(() => props.issue.severity === 'fatal' || props.issue.severity === 'serious')
</script>

<template>
  <div class="issue-detail">
    <!-- 头部信息 -->
    <div class="detail-header">
      <h3 class="detail-title">{{ issue.title }}</h3>
      <div class="detail-tags">
        <el-tag :type="SEVERITY_TAG_TYPE[issue.severity as IssueSeverity]" size="small">
          {{ SEVERITY_LABEL[issue.severity as IssueSeverity] }}
        </el-tag>
        <el-tag :type="STATUS_TAG_TYPE[issue.status as IssueStatus]" size="small">
          {{ STATUS_LABEL[issue.status as IssueStatus] }}
        </el-tag>
        <el-tag v-if="issue.accepted" type="success" size="small">已通过验收</el-tag>
        <el-tag type="info" size="small">{{ ACCEPTANCE_MODE_LABEL[issue.acceptanceMode] }}</el-tag>
      </div>
    </div>

    <!-- 核心问题提示 -->
    <el-alert
      v-if="isCoreIssue && !issue.accepted"
      title="核心问题（致命/严重级别）必须使用人工验收模式"
      type="warning"
      :closable="false"
      show-icon
      style="margin-bottom: 16px"
    />

    <!-- 详细描述 -->
    <el-descriptions :column="1" border>
      <el-descriptions-item label="详细描述">
        <div class="description-content">{{ issue.description || '(无描述)' }}</div>
      </el-descriptions-item>

      <el-descriptions-item label="验收标准">
        <div class="criteria-content">{{ issue.acceptanceCriteria }}</div>
      </el-descriptions-item>

      <el-descriptions-item label="关联任务 ID">
        <el-link type="primary" :underline="false">{{ issue.taskId }}</el-link>
      </el-descriptions-item>

      <el-descriptions-item label="创建时间">
        {{ new Date(issue.createdAt).toLocaleString() }}
      </el-descriptions-item>

      <el-descriptions-item label="更新时间">
        {{ new Date(issue.updatedAt).toLocaleString() }}
      </el-descriptions-item>

      <el-descriptions-item v-if="issue.fixedAt" label="修复完成时间">
        {{ new Date(issue.fixedAt).toLocaleString() }}
      </el-descriptions-item>
    </el-descriptions>

    <!-- 修复历史时间线 -->
    <div class="section-title">
      <el-icon><Clock /></el-icon>
      <span>修复历史（{{ contextEntries.length }}）</span>
    </div>

    <el-timeline v-if="contextEntries.length > 0">
      <el-timeline-item
        v-for="(entry, idx) in contextEntries"
        :key="idx"
        :timestamp="new Date(entry.timestamp).toLocaleString()"
        :type="entry.source === 'user_reject' ? 'danger' : 'primary'"
      >
        <div class="history-entry">
          <el-tag size="small" type="info">{{ entry.source }}</el-tag>
          <div class="history-content">{{ entry.content }}</div>
        </div>
      </el-timeline-item>
    </el-timeline>
    <el-empty v-else description="暂无修复历史" :image-size="60" />

    <!-- 操作按钮 -->
    <div class="action-bar">
      <el-button :icon="Document" @click="emit('edit', props.issue)">编辑</el-button>
      <el-button
        v-if="!issue.accepted"
        type="primary"
        :icon="Check"
        @click="emit('verify')"
      >
        提交验收
      </el-button>
      <el-button v-else type="success" :icon="Check" disabled>已通过验收</el-button>
    </div>
  </div>
</template>

<style scoped>
.issue-detail {
  padding: 8px;
}

.detail-header {
  margin-bottom: 16px;
}

.detail-title {
  margin: 0 0 8px 0;
  font-size: 18px;
  font-weight: 600;
}

.detail-tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.description-content,
.criteria-content {
  white-space: pre-wrap;
  word-break: break-word;
}

.criteria-content {
  color: var(--el-color-success);
  font-weight: 500;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 20px 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-secondary);
}

.history-entry {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.history-content {
  font-size: 13px;
  color: var(--el-text-color-regular);
  white-space: pre-wrap;
  word-break: break-word;
}

.action-bar {
  margin-top: 24px;
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
</style>
