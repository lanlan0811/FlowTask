import type {
  Brainstorm,
  BrainstormMode,
  BrainstormSource,
  BrainstormNode,
  BrainstormAIHistory,
  BrainstormFinalScheme,
  BrainstormViewport
} from '@/api/brainstorm'

/**
 * 头脑风暴 IndexedDB 本地持久化层
 * 作为主存储，后端 RESTful API 作为预留同步接口（见 api/brainstorm.ts 的 *Remote 函数）
 *
 * 归档内容：完整节点树 + AI 生成记录 + 最终方案 + 关联任务 ID + 元数据（时间/来源/标签/版本）
 */

const DB_NAME = 'flowtask-brainstorm-db'
const DB_VERSION = 1
const STORE_NAME = 'brainstorms'

let dbInstance: IDBDatabase | null = null

/** 打开/初始化数据库 */
function openDb(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance)
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      dbInstance = req.result
      resolve(dbInstance)
    }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        // 索引：用于按项目/任务/标签/来源分类检索
        store.createIndex('taskId', 'taskId', { unique: false })
        store.createIndex('source', 'source', { unique: false })
        store.createIndex('parentBrainstormId', 'parentBrainstormId', { unique: false })
        store.createIndex('updatedAt', 'updatedAt', { unique: false })
        // tags 是数组，使用 multiEntry 索引支持按标签检索
        store.createIndex('tags', 'tags', { unique: false, multiEntry: true })
      }
    }
  })
}

/** 事务辅助：执行写操作（add/put/delete），无需返回值 */
async function runInTx(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => void
): Promise<void> {
  const db = await openDb()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode)
    const store = tx.objectStore(STORE_NAME)
    try {
      fn(store)
    } catch (e) {
      reject(e)
      return
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** 事务辅助：执行读操作并返回结果 */
async function queryInTx<T>(
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const req = fn(store)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** 序列化：将运行时对象转为可存储的 IndexedDB 记录 */
function serialize(data: {
  id?: string
  taskId?: string | null
  title: string
  description?: string | null
  mode: BrainstormMode
  content?: string
  nodeTree?: BrainstormNode[] | null
  aiHistory?: BrainstormAIHistory[] | null
  finalScheme?: BrainstormFinalScheme | null
  mappedTaskIds?: string[] | null
  source?: BrainstormSource | null
  tags?: string[] | null
  version?: number
  parentBrainstormId?: string | null
  conversationId?: string | null
  viewport?: BrainstormViewport | null
  createdAt?: string
  updatedAt?: string
}): Brainstorm {
  const now = new Date().toISOString()
  return {
    id: data.id || generateLocalId(),
    taskId: data.taskId ?? null,
    title: data.title,
    description: data.description ?? null,
    mode: data.mode,
    content: data.content || '',
    nodeTree: data.nodeTree ? JSON.stringify(data.nodeTree) : null,
    aiHistory: data.aiHistory ? JSON.stringify(data.aiHistory) : null,
    finalScheme: data.finalScheme ? JSON.stringify(data.finalScheme) : null,
    mappedTaskIds: data.mappedTaskIds ? JSON.stringify(data.mappedTaskIds) : null,
    source: data.source ?? null,
    tags: data.tags ? JSON.stringify(data.tags) : null,
    version: data.version ?? 1,
    parentBrainstormId: data.parentBrainstormId ?? null,
    conversationId: data.conversationId ?? null,
    viewport: data.viewport ? JSON.stringify(data.viewport) : null,
    createdAt: data.createdAt || now,
    updatedAt: data.updatedAt || now
  }
}

/** 生成本地 ID */
function generateLocalId(): string {
  return 'bs_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 10)
}

// ===== CRUD 操作 =====

/** 创建风暴 */
export async function dbCreateBrainstorm(data: {
  title: string
  description?: string
  taskId?: string | null
  conversationId?: string | null
  mode?: BrainstormMode
  content?: string
  source?: BrainstormSource
  tags?: string[]
  nodeTree?: BrainstormNode[]
  parentBrainstormId?: string | null
}): Promise<Brainstorm> {
  const entity = serialize({
    title: data.title,
    description: data.description ?? null,
    taskId: data.taskId ?? null,
    conversationId: data.conversationId ?? null,
    mode: data.mode || 'expand_refine',
    content: data.content || '',
    source: data.source ?? null,
    tags: data.tags || [],
    nodeTree: data.nodeTree || null,
    aiHistory: null,
    finalScheme: null,
    mappedTaskIds: null,
    version: 1,
    parentBrainstormId: data.parentBrainstormId ?? null
  })
  await runInTx('readwrite', (store) => store.add(entity))
  return entity
}

/** 按 ID 获取风暴 */
export async function dbFetchBrainstorm(id: string): Promise<Brainstorm | null> {
  const result = await queryInTx<Brainstorm | undefined>((store) => store.get(id))
  return result || null
}

/** 查询风暴列表（支持按项目/任务/标签/来源分类检索） */
export async function dbFetchBrainstorms(query?: {
  taskId?: string
  conversationId?: string
  source?: BrainstormSource
  tag?: string
  projectId?: string
  archivedOnly?: boolean
  keyword?: string
}): Promise<Brainstorm[]> {
  const db = await openDb()
  return new Promise<Brainstorm[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)

    // 选择最优索引
    let request: IDBRequest
    if (query?.taskId) {
      request = store.index('taskId').getAll(query.taskId)
    } else if (query?.source) {
      request = store.index('source').getAll(query.source)
    } else if (query?.tag) {
      request = store.index('tags').getAll(query.tag)
    } else {
      request = store.getAll()
    }

    request.onsuccess = () => {
      let items: Brainstorm[] = request.result || []
      // 客户端二次过滤（多条件组合）
      if (query?.conversationId) {
        items = items.filter((b) => b.conversationId === query.conversationId)
      }
      if (query?.source && query?.taskId) {
        items = items.filter((b) => b.source === query.source)
      }
      if (query?.tag && (query?.taskId || query?.source)) {
        const tag = query.tag
        items = items.filter((b) => {
          try {
            const tags = b.tags ? JSON.parse(b.tags) : []
            return Array.isArray(tags) && tags.includes(tag)
          } catch {
            return false
          }
        })
      }
      if (query?.keyword) {
        const kw = query.keyword.toLowerCase()
        items = items.filter(
          (b) =>
            b.title.toLowerCase().includes(kw) ||
            (b.description || '').toLowerCase().includes(kw)
        )
      }
      // 按更新时间倒序
      items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      resolve(items)
    }
    request.onerror = () => reject(request.error)
  })
}

