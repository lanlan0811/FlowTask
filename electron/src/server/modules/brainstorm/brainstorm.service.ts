import { Injectable } from '@nestjs/common'
import { Repository, Like } from 'typeorm'
import { Brainstorm } from '../../entities/brainstorm.entity'
import {
  type BrainstormNode,
  type BrainstormAIHistory,
  type BrainstormFinalScheme,
  type BrainstormMode,
  type BrainstormSource
} from '../../entities/brainstorm.entity'
import {
  CreateBrainstormDto,
  UpdateBrainstormDto,
  QueryBrainstormDto,
  ForkBrainstormDto
} from './brainstorm.dto'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

@Injectable()
export class BrainstormService {
  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get repository(): Repository<Brainstorm> {
    return this.dsm.getRepository(Brainstorm)
  }

  /**
   * 创建头脑风暴
   */
  async create(dto: CreateBrainstormDto): Promise<Brainstorm> {
    const entity = this.repository.create({
      title: dto.title,
      description: dto.description || null,
      taskId: dto.taskId || null,
      mode: dto.mode || 'expand_refine',
      content: dto.content || '',
      source: dto.source || null,
      conversationId: dto.conversationId || null,
      tags: dto.tags ? JSON.stringify(dto.tags) : null,
      nodeTree: dto.nodeTree ? JSON.stringify(dto.nodeTree) : null,
      aiHistory: null,
      finalScheme: null,
      mappedTaskIds: null,
      version: 1,
      parentBrainstormId: dto.parentBrainstormId || null
    })
    return this.repository.save(entity)
  }

  /**
   * 获取详情
   */
  async findOne(id: string): Promise<Brainstorm | null> {
    return this.repository.findOne({ where: { id } })
  }

  /**
   * 列表查询
   */
  async list(query: QueryBrainstormDto): Promise<Brainstorm[]> {
    const where: Record<string, unknown> = {}
    if (query.taskId) where.taskId = query.taskId
    if (query.conversationId) where.conversationId = query.conversationId
    if (query.source) where.source = query.source
    if (query.tag) where.tags = Like(`%"${query.tag}"%`)
    if (query.archivedOnly) where.finalScheme = Like('%coreGoal%')

    return this.repository.find({
      where,
      order: { updatedAt: 'DESC' }
    })
  }

  /**
   * 更新
   */
  async update(id: string, dto: UpdateBrainstormDto): Promise<Brainstorm> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }

    if (dto.title !== undefined) entity.title = dto.title
    if (dto.description !== undefined) entity.description = dto.description
    if (dto.mode !== undefined) entity.mode = dto.mode
    if (dto.status !== undefined) entity.status = dto.status
    if (dto.content !== undefined) entity.content = dto.content
    if (dto.nodeTree !== undefined) entity.nodeTree = JSON.stringify(dto.nodeTree)
    if (dto.aiHistory !== undefined) entity.aiHistory = JSON.stringify(dto.aiHistory)
    if (dto.finalScheme !== undefined) entity.finalScheme = JSON.stringify(dto.finalScheme)
    if (dto.mappedTaskIds !== undefined) entity.mappedTaskIds = JSON.stringify(dto.mappedTaskIds)
    if (dto.tags !== undefined) entity.tags = JSON.stringify(dto.tags)
    if (dto.version !== undefined) entity.version = dto.version

    return this.repository.save(entity)
  }

  /**
   * 删除
   */
  async remove(id: string): Promise<void> {
    await this.repository.delete(id)
  }

  /**
   * 衍生新版本（基于已有方案创建新版本）
   */
  async fork(id: string, dto: ForkBrainstormDto): Promise<Brainstorm> {
    const source = await this.repository.findOne({ where: { id } })
    if (!source) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }

    const newEntity = this.repository.create({
      title: dto.title || `${source.title} (副本)`,
      description: source.description,
      taskId: source.taskId,
      mode: source.mode,
      content: source.content,
      source: source.source,
      conversationId: source.conversationId,
      tags: source.tags,
      nodeTree: dto.inheritNodeTree !== false ? source.nodeTree : null,
      aiHistory: source.aiHistory,
      finalScheme: null, // 新版本不继承最终方案，需重新梳理
      mappedTaskIds: null,
      version: source.version + 1,
      parentBrainstormId: source.id
    })
    return this.repository.save(newEntity)
  }

  /**
   * 更新节点树（专用接口，避免全量更新）
   */
  async updateNodeTree(id: string, nodeTree: BrainstormNode[]): Promise<Brainstorm> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }
    entity.nodeTree = JSON.stringify(nodeTree)
    return this.repository.save(entity)
  }

  /**
   * 追加 AI 历史记录
   */
  async appendAIHistory(id: string, history: BrainstormAIHistory): Promise<Brainstorm> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }
    const existing: BrainstormAIHistory[] = entity.aiHistory
      ? JSON.parse(entity.aiHistory)
      : []
    existing.push(history)
    entity.aiHistory = JSON.stringify(existing)
    return this.repository.save(entity)
  }

  /**
   * 保存最终方案
   */
  async saveFinalScheme(id: string, scheme: BrainstormFinalScheme): Promise<Brainstorm> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }
    entity.finalScheme = JSON.stringify(scheme)
    return this.repository.save(entity)
  }

  /**
   * 更新映射的任务 ID 列表
   */
  async updateMappedTaskIds(id: string, taskIds: string[]): Promise<Brainstorm> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`Brainstorm with id "${id}" not found`)
    }
    entity.mappedTaskIds = JSON.stringify(taskIds)
    return this.repository.save(entity)
  }

  /**
   * 按任务 ID 查询关联的风暴
   */
  async listByTask(taskId: string): Promise<Brainstorm[]> {
    return this.repository.find({
      where: { taskId },
      order: { updatedAt: 'DESC' }
    })
  }

  /**
   * 按来源查询
   */
  async listBySource(source: BrainstormSource): Promise<Brainstorm[]> {
    return this.repository.find({
      where: { source },
      order: { updatedAt: 'DESC' }
    })
  }

  /**
   * 按模式查询
   */
  async listByMode(mode: BrainstormMode): Promise<Brainstorm[]> {
    return this.repository.find({
      where: { mode },
      order: { updatedAt: 'DESC' }
    })
  }
}
