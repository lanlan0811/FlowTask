import type { McpAgentId } from '@flowtask/contracts'

export const AGENT_ORDER: readonly McpAgentId[] = ['trae-cn', 'dsh']

export const AGENT_NAMES: Record<McpAgentId, string> = {
  'trae-cn': 'Trae CN',
  dsh: 'DSH'
}

export function resolveUserProfile(env: NodeJS.ProcessEnv): string | null {
  return env.USERPROFILE?.trim() || env.HOME?.trim() || null
}