/** 更新风暴 */
export async function dbUpdateBrainstorm(
  id: string,
  data: {
    title?: string
    description?: string
    mode?: BrainstormMode
    content?: string
    nodeTree?: BrainstormNode[]
    aiHistory?: BrainstormAIHistory[]
    finalScheme?: BrainstormFinalScheme
    mappedTaskIds?: string[]
    tags?: string[]
    version?: number
    viewport?: BrainstormViewport | null
  }
): Promise<Brainstorm> {
  const existing = await dbFetchBrainstorm(id)
  if (!existing) throw new Error(`风暴 ${id} 不存在`)
  const updated: Brainstorm = {
    ...existing,
    ...(data.title !== undefined && { title: data.title }),
    ...(data.description !== undefined && { description: data.description }),
    ...(data.mode !== undefined && { mode: data.mode }),
    ...(data.content !== undefined && { content: data.content }),
    ...(data.nodeTree !== undefined && { nodeTree: JSON.stringify(data.nodeTree) }),
    ...(data.aiHistory !== undefined && { aiHistory: JSON.stringify(data.aiHistory) }),
    ...(data.finalScheme !== undefined && { finalScheme: JSON.stringify(data.finalScheme) }),
    ...(data.mappedTaskIds !== undefined && { mappedTaskIds: JSON.stringify(data.mappedTaskIds) }),
    ...(data.tags !== undefined && { tags: JSON.stringify(data.tags) }),
    ...(data.version !== undefined && { version: data.version }),
    ...(data.viewport !== undefined && { viewport: data.viewport ? JSON.stringify(data.viewport) : null }),
    updatedAt: new Date().toISOString()
  }
  await runInTx('readwrite', (store) => store.put(updated))
  return updated
}

