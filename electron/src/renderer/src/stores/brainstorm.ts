import { defineStore } from 'pinia'
import {
  type Brainstorm,
  type BrainstormNode,
  type BrainstormMode,
  type BrainstormSource,
  type BrainstormNodeStatus,
  type BrainstormViewport,
  brainstormApi,
  createRootNode,
  createManualNode,
  parseNodeTree,
  parseTags,
  parseViewport,
  generateBrainstormId
} from '@/api/brainstorm'

/**
 * 克隆节点树并重新生成所有 ID（保留结构、内容、状态）
 * 用于「新建时关联引用」和「拖拽插入」：避免 ID 冲突
 * @param nodes 原始节点树
 * @param newRootContent 可选的新根节点内容（不传则保留原内容）
 */
function cloneNodeTreeWithNewIds(
  nodes: BrainstormNode[],
  newRootContent?: string
): BrainstormNode[] {
  if (nodes.length === 0) return []
  // 建立 旧ID -> 新ID 映射
  const idMap = new Map<string, string>()
  for (const n of nodes) {
    idMap.set(n.id, generateBrainstormId())
  }
  // 克隆节点
  return nodes.map((n) => {
    const newId = idMap.get(n.id)!
    const newParentId = n.parentId ? idMap.get(n.parentId) || null : null
    const newChildrenIds = (n.childrenIds || []).map((cid) => idMap.get(cid)).filter(Boolean) as string[]
    return {
      ...n,
      id: newId,
      parentId: newParentId,
      childrenIds: newChildrenIds,
      // 根节点内容可被覆盖
      content: n.isRoot && newRootContent ? newRootContent : n.content,
      // 重置位置，由布局算法重新计算
      position: null
    }
  })
}

/** 自动布局模式 */
export type LayoutMode = 'tree' | 'radial'

/** 风暴画布状态 */
export interface BrainstormCanvasState {
  // 当前风暴 ID
  currentId: string | null
  // 节点列表（扁平存储，通过 parentId 构建树）
  nodes: BrainstormNode[]
  // 当前选中的节点 ID
  selectedNodeId: string | null
  // 当前风暴模式
  mode: BrainstormMode
  // 风暴来源
  source: BrainstormSource | null
  // 关联任务 ID
  taskId: string | null
  // 关联对话 ID
  conversationId: string | null
  // 风暴标题
  title: string
  // 风暴描述
  description: string
  // 标签
  tags: string[]
  // 版本号
  version: number
  // 父风暴 ID
  parentBrainstormId: string | null
  // 布局模式
  layoutMode: LayoutMode
  // 加载状态
  loading: boolean
  // 保存状态
  saving: boolean
  // 是否已修改（未保存）
  dirty: boolean
  // 历史方案列表
  historyList: Brainstorm[]
  // 历史列表加载中
  historyLoading: boolean
  // 画布缩放
  zoom: number
  // 画布平移
  viewport: { x: number; y: number }
  // 加载序号：每次 _loadFromEntity 递增，用于通知视图层重新布局/居中
  loadSeq: number
  // 从 db 加载的视口（仅加载时使用，应用后清除；null 表示无保存的视口，需自动居中）
  savedViewport: BrainstormViewport | null
  // 待聚焦的节点 ID：侧栏点击子节点时设置，画布监听后聚焦到该节点子树并清除
  pendingFocusNodeId: string | null
}

