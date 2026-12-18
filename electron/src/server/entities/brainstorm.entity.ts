import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index
} from 'typeorm'

/**
 * 头脑风暴模式
 * - expand_refine: 拓展细化
 * - multi_compare: 多方案对比
 * - risk_complete: 风险补全
 */
export type BrainstormMode = 'expand_refine' | 'multi_compare' | 'risk_complete'

/**
 * 风暴来源入口
 * - project: 项目级入口
 * - task: 任务级入口
 * - conversation: 对话级入口
 * - navigation: 导航栏入口
 */
export type BrainstormSource = 'project' | 'task' | 'conversation' | 'navigation'

/**
 * 头脑风暴状态
 * - draft: 草稿（初始创建）
 * - in_progress: 进行中（正在展开头脑风暴）
 * - completed: 已完成（最终方案已生成）
 * - archived: 已归档（不再活跃）
 */
export type BrainstormStatus = 'draft' | 'in_progress' | 'completed' | 'archived'

/**
 * 节点状态
 * - candidate: 候选态（虚线半透明）
 * - active: 已保留（实色渐变+阴影）
 * - discarded: 已废弃（灰色删除线）
 * - manual: 手动新增（手写角标）
 */
export type BrainstormNodeStatus = 'candidate' | 'active' | 'discarded' | 'manual'

/**
 * 头脑风暴节点（气泡）
 */
export interface BrainstormNode {
  id: string
  parentId: string | null
  content: string
  status: BrainstormNodeStatus
  // 节点标签（如多方案对比模式下的方案名/优劣势标注）
  tag?: string
  // 节点颜色标记（用户手动标记）
  color?: string
  // AI 生成批次号（同一批生成的候选节点共享同一批次号）
  batchId?: string
  // 节点位置（仅用于持久化用户手动调整的位置，自动布局时为 null）
  position?: { x: number; y: number } | null
  // 子节点 ID 列表（冗余字段，便于快速遍历）
  childrenIds?: string[]
  // 创建时间戳
  createdAt: number
  // 是否为根节点
  isRoot?: boolean
}

/**
 * AI 历史记录条目
 */
export interface BrainstormAIHistory {
  id: string
  action: 'generate_candidates' | 'refine_scheme' | 'compare_schemes' | 'risk_complete'
  parentNodeId: string
  generatedNodeIds: string[]
  prompt: string
  mode: BrainstormMode
  timestamp: number
}

/**
 * 最终方案结构（AI 一键梳理后的结构化方案）
 */
export interface BrainstormFinalScheme {
  coreGoal: string
  modules: Array<{ name: string; description: string; nodeIds: string[] }>
  steps: Array<{ name: string; description: string; nodeIds: string[] }>
  acceptanceCriteria: string[]
  risks: Array<{ name: string; level: 'high' | 'medium' | 'low'; mitigation: string }>
  dependencies: string[]
  // 多方案对比模式下的方案对比表
  comparison?: Array<{
    scheme: string
    cost: string
    speed: string
    risk: string
    benefit: string
    recommended: boolean
  }>
  generatedAt: number
}

/**
 * 头脑风暴实体
 * 记录针对某一任务或主题展开的头脑风暴过程与结果
 */
@Entity('brainstorms')
@Index(['taskId'])
@Index(['conversationId'])
@Index(['source'])
export class Brainstorm {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 关联任务 ID（可选，自由主题风暴时为空）
  @Column({ type: 'varchar', nullable: true })
  taskId: string | null

  // 风暴主题
  @Column({ type: 'varchar' })
  title: string

  // 风暴描述（根节点上下文，如任务描述/项目目标/对话消息内容）
  @Column({ type: 'text', nullable: true })
  description: string | null

  // 风暴模式：拓展细化 / 多方案对比 / 风险补全
  @Column({ type: 'varchar' })
  mode: BrainstormMode

  // 风暴状态：草稿 / 进行中 / 已完成 / 已归档
  @Column({ type: 'varchar', default: 'draft' })
  status: BrainstormStatus

  // 风暴内容/结果（兼容旧字段，新数据用 nodeTree 存储完整树结构）
  @Column({ type: 'text' })
  content: string

  // 节点树（完整气泡树结构，JSON 字符串）
  @Column({ type: 'text', nullable: true })
  nodeTree: string | null

  // AI 历史记录（JSON 字符串数组）
  @Column({ type: 'text', nullable: true })
  aiHistory: string | null

  // 最终方案（AI 一键梳理后的结构化方案，JSON 字符串）
  @Column({ type: 'text', nullable: true })
  finalScheme: string | null

  // 映射的任务 ID 列表（方案落地为任务后的关联，JSON 字符串数组）
  @Column({ type: 'text', nullable: true })
  mappedTaskIds: string | null

  // 风暴来源入口
  @Column({ type: 'varchar', nullable: true })
  source: BrainstormSource | null

  // 标签（用户自定义分类，JSON 字符串数组）
  @Column({ type: 'text', nullable: true })
  tags: string | null

  // 版本号（用于基于历史方案衍生新版本）
  @Column({ type: 'int', default: 1 })
  version: number

  // 父风暴 ID（基于历史方案衍生时指向原方案）
  @Column({ type: 'varchar', nullable: true })
  parentBrainstormId: string | null

  // 关联对话 ID（可选）
  @Column({ type: 'varchar', nullable: true })
  conversationId: string | null

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