/** 删除风暴 */
export async function dbDeleteBrainstorm(id: string): Promise<{ success: boolean }> {
  await runInTx('readwrite', (store) => store.delete(id))
  return { success: true }
}

/** 衍生新版本（基于已有风暴创建新版本，version+1，parentBrainstormId 指向原方案） */
export async function dbForkBrainstorm(
  id: string,
  data: { title?: string; inheritNodeTree?: boolean }
): Promise<Brainstorm> {
  const source = await dbFetchBrainstorm(id)
  if (!source) throw new Error(`源风暴 ${id} 不存在`)
  const forked = serialize({
    title: data.title || `${source.title} (衍生版本)`,
    description: source.description,
    taskId: source.taskId,
    conversationId: source.conversationId,
    mode: source.mode,
    content: source.content,
    source: source.source,
    tags: source.tags ? JSON.parse(source.tags) : [],
    nodeTree: data.inheritNodeTree !== false && source.nodeTree ? JSON.parse(source.nodeTree) : null,
    aiHistory: source.aiHistory ? JSON.parse(source.aiHistory) : null,
    finalScheme: source.finalScheme ? JSON.parse(source.finalScheme) : null,
    mappedTaskIds: null,
    version: source.version + 1,
    parentBrainstormId: source.id
  })
  await runInTx('readwrite', (store) => store.add(forked))
  return forked
}

/** 仅更新节点树（高频操作） */
export async function dbUpdateNodeTree(
  id: string,
  nodeTree: BrainstormNode[]
): Promise<Brainstorm> {
  return dbUpdateBrainstorm(id, { nodeTree })
}

/** 仅更新视口状态（高频操作，拖拽/缩放时调用） */
export async function dbUpdateViewport(
  id: string,
  viewport: BrainstormViewport
): Promise<Brainstorm> {
  return dbUpdateBrainstorm(id, { viewport })
}

/** 追加 AI 历史记录 */
export async function dbAppendAIHistory(
  id: string,
  history: BrainstormAIHistory
): Promise<Brainstorm> {
  const existing = await dbFetchBrainstorm(id)
  if (!existing) throw new Error(`风暴 ${id} 不存在`)
  const list = existing.aiHistory ? JSON.parse(existing.aiHistory) : []
  list.push(history)
  return dbUpdateBrainstorm(id, { aiHistory: list })
}

/** 保存最终方案 */
export async function dbSaveFinalScheme(
  id: string,
  scheme: BrainstormFinalScheme
): Promise<Brainstorm> {
  return dbUpdateBrainstorm(id, { finalScheme: scheme })
}

/** 更新映射的任务 ID 列表 */
export async function dbUpdateMappedTasks(
  id: string,
  taskIds: string[]
): Promise<Brainstorm> {
  return dbUpdateBrainstorm(id, { mappedTaskIds: taskIds })
}

/** 获取所有标签（用于标签筛选下拉） */
export async function dbGetAllTags(): Promise<string[]> {
  const all = await queryInTx<Brainstorm[]>((store) => store.getAll())
  const tagSet = new Set<string>()
  for (const entity of all) {
    if (entity.tags) {
      try {
        const tags = JSON.parse(entity.tags)
        if (Array.isArray(tags)) {
          for (const t of tags) if (typeof t === 'string') tagSet.add(t)
        }
      } catch {
        // skip
      }
    }
  }
  return Array.from(tagSet).sort()
}

/** 清空所有风暴（调试/重置用） */
export async function dbClearAll(): Promise<void> {
  await runInTx('readwrite', (store) => store.clear())
}

/**
 * 从后端同步实体到本地 IndexedDB（预留的后端同步入口）
 * 后续对接后端时，调用此函数将远程数据同步到本地
 */
export async function dbSyncFromRemote(entity: Brainstorm): Promise<void> {
  await runInTx('readwrite', (store) => store.put(entity))
}

/**
 * 批量从后端同步（预留的后端同步入口）
 */
export async function dbSyncBatchFromRemote(entities: Brainstorm[]): Promise<void> {
  await runInTx('readwrite', (store) => {
    for (const e of entities) store.put(e)
  })
}
