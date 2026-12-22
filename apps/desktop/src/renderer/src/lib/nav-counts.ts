import type { BrainstormStatus, CognitiveSessionStatus, TaskStatus } from '@flowtask/contracts'

export const ACTIVE_TASK_STATUSES = ['pending', 'in_progress'] as const satisfies readonly TaskStatus[]
export const ACTIVE_BRAINSTORM_STATUSES = ['active'] as const satisfies readonly BrainstormStatus[]
export const ACTIVE_COGNITIVE_STATUSES = [
  'created',
  'running',
  'waiting',
  'paused',
  'escalated'
] as const satisfies readonly CognitiveSessionStatus[]

const activeTaskStatus: ReadonlySet<TaskStatus> = new Set(ACTIVE_TASK_STATUSES)
const activeBrainstormStatus: ReadonlySet<BrainstormStatus> = new Set(ACTIVE_BRAINSTORM_STATUSES)
const activeCognitiveStatus: ReadonlySet<CognitiveSessionStatus> = new Set(
  ACTIVE_COGNITIVE_STATUSES
)

export function countActiveTasks(tasks: readonly { status: TaskStatus }[]): number {
  return tasks.filter((task) => activeTaskStatus.has(task.status)).length
}

export function countActiveBrainstorms(
  brainstorms: readonly { status: BrainstormStatus }[]
): number {
  return brainstorms.filter((storm) => activeBrainstormStatus.has(storm.status)).length
}

export function countActiveCognitiveSessions(
  sessions: readonly { status: CognitiveSessionStatus }[]
): number {
  return sessions.filter((session) => activeCognitiveStatus.has(session.status)).length
}

export function isNavCountVisible(count: number | undefined): count is number {
  return count !== undefined && count > 0
}
