import { request } from './task'

export interface McpConfig {
  id: string
  name: string
  transport: string
  host: string
  publicHost: string | null
  port: number | null
  exposePort: boolean
  lastListenPort: number | null
  enabled: boolean
  exposedTools: string
  rateLimit: number
  logEnabled: boolean
  useWhitelist: boolean
  lastRunning: boolean
  description: string | null
  createdAt: string
  updatedAt: string
}

export interface McpLog {
  id: string
  configId: string
  logType: string
  level: string
  message: string
  details: string | null
  clientInfo: string | null
  duration: number | null
  timestamp: string
}

export interface McpStats {
  totalConfigs: number
  enabledConfigs: number
  totalCalls: number
  errorCount: number
}

export interface CreateMcpConfigDto {
  name: string
  transport?: string
  host?: string
  publicHost?: string | null
  port?: number | null
  exposePort?: boolean
  enabled?: boolean
  exposedTools?: string
  rateLimit?: number
  logEnabled?: boolean
  useWhitelist?: boolean
  lastRunning?: boolean
  lastListenPort?: number | null
  description?: string | null
}

export interface UpdateMcpConfigDto {
  name?: string
  transport?: string
  host?: string
  publicHost?: string | null
  port?: number | null
  exposePort?: boolean
  enabled?: boolean
  exposedTools?: string
  rateLimit?: number
  logEnabled?: boolean
  useWhitelist?: boolean
  lastRunning?: boolean
  lastListenPort?: number | null
  description?: string | null
}

// ===== 配置接口 =====

export async function fetchMcpConfigs(): Promise<McpConfig[]> {
  return request<McpConfig[]>('/mcp/configs')
}

export async function fetchMcpConfig(id: string): Promise<McpConfig> {
  return request<McpConfig>(`/mcp/configs/${id}`)
}

export async function createMcpConfig(dto: CreateMcpConfigDto): Promise<McpConfig> {
  return request<McpConfig>('/mcp/configs', {
    method: 'POST',
    body: JSON.stringify(dto)
  })
}

export async function updateMcpConfig(id: string, dto: UpdateMcpConfigDto): Promise<McpConfig> {
  return request<McpConfig>(`/mcp/configs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(dto)
  })
}

export async function deleteMcpConfig(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/mcp/configs/${id}`, {
    method: 'DELETE'
  })
}

// ===== 日志接口 =====

export async function fetchMcpLogs(
  configId?: string,
  logType?: string,
  limit = 100,
  offset = 0
): Promise<{ data: McpLog[]; total: number }> {
  const params = new URLSearchParams()
  if (configId) params.append('configId', configId)
  if (logType) params.append('logType', logType)
  params.append('limit', String(limit))
  params.append('offset', String(offset))
  return request<{ data: McpLog[]; total: number }>(`/mcp/logs?${params.toString()}`)
}

export async function clearMcpLogs(configId?: string): Promise<{ success: boolean }> {
  const query = configId ? `?configId=${configId}` : ''
  return request<{ success: boolean }>(`/mcp/logs${query}`, {
    method: 'DELETE'
  })
}

// ===== 统计接口 =====

export async function fetchMcpStats(): Promise<McpStats> {
  return request<McpStats>('/mcp/stats')
}
