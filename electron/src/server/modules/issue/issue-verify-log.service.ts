import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common'
import { Repository, Between } from 'typeorm'
import { Issue, IssueSeverity } from '../../entities/issue.entity'
import { IssueVerifyLog, VerifyMethod } from '../../entities/issue-verify-log.entity'
import { join } from 'path'
import { getDataDir } from '../../paths'
import * as fs from 'fs'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

/**
 * 混合验收配置：哪些严重级别需要人工验收（默认硬编码值，最低优先级）
 */
const DEFAULT_MANUAL_VERIFY_SEVERITIES: IssueSeverity[] = ['fatal', 'serious']

/**
 * 所有合法的严重级别，用于校验配置入参
 */
const VALID_SEVERITIES: IssueSeverity[] = ['fatal', 'serious', 'normal', 'suggestion']

/**
 * 配置文件名（存放在用户数据目录下）
 */
const CONFIG_FILE_NAME = 'issue-verify-config.json'

/**
 * 环境变量名：逗号分隔的严重级别，如 "fatal,serious"
 */
const ENV_VAR_NAME = 'AI_MANUAL_VERIFY_SEVERITIES'

/**
 * 混合验收配置文件结构
 */
interface IssueVerifyConfig {
  /** 需要人工验收的严重级别列表 */
  manualVerifySeverities: IssueSeverity[]
  /** 最近一次更新时间（ISO 字符串） */
  updatedAt: string
}

/**
 * 查询验收记录的参数
 */
export interface QueryVerifyLogsParams {
  taskId?: string
  issueId?: string
  method?: VerifyMethod
  passed?: boolean
  startTime?: Date
  endTime?: Date
  limit?: number
  offset?: number
}

/**
 * 混合验收服务
 * 实现 AI 自验 + 用户抽查 + 核心问题人工验收的混合验收模式
 */
@Injectable()
export class IssueVerifyLogService {
  private readonly logger = new Logger(IssueVerifyLogService.name)

  /**
   * 当前生效的人工验收严重级别缓存（来自配置文件或 setter 更新）
   * 懒加载：首次访问时从配置文件或默认值加载
   * 注意：环境变量优先级更高，getter 会优先返回环境变量的值
   */
  private cachedSeverities: IssueSeverity[] | null = null

  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get verifyLogRepository(): Repository<IssueVerifyLog> {
    return this.dsm.getRepository(IssueVerifyLog)
  }
  private get issueRepository(): Repository<Issue> {
    return this.dsm.getRepository(Issue)
  }

  /**
   * 获取配置文件的完整路径（数据目录下）
   */
  private getConfigFilePath(): string {
    return join(getDataDir(), CONFIG_FILE_NAME)
  }

  /**
   * 从环境变量解析严重级别列表
   * 格式：逗号分隔，如 "fatal,serious"
   * @returns 解析出的合法严重级别列表；若环境变量未设置或全部非法则返回 null
   */
  private parseFromEnvVar(): IssueSeverity[] | null {
    const raw = process.env[ENV_VAR_NAME]
    if (!raw || !raw.trim()) {
      return null
    }
    const severities = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
    // 过滤掉非法值
    const valid = severities.filter((s): s is IssueSeverity =>
      VALID_SEVERITIES.includes(s as IssueSeverity)
    )
    return valid.length > 0 ? valid : null
  }

  /**
   * 从配置文件加载严重级别列表
   * @returns 解析出的合法严重级别列表；若文件不存在或解析失败则返回 null
   */
  private loadConfigFromFile(): IssueSeverity[] | null {
    try {
      const configPath = this.getConfigFilePath()
      if (!fs.existsSync(configPath)) {
        return null
      }
      const content = fs.readFileSync(configPath, 'utf-8')
      const config = JSON.parse(content) as IssueVerifyConfig
      if (!Array.isArray(config.manualVerifySeverities)) {
        return null
      }
      // 过滤非法值
      const valid = config.manualVerifySeverities.filter(
        (s): s is IssueSeverity => VALID_SEVERITIES.includes(s as IssueSeverity)
      )
      return valid.length > 0 ? valid : null
    } catch (err) {
      this.logger.warn(`读取混合验收配置文件失败，将使用默认值: ${err}`)
      return null
    }
  }

  /**
   * 加载配置（不含环境变量）：配置文件 > 默认值
   * 用于初始化缓存
   */
  private loadConfigForCache(): IssueSeverity[] {
    const fromFile = this.loadConfigFromFile()
    if (fromFile) {
      this.logger.log(`从配置文件加载混合验收配置: ${fromFile.join(',')}`)
      return fromFile
    }
    return [...DEFAULT_MANUAL_VERIFY_SEVERITIES]
  }

