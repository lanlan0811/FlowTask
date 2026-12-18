import type { Task, TaskTreeNode } from '@flowtask/contracts'

export function walkTree(nodes: TaskTreeNode[], visitor: (node: TaskTreeNode, depth: number, parent: TaskTreeNode | null) => void): void {
  const visit = (node: TaskTreeNode, depth: number, parent: TaskTreeNode | null): void => {
    visitor(node, depth, parent)
    for (const child of node.children) visit(child, depth + 1, node)
  }
  for (const node of nodes) visit(node, 0, null)
}

export function flattenTree(nodes: TaskTreeNode[]): Array<TaskTreeNode & { depth: number }> {
  const result: Array<TaskTreeNode & { depth: number }> = []
  walkTree(nodes, (node, depth) => {
    result.push(Object.assign({}, node, { depth }))
  })
  return result
}

export function findTask(nodes: TaskTreeNode[], id: string): TaskTreeNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findTask(node.children, id)
    if (found) return found
  }
  return null
}

export function findPath(nodes: TaskTreeNode[], id: string): TaskTreeNode[] {
  const path: TaskTreeNode[] = []
  const visit = (node: TaskTreeNode): boolean => {
    path.push(node)
    if (node.id === id) return true
    for (const child of node.children) {
      if (visit(child)) return true
    }
    path.pop()
    return false
  }
  for (const node of nodes) {
    if (visit(node)) return path
  }
  return []
}

export function isDescendant(node: TaskTreeNode, id: string): boolean {
  if (node.id === id) return true
  return node.children.some((child) => isDescendant(child, id))
}

export function filterTaskTree(
  nodes: TaskTreeNode[],
  predicate: (task: Task) => boolean
): TaskTreeNode[] {
  const result: TaskTreeNode[] = []
  for (const node of nodes) {
    const matched = predicate(node)
    const children = filterTaskTree(node.children, predicate)
    if (matched) {
      result.push(node)
    } else if (children.length > 0) {
      result.push({ ...node, children })
    }
  }
  return result
}
