import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index
} from 'typeorm'
import { Task } from './task.entity'
import { IssueAcceptanceCriterion } from './issue-acceptance-criterion.entity'

/**
 * 问题严重级别
 * - fatal: 致命（阻断核心流程，必须立即修复）
 * - serious: 严重（影响核心功能，优先修复）
 * - normal: 一般（影响次要功能，正常排期）
 * - suggestion: 建议（改进性建议，可延后处理）
 */
export type IssueSeverity = 'fatal' | 'serious' | 'normal' | 'suggestion'

/**
 * 问题状态
 * - pending: 待修复
 * - fixing: 修复中
 * - verified: 已验证（修复完成且通过验收）
 * - completed: 完成（已闭环）
 */
export type IssueStatus = 'pending' | 'fixing' | 'verified' | 'completed'

/**
 * 验收模式
 * - ai_self: AI 自验（高效模式）
 * - user_spot: 用户抽查
 * - user_manual: 人工验收（可信模式，致命/严重级别强制使用）
 */
export type IssueAcceptanceMode = 'ai_self' | 'user_spot' | 'user_manual'

/**
 * 上下文历史条目：修复失败时自动补充的新上下文信息
 */
export interface IssueContextEntry {
  /** 时间戳 */
  timestamp: string
  /** 触发来源（如 'ai_self_check'、'user_reject'） */
  source: string
  /** 补充的上下文内容 */
  content: string
}

@Entity('issues')
@Index(['taskId'])
@Index(['status'])
@Index(['severity'])
export class Issue {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 关联任务 ID（外键）
  @Column({ type: 'varchar' })
  taskId: string

  // 问题简要描述
  @Column({ type: 'varchar' })
  title: string

  // 问题完整上下文
  @Column({ type: 'text' })
  description: string

  // 严重级别：致命 / 严重 / 一般 / 建议
  @Column({ type: 'varchar', default: 'normal' })
  severity: IssueSeverity

  // 状态：待修复 / 修复中 / 已验证 / 完成
  @Column({ type: 'varchar', default: 'pending' })
  status: IssueStatus

  // 问题验收标准（旧字段，保留兼容旧数据。新数据请使用 acceptanceCriteriaList 关系字段）
  @Column({ type: 'text', nullable: true })
  acceptanceCriteria: string | null

  // 验收标准列表（一对多，一个 Issue 可拥有多条独立验收标准）
  @OneToMany(() => IssueAcceptanceCriterion, (criterion) => criterion.issue, {
    cascade: true
  })
  acceptanceCriteriaList: IssueAcceptanceCriterion[]

  // 验收模式：AI 自验 / 用户抽查 / 人工验收
  @Column({ type: 'varchar', default: 'ai_self' })
  acceptanceMode: IssueAcceptanceMode

  // 是否已通过验收
  @Column({ type: 'boolean', default: false })
  accepted: boolean

  // 上下文累积：修复失败时自动补充的新上下文信息（JSON 数组）
  @Column({ type: 'text', nullable: true })
  contextHistory: string | null

  // 排序字段：按优先级展示时使用（致命=0、严重=1、一般=2、建议=3，同级按创建时间）
  @Column({ type: 'integer', default: 0 })
  order: number

  // 关联任务（多对一）
  @ManyToOne(() => Task, (task) => task.issues, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'taskId', referencedColumnName: 'id' })
  task: Task

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date

  // 修复完成时间（状态进入 verified/completed 时写入）
  @Column({ type: Date, nullable: true })
  fixedAt: Date | null

  /**
   * 解析 contextHistory 字段为结构化数组
   * 数据库中以 JSON 字符串形式存储，读取时反序列化
   */
  getContextHistory(): IssueContextEntry[] {
    if (!this.contextHistory) return []
    try {
      const parsed = JSON.parse(this.contextHistory)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  /**
   * 追加一条上下文历史条目
   * 修复失败时调用，自动累积新上下文信息
   */
  appendContextEntry(entry: IssueContextEntry): void {
    const history = this.getContextHistory()
    history.push(entry)
    this.contextHistory = JSON.stringify(history)
  }
}