  /**
   * 将配置持久化到配置文件
   */
  private saveConfigToFile(severities: IssueSeverity[]): void {
    try {
      const configPath = this.getConfigFilePath()
      const config: IssueVerifyConfig = {
        manualVerifySeverities: severities,
        updatedAt: new Date().toISOString()
      }
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8')
    } catch (err) {
      this.logger.error(`保存混合验收配置文件失败: ${err}`)
      throw err
    }
  }

  /**
   * 场景1：AI 自验（高效模式）
   * Vibe Coding 根据问题验收标准自查后上报结果
   * - 自验通过：状态变为 verified（但 fatal/serious 需人工复核，仅记录自验结果）
   * - 自验未通过：状态回退到 fixing，追加上下文
   */
  async aiSelfCheck(
    issueId: string,
    passed: boolean,
    notes?: string,
    contextAppend?: string
  ): Promise<{ issue: Issue; log: IssueVerifyLog; needsManualVerify: boolean }> {
    const issue = await this.issueRepository.findOne({ where: { id: issueId } })
    if (!issue) {
      throw new NotFoundException(`Issue with id "${issueId}" not found`)
    }

    // 记录 AI 自验日志
    const log = this.verifyLogRepository.create({
      issueId,
      taskId: issue.taskId,
      method: 'ai_self',
      passed,
      notes: notes || null,
      verifier: 'ai'
    })
    await this.verifyLogRepository.save(log)

    // 判断是否需要人工复核
    const needsManualVerify = this.needsManualVerification(issue.severity)

    if (passed) {
      if (needsManualVerify) {
        // 核心问题：AI 自验通过但需要人工复核，状态保持 fixing（等待人工验收）
        // 仅记录 AI 自验结果，不改变状态
        this.logger.log(
          `问题 ${issueId}（${issue.severity}）AI 自验通过，等待人工复核`
        )
      } else {
        // 非核心问题：AI 自验通过即视为已验证
        issue.status = 'verified'
        issue.accepted = true
        issue.acceptanceMode = 'ai_self'
        issue.fixedAt = new Date()
        await this.issueRepository.save(issue)
      }
    } else {
      // AI 自验未通过：回退到修复中，追加上下文
      issue.status = 'fixing'
      issue.accepted = false
      issue.acceptanceMode = 'ai_self'
      if (contextAppend) {
        issue.appendContextEntry({
          timestamp: new Date().toISOString(),
          source: 'ai_self_check',
          content: contextAppend
        })
      }
      await this.issueRepository.save(issue)
    }

    return { issue, log, needsManualVerify }
  }

  /**
   * 场景2：用户抽查
   * 用户查询 AI 自验记录，可标记抽查结果（确认/打回）
   */
  async userSpotCheck(
    issueId: string,
    passed: boolean,
    verifier: string,
    notes?: string
  ): Promise<{ issue: Issue; log: IssueVerifyLog }> {
    const issue = await this.issueRepository.findOne({ where: { id: issueId } })
    if (!issue) {
      throw new NotFoundException(`Issue with id "${issueId}" not found`)
    }

    // 记录用户抽查日志
    const log = this.verifyLogRepository.create({
      issueId,
      taskId: issue.taskId,
      method: 'user_spot',
      passed,
      notes: notes || null,
      verifier
    })
    await this.verifyLogRepository.save(log)

    // 用户抽查未通过：回退到修复中
    if (!passed) {
      issue.status = 'fixing'
      issue.accepted = false
      await this.issueRepository.save(issue)
    }

    return { issue, log }
  }

  /**
   * 场景3：核心问题人工验收（可信模式）
   * fatal、serious 级别问题强制人工验收
   * 状态流转 verified → completed 必须有人工验收确认
   */
  async manualVerify(
    issueId: string,
    passed: boolean,
    verifier: string,
    notes?: string
  ): Promise<{ issue: Issue; log: IssueVerifyLog }> {
    const issue = await this.issueRepository.findOne({ where: { id: issueId } })
    if (!issue) {
      throw new NotFoundException(`Issue with id "${issueId}" not found`)
    }

    // 校验：核心问题必须使用人工验收
    if (this.needsManualVerification(issue.severity)) {
      // 核心问题：必须经过人工验收才能进入 verified/completed
      if (passed) {
        issue.status = 'verified'
        issue.accepted = true
        issue.acceptanceMode = 'user_manual'
        issue.fixedAt = new Date()
      } else {
        // 人工验收未通过：回退到修复中
        issue.status = 'fixing'
        issue.accepted = false
        issue.acceptanceMode = 'user_manual'
      }
    } else {
      // 非核心问题：人工验收直接判定
      if (passed) {
        issue.status = 'verified'
        issue.accepted = true
        issue.acceptanceMode = 'user_manual'
        issue.fixedAt = new Date()
      } else {
        issue.status = 'fixing'
        issue.accepted = false
        issue.acceptanceMode = 'user_manual'
      }
    }

    await this.issueRepository.save(issue)

    // 记录人工验收日志
    const log = this.verifyLogRepository.create({
      issueId,
      taskId: issue.taskId,
      method: 'user_manual',
      passed,
      notes: notes || null,
      verifier
    })
    await this.verifyLogRepository.save(log)

    return { issue, log }
  }

