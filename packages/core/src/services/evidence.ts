import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { and, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm'
import {
  type AddEvidenceInput,
  type DeleteEvidenceInput,
  type Evidence,
  type ListEvidenceInput,
  type PageResult,
  type UploadEvidenceInput,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import { acceptanceCriteria, artifacts, evidence, issues } from '../db/schema'
import { decodeListCursor, encodeListCursor, newId, toSafeFileStem } from '../util'
import { assertExpectedRevision, getTaskOrThrow, writeAudit } from './shared'

export const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.log': 'text/plain',
  '.zip': 'application/zip',
  '.html': 'text/html',
  '.htm': 'text/html'
}

function detectMime(filename: string): string {
  return MIME_BY_EXTENSION[path.extname(filename).toLowerCase()] ?? 'application/octet-stream'
}

function loadEvidenceDto(ctx: CoreContext, evidenceId: string): Evidence | null {
  const row = ctx.db.select().from(evidence).where(eq(evidence.id, evidenceId)).get()
  if (!row) return null
  const artifact = row.artifactId
    ? (ctx.db.select().from(artifacts).where(eq(artifacts.id, row.artifactId)).get() ?? null)
    : null
  return { ...row, artifact }
}

function validateReferences(
  ctx: CoreContext,
  taskId: string,
  issueId: string | undefined,
  criterionId: string | undefined
): void {
  if (issueId) {
    const issue = ctx.db.select().from(issues).where(eq(issues.id, issueId)).get()
    if (!issue || issue.taskId !== taskId) {
      throw new FlowTaskError('VALIDATION_FAILED', '问题不属于该任务')
    }
  }
  if (criterionId) {
    const criterion = ctx.db
      .select()
      .from(acceptanceCriteria)
      .where(eq(acceptanceCriteria.id, criterionId))
      .get()
    if (!criterion || criterion.taskId !== taskId) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收标准不属于该任务')
    }
  }
}

export function cleanupUnreferencedArtifacts(ctx: CoreContext, artifactIds: string[]): void {
  const ids = [...new Set(artifactIds.filter(Boolean))]
  if (ids.length === 0) return
  const rows = ctx.db.select().from(artifacts).where(inArray(artifacts.id, ids)).all()
  if (rows.length === 0) return
  const referenced = ctx.db
    .select({ artifactId: evidence.artifactId })
    .from(evidence)
    .where(inArray(evidence.artifactId, ids))
    .all()
    .map((row) => row.artifactId)
  const stillReferenced = new Set(referenced.filter((id): id is string => Boolean(id)))
  for (const artifact of rows) {
    if (stillReferenced.has(artifact.id)) continue
    const absolutePath = path.resolve(ctx.dataDir, artifact.relativePath)
    const root = path.resolve(ctx.dataDir)
    if (absolutePath.startsWith(`${root}${path.sep}`)) {
      try {
        fs.rmSync(absolutePath, { force: true })
      } catch {
        // 文件清理失败不影响元数据清理
      }
    }
    ctx.db.delete(artifacts).where(eq(artifacts.id, artifact.id)).run()
  }
}

export class EvidenceService {
  constructor(private readonly ctx: CoreContext) {}

  list(input: ListEvidenceInput): Evidence[] {
    getTaskOrThrow(this.ctx, input.taskId)
    const rows = this.ctx.db
      .select({ evidence, artifact: artifacts })
      .from(evidence)
      .leftJoin(artifacts, eq(evidence.artifactId, artifacts.id))
      .where(eq(evidence.taskId, input.taskId))
      .orderBy(desc(evidence.createdAt), desc(evidence.id))
      .all()
    return rows.map((row) => ({ ...row.evidence, artifact: row.artifact ?? null }))
  }

  /** 移动端只读分页：不改变桌面/API/MCP 既有 list() 的完整列表语义。 */
  listPage(input: { taskId: string; cursor?: string; limit?: number }): PageResult<Evidence> {
    getTaskOrThrow(this.ctx, input.taskId)
    const cursor = decodeListCursor(input.cursor)
    const conditions: SQL[] = [eq(evidence.taskId, input.taskId)]
    if (cursor) {
      const condition = or(
        lt(evidence.createdAt, cursor.createdAt),
        and(eq(evidence.createdAt, cursor.createdAt), lt(evidence.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100)
    const rows = this.ctx.db
      .select({ evidence, artifact: artifacts })
      .from(evidence)
      .leftJoin(artifacts, eq(evidence.artifactId, artifacts.id))
      .where(and(...conditions))
      .orderBy(desc(evidence.createdAt), desc(evidence.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page.map((row) => ({ ...row.evidence, artifact: row.artifact ?? null })),
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.evidence.createdAt, id: last.evidence.id })
          : null
    }
  }

  add(input: AddEvidenceInput, wc: WriteContext, expectedTaskRevision?: number): Evidence {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      assertExpectedRevision('任务', task.revision, expectedTaskRevision)
      validateReferences(this.ctx, input.taskId, input.issueId, input.criterionId)
      const content = input.content.trim()
      if (input.kind === 'link') {
        let url: URL
        try {
          url = new URL(content)
        } catch {
          throw new FlowTaskError('VALIDATION_FAILED', '证据链接不是合法 URL')
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          throw new FlowTaskError('VALIDATION_FAILED', '证据链接只允许 http 或 https')
        }
      }
      const id = newId()
      const now = this.ctx.nowIso()
      this.ctx.db
        .insert(evidence)
        .values({
          id,
          taskId: input.taskId,
          issueId: input.issueId ?? null,
          criterionId: input.criterionId ?? null,
          kind: input.kind,
          title: input.title.trim(),
          content,
          artifactId: null,
          source: wc.source,
          createdAt: now
        })
        .run()
      const dto = loadEvidenceDto(this.ctx, id)
      writeAudit(this.ctx, {
        entityType: 'evidence',
        entityId: id,
        action: 'evidence.create',
        summary: `添加${input.kind === 'link' ? '链接' : '笔记'}证据「${input.title.trim()}」`,
        before: null,
        after: dto,
        wc
      })
      this.ctx.emitEvent('evidence.changed', 'evidence.create', wc.source, id, [input.taskId], wc.actor)
      return dto ?? this.mustGet(id)
    })
  }