export const useBrainstormStore = defineStore('brainstorm', {
  state: (): BrainstormCanvasState => ({
    currentId: null,
    nodes: [],
    selectedNodeId: null,
    mode: 'expand_refine',
    source: null,
    taskId: null,
    conversationId: null,
    title: '',
    description: '',
    tags: [],
    version: 1,
    parentBrainstormId: null,
    layoutMode: 'tree',
    loading: false,
    saving: false,
    dirty: false,
    historyList: [],
    historyLoading: false,
    zoom: 1,
    viewport: { x: 0, y: 0 },
    loadSeq: 0,
    savedViewport: null,
    pendingFocusNodeId: null
  }),

  getters: {
    /** 根节点 */
    rootNode(state): BrainstormNode | null {
      return state.nodes.find((n) => n.isRoot) || null
    },

    /** 节点 ID 到节点的映射 */
    nodeMap(state): Map<string, BrainstormNode> {
      const map = new Map<string, BrainstormNode>()
      for (const n of state.nodes) map.set(n.id, n)
      return map
    },

    /** 子节点映射：parentId -> children[] */
    childrenMap(state): Map<string, BrainstormNode[]> {
      const map = new Map<string, BrainstormNode[]>()
      for (const n of state.nodes) {
        const pid = n.parentId || '__root__'
        if (!map.has(pid)) map.set(pid, [])
        map.get(pid)!.push(n)
      }
      return map
    },

    /** 当前选中节点 */
    selectedNode(state): BrainstormNode | null {
      if (!state.selectedNodeId) return null
      return state.nodes.find((n) => n.id === state.selectedNodeId) || null
    },

    /** 候选节点列表 */
    candidateNodes(state): BrainstormNode[] {
      return state.nodes.filter((n) => n.status === 'candidate')
    },

    /** 已保留节点列表 */
    activeNodes(state): BrainstormNode[] {
      return state.nodes.filter((n) => n.status === 'active' || n.status === 'manual')
    },

    /** 已废弃节点列表 */
    discardedNodes(state): BrainstormNode[] {
      return state.nodes.filter((n) => n.status === 'discarded')
    },

    /** 是否有未保存的修改 */
    isDirty(state): boolean {
      return state.dirty
    },

    /**
     * 判断节点是否有子节点（用于节点组件决定是否显示折叠按钮）
     * 仅检查存在性，不检查子节点状态
     */
    hasChildren(state) {
      return (nodeId: string): boolean => {
        // 优先用 childrenIds 判断；缺失时回退到 nodes 中查找 parentId 匹配
        const node = state.nodes.find((n) => n.id === nodeId)
        if (!node) return false
        if (node.childrenIds && node.childrenIds.length > 0) return true
        return state.nodes.some((n) => n.parentId === nodeId)
      }
    },

    /**
     * 收集所有被折叠节点的后代 ID（递归）
     * 用于 flowNodes computed 过滤隐藏节点
     * 返回 Set 以保证 O(1) 查询性能（500+ 节点场景）
     *
     * 性能优化：复用 childrenMap getter（已 cached），避免每次访问重复构建 Map
     * 500+ 节点下，原实现每次访问都 O(n) 构建 Map，现改为 O(折叠节点数 × 子树深度)
     */
    hiddenDescendantIds(): Set<string> {
      const result = new Set<string>()
      // 复用 childrenMap getter（Pinia getter 基于 computed，有缓存）
      // childrenMap 中根节点的子节点用 '__root__' 作为 key，但根节点不会被折叠隐藏
      const childMap = this.childrenMap
      // 对每个 collapsed=true 的节点，递归收集其所有后代
      const collectDescendants = (parentId: string) => {
        const children = childMap.get(parentId) || []
        for (const child of children) {
          result.add(child.id)
          // 继续递归（即使子节点也 collapsed，其后代也属于隐藏范围）
          collectDescendants(child.id)
        }
      }
      for (const n of this.nodes) {
        if (n.collapsed) {
          collectDescendants(n.id)
        }
      }
      return result
    }
  },

  actions: {
    /**
     * 创建新风暴
     * @param params.referenceBrainstormId 关联引用的历史方案 ID（新建时关联引用）
     *   传入时将以该方案的节点树作为初始内容（节点 ID 重新生成，保留结构与内容）
     * @param params.initialNodeTree 初始气泡节点树（基于任务创建风暴时传入，优先级高于 referenceBrainstormId）
     *   传入时将直接作为初始画布内容（用于把任务树结构加载到画布）
     */
    async createBrainstorm(params: {
      title: string
      description?: string
      taskId?: string | null
      conversationId?: string | null
      mode?: BrainstormMode
      source: BrainstormSource
      tags?: string[]
      referenceBrainstormId?: string | null
      initialNodeTree?: BrainstormNode[] | null
    }): Promise<string> {
      this.loading = true
      try {
        // 优先级：initialNodeTree > referenceBrainstormId > 默认空根节点
        let nodeTree: BrainstormNode[] = [createRootNode(params.title)]
        if (params.initialNodeTree && params.initialNodeTree.length > 0) {
          // 基于任务创建：直接使用传入的气泡节点树（重新生成 ID 避免冲突）
          // 不覆盖根节点内容，保留原任务标题作为根节点 content
          nodeTree = cloneNodeTreeWithNewIds(params.initialNodeTree)
        } else if (params.referenceBrainstormId) {
          try {
            const ref = await brainstormApi.fetch(params.referenceBrainstormId)
            const refNodes = parseNodeTree(ref.nodeTree)
            if (refNodes.length > 0) {
              nodeTree = cloneNodeTreeWithNewIds(refNodes, params.title)
            }
          } catch {
            // 引用失败则使用空根节点
          }
        }
        const created = await brainstormApi.create({
          title: params.title,
          description: params.description,
          taskId: params.taskId,
          conversationId: params.conversationId,
          mode: params.mode || 'expand_refine',
          source: params.source,
          tags: params.tags,
          nodeTree,
          parentBrainstormId: params.referenceBrainstormId || null
        })
        this._loadFromEntity(created)
        this.dirty = false
        return created.id
      } finally {
        this.loading = false
      }
    },

    /**
     * 加载已有风暴
     */
    async loadBrainstorm(id: string): Promise<void> {
      this.loading = true
      try {
        const entity = await brainstormApi.fetch(id)
        if (!entity) return
        this._loadFromEntity(entity)
        this.dirty = false
      } finally {
        this.loading = false
      }
    },

    /**
     * 保存当前风暴
     */
    async saveCurrent(): Promise<void> {
      if (!this.currentId) return
      this.saving = true
      try {
        await brainstormApi.update(this.currentId, {
          title: this.title,
          description: this.description,
          mode: this.mode,
          nodeTree: this.nodes,
          tags: this.tags,
          viewport: { zoom: this.zoom, x: this.viewport.x, y: this.viewport.y }
        })
        this.dirty = false
      } finally {
        this.saving = false
      }
    },

    /**
     * 仅保存节点树（高频操作，避免全量更新）
     */
    async saveNodeTree(): Promise<void> {
      if (!this.currentId) return
      this.saving = true
      try {
        await brainstormApi.updateNodeTree(this.currentId, this.nodes)
        this.dirty = false
      } finally {
        this.saving = false
      }
    },

    /**
     * 仅保存视口状态（高频操作，拖拽/缩放结束时调用）
     */
    async saveViewport(): Promise<void> {
      if (!this.currentId) return
      try {
        await brainstormApi.updateViewport(this.currentId, {
          zoom: this.zoom,
          x: this.viewport.x,
          y: this.viewport.y
        })
      } catch {
        // 保存失败忽略，不阻塞用户操作
      }
    },

    /**
     * 清除加载的视口（应用后调用，避免后续误用）
     */
    clearSavedViewport(): void {
      this.savedViewport = null
    },

    /**
     * 加载历史方案列表（支持按项目/任务/标签/关键词分类检索）
     */
    async loadHistory(filter?: {
      taskId?: string
      source?: BrainstormSource
      tag?: string
      projectId?: string
      keyword?: string
      archivedOnly?: boolean
    }): Promise<void> {
      this.historyLoading = true
      try {
        this.historyList = await brainstormApi.fetchList(filter)
      } finally {
        this.historyLoading = false
      }
    },

    /**
     * 衍生新版本
     */
    async forkCurrent(newTitle?: string): Promise<string | null> {
      if (!this.currentId) return null
      this.loading = true
      try {
        const forked = await brainstormApi.fork(this.currentId, {
          title: newTitle,
          inheritNodeTree: true
        })
        this._loadFromEntity(forked)
        this.dirty = false
        return forked.id
      } finally {
        this.loading = false
      }
    },

    /**
     * 删除风暴
     */
    async deleteBrainstorm(id: string): Promise<void> {
      await brainstormApi.delete(id)
      this.historyList = this.historyList.filter((b) => b.id !== id)
      if (this.currentId === id) {
        this.reset()
      }
    },

    /**
     * 从历史方案插入节点到当前画布（过程中拖拽插入）
     * 将源方案的节点树克隆后挂载到目标节点下（作为子树）
     * @param sourceBrainstormId 源方案 ID
     * @param targetNodeId 目标节点 ID（不传则挂载到根节点下）
     * @returns 新插入的根级节点 ID 列表
     */
    async insertFromBrainstorm(
      sourceBrainstormId: string,
      targetNodeId?: string
    ): Promise<string[]> {
      if (!this.currentId) throw new Error('请先创建或加载一个风暴')
      // 获取源方案
      const source = await brainstormApi.fetch(sourceBrainstormId)
      const sourceNodes = parseNodeTree(source.nodeTree)
      if (sourceNodes.length === 0) return []

      // 确定挂载父节点
      const parentNodeId = targetNodeId || this.rootNode?.id
      if (!parentNodeId) throw new Error('当前画布无根节点')
      const parentNode = this.nodes.find((n) => n.id === parentNodeId)
      if (!parentNode) throw new Error('目标节点不存在')

      // 克隆源节点树（重新生成 ID）
      const clonedNodes = cloneNodeTreeWithNewIds(sourceNodes)
      // 找到克隆后的根节点（原 isRoot=true 的节点）
      const clonedRoot = clonedNodes.find((n) => n.isRoot)
      if (!clonedRoot) return []

      // 将克隆根节点改为非根节点，挂载到目标父节点下
      clonedRoot.isRoot = false
      clonedRoot.parentId = parentNodeId
      clonedRoot.status = 'active'
      // 其他克隆节点也统一改为 active 状态（保留原状态语义有歧义，统一为 active 便于用户后续操作）
      for (const n of clonedNodes) {
        if (!n.isRoot) {
          n.status = 'active'
        }
      }

      // 添加到当前画布
      this.nodes.push(...clonedNodes)
      // 更新父节点的 childrenIds
      if (!parentNode.childrenIds) parentNode.childrenIds = []
      parentNode.childrenIds.push(clonedRoot.id)

      this.dirty = true
      return [clonedRoot.id]
    },

    /**
     * 匹配相关历史方案（梳理时自动匹配）
     * 按标题/描述/节点内容关键词与当前风暴进行匹配
     * @param targetNode 当前要拓展的目标节点
     * @param topN 返回前 N 个最相关的方案，默认 3
     * @returns 相关历史方案列表（不含当前方案）
     */
    selectNode(nodeId: string | null): void {
      this.selectedNodeId = nodeId
    },

    /**
     * 侧栏点击子节点时：折叠兄弟子树、展开选中节点、触发视图聚焦
     * - 折叠当前父节点下除选中节点外的所有子节点（隐藏其后代）
     * - 展开选中节点（若已折叠）
     * - 设置 pendingFocusNodeId 通知画布聚焦到该节点子树
     * - 选中该节点
     * @param childId 被点击的子节点 ID
     */
    selectChildAndFocus(childId: string): void {
      const child = this.nodes.find((n) => n.id === childId)
      if (!child) {
        this.selectedNodeId = childId
        return
      }
      // 折叠同父的其他子节点
      if (child.parentId) {
        for (const n of this.nodes) {
          if (n.parentId === child.parentId && n.id !== childId) {
            n.collapsed = true
          }
        }
      }
      // 展开选中节点（若已折叠）
      if (child.collapsed) {
        child.collapsed = false
      }
      this.selectedNodeId = childId
      // 通知画布聚焦
      this.pendingFocusNodeId = childId
    },

    /**
     * 清除待聚焦节点 ID（画布应用后调用）
     */
    clearPendingFocus(): void {
      this.pendingFocusNodeId = null
    },

    /**
     * 手动添加子节点
     */
    addManualNode(parentNodeId: string, content: string): string {
      const node = createManualNode(content, parentNodeId)
      this.nodes.push(node)
      const parent = this.nodes.find((n) => n.id === parentNodeId)
      if (parent) {
        if (!parent.childrenIds) parent.childrenIds = []
        parent.childrenIds.push(node.id)
      }
      this.dirty = true
      return node.id
    },

    /**
     * 更新节点内容
     */
    updateNodeContent(nodeId: string, content: string): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.content = content
        this.dirty = true
      }
    },

    /**
     * 更新节点状态
     */
    updateNodeStatus(nodeId: string, status: BrainstormNodeStatus): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.status = status
        this.dirty = true
      }
    },

    /**
     * 更新节点标签
     */
    updateNodeTag(nodeId: string, tag: string | undefined): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (node) {
        if (tag) node.tag = tag
        else delete node.tag
        this.dirty = true
      }
    },

    /**
     * 更新节点颜色
     */
    updateNodeColor(nodeId: string, color: string | undefined): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (node) {
        if (color) node.color = color
        else delete node.color
        this.dirty = true
      }
    },

    /**
     * 更新节点位置
     */
    updateNodePosition(nodeId: string, x: number, y: number): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.position = { x, y }
        // 位置更新不立即标记 dirty，避免拖拽时频繁保存
      }
    },

    /**
     * 删除节点（及其所有子孙节点）
     */
    removeNode(nodeId: string): void {
      if (nodeId === this.rootNode?.id) return // 根节点不可删除
      // 收集所有子孙节点 ID
      const toRemove = new Set<string>()
      const collect = (id: string) => {
        toRemove.add(id)
        const children = this.nodes.filter((n) => n.parentId === id)
        for (const child of children) collect(child.id)
      }
      collect(nodeId)
      // 从父节点的 childrenIds 中移除
      const target = this.nodes.find((n) => n.id === nodeId)
      if (target?.parentId) {
        const parent = this.nodes.find((n) => n.id === target.parentId)
        if (parent?.childrenIds) {
          parent.childrenIds = parent.childrenIds.filter((id) => id !== nodeId)
        }
      }
      // 移除节点
      this.nodes = this.nodes.filter((n) => !toRemove.has(n.id))
      if (this.selectedNodeId && toRemove.has(this.selectedNodeId)) {
        this.selectedNodeId = null
      }
      this.dirty = true
    },

    /**
     * 保留候选节点（状态改为 active）
     */
    keepCandidate(nodeId: string): void {
      this.updateNodeStatus(nodeId, 'active')
    },

    /**
     * 废弃节点
     */
    discardNode(nodeId: string): void {
      this.updateNodeStatus(nodeId, 'discarded')
    },

    /**
     * 恢复已废弃节点
     */
    restoreDiscarded(nodeId: string): void {
      this.updateNodeStatus(nodeId, 'active')
    },

    /**
     * 切换节点折叠/展开状态
     * 仅切换 collapsed 字段，不修改位置（位置由视图层增量重算）
     * @param nodeId 目标节点 ID
     */
    toggleNodeCollapse(nodeId: string): void {
      const node = this.nodes.find((n) => n.id === nodeId)
      if (!node) return
      node.collapsed = !node.collapsed
      // 折叠/展开是纯 UI 状态，不标记 dirty（不触发自动保存）
      // 由视图层在布局稳定后按需调用 saveNodeTree
    },

    /**
     * 应用默认展开深度（首次加载或需要重置时调用）
     * 深度 >= maxDepth 的节点自动设置 collapsed=true（折叠其后代）
     * 根节点深度为 0，其直接子节点深度为 1，依此类推
     * @param maxDepth 默认展开深度，默认 2（即可见深度 0~maxDepth，共 maxDepth+1 层）
     *   例如 maxDepth=2 → 根、子、孙三层可见；maxDepth=1 → 根、子两层可见
     * @param force 是否强制覆盖已有 collapsed 状态（false 时仅设置未折叠的深层节点）
     */
    applyDefaultCollapseDepth(maxDepth = 2, force = false): void {
      if (this.nodes.length === 0) return
      // 构建深度映射：根节点深度 0
      const depthMap = new Map<string, number>()
      const rootNode = this.nodes.find((n) => n.isRoot)
      if (!rootNode) return
      depthMap.set(rootNode.id, 0)
      // BFS 计算所有节点深度
      const queue: string[] = [rootNode.id]
      while (queue.length > 0) {
        const currentId = queue.shift()!
        const currentDepth = depthMap.get(currentId) ?? 0
        // 查找直接子节点
        const children = this.nodes.filter((n) => n.parentId === currentId)
        for (const child of children) {
          depthMap.set(child.id, currentDepth + 1)
          queue.push(child.id)
        }
      }
      // 应用折叠状态
      // 深度 >= maxDepth 的节点折叠（隐藏其后代），这样可见的恰好是深度 0~maxDepth-1 的节点
      // 加上深度 maxDepth 本身可见但折叠，合计可见 maxDepth+1 层（根 + 子 + ... + 第 maxDepth 层）
      for (const node of this.nodes) {
        const depth = depthMap.get(node.id) ?? 0
        if (depth >= maxDepth) {
          // 深层节点默认折叠
          if (force || node.collapsed === undefined) {
            node.collapsed = true
          }
        } else {
          // 浅层节点保持展开（仅 force 模式下重置）
          if (force) {
            node.collapsed = false
          }
        }
      }
    },

    /**
     * 刷新候选节点（删除旧的候选，重新生成）
     */
    setLayoutMode(mode: LayoutMode): void {
      this.layoutMode = mode
    },

    /**
     * 设置缩放
     */
    setZoom(zoom: number): void {
      this.zoom = Math.max(0.2, Math.min(2.5, zoom))
    },

    /**
     * 设置视口
     */
    setViewport(x: number, y: number): void {
      this.viewport = { x, y }
    },

    // ===== 内部辅助 =====

    /**
     * 从后端实体加载状态
     */
    _loadFromEntity(entity: Brainstorm): void {
      this.currentId = entity.id
      this.nodes = parseNodeTree(entity.nodeTree)
      this.tags = parseTags(entity.tags)
      this.taskId = entity.taskId
      this.conversationId = entity.conversationId
      this.title = entity.title
      this.description = entity.description || ''
      this.mode = entity.mode
      this.source = entity.source
      this.version = entity.version
      this.parentBrainstormId = entity.parentBrainstormId
      this.selectedNodeId = null
      // 恢复视口状态（zoom + 平移位置），供视图层加载时应用
      const restored = parseViewport(entity.viewport)
      this.savedViewport = restored
      if (restored) {
        this.zoom = restored.zoom
        this.viewport = { x: restored.x, y: restored.y }
      } else {
        this.zoom = 1
        this.viewport = { x: 0, y: 0 }
      }
      // 应用默认展开深度=1：深度 >= 1 的节点（子及更深）自动折叠，只显示根+子两层
      // force=false 以尊重已持久化的 collapsed 状态；新节点（collapsed=undefined）会被设置为 true
      this.applyDefaultCollapseDepth(1, false)
      // 递增加载序号，通知视图层重新布局并居中（即使加载同一方案也会触发）
      this.loadSeq++
    },

    /**
     * 重置状态
     */
    reset(): void {
      this.currentId = null
      this.nodes = []
      this.selectedNodeId = null
      this.mode = 'expand_refine'
      this.source = null
      this.taskId = null
      this.conversationId = null
      this.title = ''
      this.description = ''
      this.tags = []
      this.version = 1
      this.parentBrainstormId = null
      this.dirty = false
      this.zoom = 1
      this.viewport = { x: 0, y: 0 }
      this.savedViewport = null
      this.pendingFocusNodeId = null
    }
  }
})