  /**
   * 查询验收记录列表（供用户抽查）
   */
  async findVerifyLogs(params: QueryVerifyLogsParams): Promise<{ items: IssueVerifyLog[]; total: number }> {
    const qb = this.verifyLogRepository.createQueryBuilder('log')

    if (params.taskId) {
      qb.andWhere('log.taskId = :taskId', { taskId: params.taskId })
    }
    if (params.issueId) {
      qb.andWhere('log.issueId = :issueId', { issueId: params.issueId })
    }
    if (params.method) {
      qb.andWhere('log.method = :method', { method: params.method })
    }
    if (params.passed !== undefined) {
      qb.andWhere('log.passed = :passed', { passed: params.passed })
    }
    if (params.startTime && params.endTime) {
      qb.andWhere('log.createdAt BETWEEN :startTime AND :endTime', {
        startTime: params.startTime,
        endTime: params.endTime
      })
    }

    qb.orderBy('log.createdAt', 'DESC')

    const limit = params.limit || 50
    const offset = params.offset || 0
    qb.take(limit).skip(offset)

    const [items, total] = await qb.getManyAndCount()
    return { items, total }
  }

  /**
   * 判断指定严重级别是否需要人工验收
   * 根据当前配置（环境变量 > 配置文件 > 默认值）判定
   */
  needsManualVerification(severity: IssueSeverity): boolean {
    return this.getManualVerifySeverities().includes(severity)
  }

  /**
   * 获取当前混合验收配置
   * 优先级：环境变量 AI_MANUAL_VERIFY_SEVERITIES > 配置文件 > 默认硬编码值
   * @returns 需要人工验收的严重级别列表（副本，外部修改不影响内部状态）
   */
  getManualVerifySeverities(): IssueSeverity[] {
    // 1. 环境变量优先级最高（每次都检查，因为环境变量可能在运行时变化）
    const fromEnv = this.parseFromEnvVar()
    if (fromEnv) {
      return [...fromEnv]
    }

    // 2. 缓存（来自配置文件或 setter 更新），懒加载
    if (this.cachedSeverities === null) {
      this.cachedSeverities = this.loadConfigForCache()
    }
    return [...this.cachedSeverities]
  }

  /**
   * 更新混合验收配置
   * 更新内存缓存并持久化到配置文件，下次调用 getManualVerifySeverities 立即返回新值
   *
   * 注意：
   * - 若设置了环境变量 AI_MANUAL_VERIFY_SEVERITIES，则环境变量优先级更高，
   *   此方法仍会持久化到配置文件，但 getManualVerifySeverities 会返回环境变量的值，
   *   直到环境变量被移除后配置文件才生效。
   * - 入参会进行校验和去重，非法值将抛出 BadRequestException
   *
   * @param severities 需要人工验收的严重级别列表
   * @returns 更新后的严重级别列表（副本）
   */
  setManualVerifySeverities(severities: string[]): IssueSeverity[] {
    // 校验入参
    if (!Array.isArray(severities)) {
      throw new BadRequestException('manualVerifySeverities 必须是数组')
    }

    // 逐项校验并去重
    const validSeverities: IssueSeverity[] = []
    for (const s of severities) {
      if (typeof s !== 'string') {
        throw new BadRequestException(`严重级别必须是字符串: ${String(s)}`)
      }
      const trimmed = s.trim()
      if (!VALID_SEVERITIES.includes(trimmed as IssueSeverity)) {
        throw new BadRequestException(
          `无效的严重级别: "${trimmed}"，合法值为: ${VALID_SEVERITIES.join(', ')}`
        )
      }
      if (!validSeverities.includes(trimmed as IssueSeverity)) {
        validSeverities.push(trimmed as IssueSeverity)
      }
    }

    // 更新内存缓存（立即生效）
    this.cachedSeverities = validSeverities

    // 持久化到配置文件
    this.saveConfigToFile(validSeverities)

    this.logger.log(`混合验收配置已更新: ${validSeverities.join(',')}`)

    return [...validSeverities]
  }
}