  uploadFile(input: UploadEvidenceInput, sourcePath: string, wc: WriteContext): Evidence {
    if (wc.source !== 'ui') {
      throw new FlowTaskError('FORBIDDEN', '附件只能通过界面选择并上传')
    }
    const absoluteSource = path.resolve(sourcePath)
    let stat: fs.Stats
    try {
      stat = fs.statSync(absoluteSource)
    } catch {
      throw new FlowTaskError('VALIDATION_FAILED', '所选附件不存在')
    }
    if (!stat.isFile()) throw new FlowTaskError('VALIDATION_FAILED', '所选路径不是文件')
    if (stat.size > MAX_ARTIFACT_BYTES) {
      throw new FlowTaskError('VALIDATION_FAILED', '附件超过 25MB 大小限制')
    }
    getTaskOrThrow(this.ctx, input.taskId)
    validateReferences(this.ctx, input.taskId, input.issueId, input.criterionId)
    const originalName = path.basename(absoluteSource)
    const artifactId = newId()
    const safeName = toSafeFileStem(originalName)
    const relativePath = path.posix.join('artifacts', artifactId, safeName)
    const absoluteTarget = path.join(this.ctx.dataDir, 'artifacts', artifactId, safeName)
    const bytes = fs.readFileSync(absoluteSource)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    fs.mkdirSync(path.dirname(absoluteTarget), { recursive: true })
    fs.writeFileSync(absoluteTarget, bytes)
    try {
      return this.ctx.runWrite(() => {
        const now = this.ctx.nowIso()
        this.ctx.db
          .insert(artifacts)
          .values({
            id: artifactId,
            originalName,
            mime: detectMime(originalName),
            size: stat.size,
            sha256,
            relativePath,
            createdAt: now
          })
          .run()
        const id = newId()
        const title = input.title?.trim() || originalName
        this.ctx.db
          .insert(evidence)
          .values({
            id,
            taskId: input.taskId,
            issueId: input.issueId ?? null,
            criterionId: input.criterionId ?? null,
            kind: 'file',
            title,
            content: originalName,
            artifactId,
            source: wc.source,
            createdAt: now
          })
          .run()
        const dto = loadEvidenceDto(this.ctx, id)
        writeAudit(this.ctx, {
          entityType: 'evidence',
          entityId: id,
          action: 'evidence.upload',
          summary: `上传附件证据「${title}」`,
          before: null,
          after: dto,
          wc
        })
        this.ctx.emitEvent('evidence.changed', 'evidence.upload', wc.source, id, [input.taskId], wc.actor)
        return dto ?? this.mustGet(id)
      })
    } catch (error) {
      fs.rmSync(absoluteTarget, { force: true })
      fs.rmSync(path.dirname(absoluteTarget), { recursive: true, force: true })
      throw error
    }
  }

  delete(input: DeleteEvidenceInput, wc: WriteContext): void {
    let artifactIds: string[] = []
    this.ctx.runWrite(() => {
      const row = this.ctx.db.select().from(evidence).where(eq(evidence.id, input.evidenceId)).get()
      if (!row) throw new FlowTaskError('NOT_FOUND', '证据不存在')
      const dto = loadEvidenceDto(this.ctx, row.id)
      if (row.artifactId) artifactIds = [row.artifactId]
      this.ctx.db.delete(evidence).where(eq(evidence.id, row.id)).run()
      writeAudit(this.ctx, {
        entityType: 'evidence',
        entityId: row.id,
        action: 'evidence.delete',
        summary: `删除证据「${row.title}」`,
        before: dto,
        after: null,
        wc
      })
      this.ctx.emitEvent('evidence.changed', 'evidence.delete', wc.source, row.id, [row.taskId], wc.actor)
    })
    cleanupUnreferencedArtifacts(this.ctx, artifactIds)
  }

  private mustGet(evidenceId: string): Evidence {
    const dto = loadEvidenceDto(this.ctx, evidenceId)
    if (!dto) throw new FlowTaskError('NOT_FOUND', '证据不存在')
    return dto
  }
}
