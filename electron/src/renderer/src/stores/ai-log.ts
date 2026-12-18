import { defineStore } from 'pinia'
import {
  fetchAILogs,
  rollbackAILog,
  undoAILog,
  clearAILogs,
  type AIOperationLog
} from '@/api/ai-log'

export const useAILogStore = defineStore('ai-log', {
  state: () => ({
    logs: [] as AIOperationLog[],
    total: 0,
    loading: false
  }),

  actions: {
    async loadLogs(limit = 50, offset = 0) {
      this.loading = true
      try {
        const result = await fetchAILogs(limit, offset)
        this.logs = result.data
        this.total = result.total
      } finally {
        this.loading = false
      }
    },

    async rollback(logId: string) {
      await rollbackAILog(logId)
      await this.loadLogs()
    },

    async undo(logId: string) {
      await undoAILog(logId)
      await this.loadLogs()
    },

    async clearAll() {
      await clearAILogs()
      this.logs = []
      this.total = 0
    }
  }
})
