import type { AcceptanceCriterionSeed, TaskPriority } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { acceptanceCriteria, tasks } from '../db/schema'
import { newId } from '../util'
import { childrenOf, nextSiblingPosition } from './shared'

export interface NewTaskNode {
  title: string
  description?: string
  priority?: TaskPriority
  blockDeep?: boolean
  dueAt?: string | null
  tags?: string[]
  acceptanceCriteria?: AcceptanceCriterionSeed[]
  children?: NewTaskNode[]
}

export interface CreatedTaskTree {
  rootTaskIds: string[]
  createdTaskIds: string[]
}

export function insertCriteriaSeeds(
  ctx: CoreContext,
  taskId: string,
  seeds: AcceptanceCriterionSeed[] | undefined
): void {
  if (!seeds || seeds.length === 0) return
  const now = ctx.nowIso()
  seeds.forEach((seed, index) => {
    ctx.db
      .insert(acceptanceCriteria)
      .values({
        id: newId(),
        taskId,
        content: seed.content,
        status: 'pending',
        requireManualReview: seed.requireManualReview ?? false,
        position: index,
        createdAt: now,
        updatedAt: now
      })
      .run()
  })
}

export function insertTaskNode(
  ctx: CoreContext,
  parentId: string | null,
  node: NewTaskNode,
  position?: number
): string {
  const id = newId()
  const now = ctx.nowIso()
  const siblings = childrenOf(ctx, parentId)
  const insertPosition = Math.min(Math.max(position ?? siblings.length, 0), siblings.length)
  if (insertPosition < siblings.length) {
    const update = ctx.sqlite.prepare(
      'UPDATE tasks SET position = position + 1, updated_at = ?, revision = revision + 1 WHERE parent_id IS ? AND position >= ?'
    )
    update.run(now, parentId, insertPosition)
  }
  ctx.db
    .insert(tasks)
    .values({
      id,
      parentId,
      title: node.title,
      description: node.description ?? '',
      status: 'pending',
      priority: node.priority ?? 'medium',
      dueAt: node.dueAt ?? null,
      blockDeep: node.blockDeep ?? false,
      position: insertPosition,
      tags: node.tags ?? [],
      startedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      revision: 1
    })
    .run()
  insertCriteriaSeeds(ctx, id, node.acceptanceCriteria)
  return id
}

export function insertTaskTree(
  ctx: CoreContext,
  parentId: string | null,
  nodes: NewTaskNode[]
): CreatedTaskTree {
  const rootTaskIds: string[] = []
  const createdTaskIds: string[] = []
  const insertChildren = (currentParentId: string | null, children: NewTaskNode[]): void => {
    let position = nextSiblingPosition(ctx, currentParentId)
    for (const child of children) {
      const id = insertTaskNode(ctx, currentParentId, child, position)
      position += 1
      createdTaskIds.push(id)
      insertChildren(id, child.children ?? [])
    }
  }
  const rootPosition = nextSiblingPosition(ctx, parentId)
  nodes.forEach((node, index) => {
    const id = insertTaskNode(ctx, parentId, node, rootPosition + index)
    rootTaskIds.push(id)
    createdTaskIds.push(id)
    insertChildren(id, node.children ?? [])
  })
  return { rootTaskIds, createdTaskIds }
}
