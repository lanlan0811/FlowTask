import path from 'node:path'
import type { McpAgentId } from '@flowtask/contracts'

export const AGENT_ORDER: readonly McpAgentId[] = ['trae-cn', 'dsh', 'codex']

export const AGENT_NAMES: Record<McpAgentId, string> = {
  'trae-cn': 'Trae CN',
  dsh: 'DSH',
  codex: 'Codex（ChatGPT）'
}

export function resolveUserProfile(env: NodeJS.ProcessEnv): string | null {
  return env.USERPROFILE?.trim() || env.HOME?.trim() || null
}

export function resolveCodexHome(env: NodeJS.ProcessEnv): string | null {
  const configured = env.CODEX_HOME?.trim()
  if (configured) return path.resolve(configured)
  const profile = resolveUserProfile(env)
  return profile ? path.join(path.resolve(profile), '.codex') : null
}
