<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { RefreshLeft, Refresh } from '@element-plus/icons-vue'
import { fetchAILogs, rollbackAILog, type AIOperationLog } from '@/api/ai-log'

const logs = ref<AIOperationLog[]>([])
const total = ref(0)
const loading = ref(false)
const currentPage = ref(1)
const pageSize = ref(20)

const operationTypeMap: Record<string, { label: string; type: string }> = {
  create: { label: '创建', type: 'success' },
  update: { label: '更新', type: 'warning' },
  query: { label: '查询', type: 'info' },
  rollback: { label: '回滚', type: 'danger' }
}

const targetTypeMap: Record<string, string> = {
  task: '任务',
  project: '项目'
}

async function loadLogs() {
  loading.value = true
  try {
    const offset = (currentPage.value - 1) * pageSize.value
    const result = await fetchAILogs(pageSize.value, offset)
    logs.value = result.data
    total.value = result.total
  } catch (e: unknown) {
    ElMessage.error('加载 AI 操作日志失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    loading.value = false
  }
}

async function handleRollback(log: AIOperationLog) {
  if (log.isRollback) {
    ElMessage.warning('回滚操作不可再次回滚')
    return
  }

  try {
    await ElMessageBox.confirm(
      `确定要回滚此操作吗？${log.description ? '\n操作描述：' + log.description : ''}`,
      '回滚确认',
      {
        confirmButtonText: '确定回滚',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )

    await rollbackAILog(log.id)
    ElMessage.success('回滚成功')
    await loadLogs()
  } catch {
    // 用户取消或回滚失败
  }
}

function formatTime(timestamp: string): string {
  const d = new Date(timestamp)
  const y = d.getFullYear()
  const m = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const min = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${y}-${m}-${day} ${h}:${min}:${s}`
}

function handlePageChange(page: number) {
  currentPage.value = page
  loadLogs()
}

onMounted(() => {
  loadLogs()
})
</script>

<template>
  <div class="ai-operation-log">
    <div class="log-header">
      <h3>AI 操作日志</h3>
      <el-button :icon="Refresh" size="small" @click="loadLogs" :loading="loading">
        刷新
      </el-button>
    </div>

    <el-table :data="logs" v-loading="loading" stripe style="width: 100%">
      <el-table-column label="时间" width="170">
        <template #default="{ row }">
          {{ formatTime(row.timestamp) }}
        </template>
      </el-table-column>

      <el-table-column label="操作类型" width="90">
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="operationTypeMap[row.operationType]?.type || 'info'"
          >
            {{ operationTypeMap[row.operationType]?.label || row.operationType }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column label="目标类型" width="80">
        <template #default="{ row }">
          {{ targetTypeMap[row.targetType] || row.targetType }}
        </template>
      </el-table-column>

      <el-table-column label="目标 ID" width="120" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="target-id">{{ row.targetId }}</span>
        </template>
      </el-table-column>

      <el-table-column label="描述" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.description || '-' }}
        </template>
      </el-table-column>

      <el-table-column label="回滚" width="100" fixed="right">
        <template #default="{ row }">
          <el-button
            v-if="!row.isRollback && row.operationType !== 'query'"
            :icon="RefreshLeft"
            size="small"
            text
            type="warning"
            @click="handleRollback(row)"
          >
            回滚
          </el-button>
          <el-tag v-else-if="row.isRollback" size="small" type="info">已回滚</el-tag>
        </template>
      </el-table-column>
    </el-table>

    <div class="log-pagination" v-if="total > pageSize">
      <el-pagination
        v-model:current-page="currentPage"
        :page-size="pageSize"
        :total="total"
        layout="prev, pager, next"
        @current-change="handlePageChange"
      />
    </div>
  </div>
</template>

<style scoped>
.ai-operation-log {
  padding: 0;
}

.log-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.log-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.target-id {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-secondary);
}

.log-pagination {
  display: flex;
  justify-content: center;
  margin-top: 16px;
}
</style>
