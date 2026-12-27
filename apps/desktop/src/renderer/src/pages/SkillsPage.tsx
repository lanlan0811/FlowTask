import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  FileText,
  Fingerprint,
  ListTree,
  Lock,
  ShieldCheck
} from 'lucide-react'
import { toast } from 'sonner'
import { Markdown } from '@/components/common/Markdown'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { copyText, errorMessage, formatBytes } from '@/lib/format'
import {
  extractMarkdownHeadings,
  stripMarkdownFrontmatter
} from '@/lib/markdown-headings'

const GUIDE_STEPS = [
  {
    title: '复制原文或保存归档',
    description:
      '复制原文会包含完整 frontmatter 与归属标记；ZIP 归档解压后只有 flowtask/SKILL.md。'
  },
  {
    title: '交给支持 Skill 的 Agent',
    description:
      '可将解压后的目录放入 Agent 的全局 skills 目录，或直接使用 MCP 配置页的一键安装。'
  },
  {
    title: '核对状态并新开对话',
    description:
      '在 MCP 配置页确认安装状态；安装后新开对话，必要时完全退出并重启 Agent。'
  }
] as const

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function SkillsPage() {
  const [copying, setCopying] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const docQuery = useQuery({
    queryKey: ['skillDocs'],
    queryFn: () => window.flowtask.skillDocs.get({})
  })
  const doc = docQuery.data
  const body = useMemo(
    () => (doc ? stripMarkdownFrontmatter(doc.content) : ''),
    [doc]
  )
  const headings = useMemo(
    () =>
      extractMarkdownHeadings(body).filter(
        (heading) => heading.level >= 2 && heading.level <= 3
      ),
    [body]
  )

  const copyRaw = async () => {
    if (!doc || copying) return
    setCopying(true)
    try {
      const ok = await copyText(doc.content)
      if (ok) toast.success('Skill 原文已复制')
      else toast.error('复制失败，请重试')
    } finally {
      setCopying(false)
    }
  }

  const downloadZip = async () => {
    if (!doc || downloading) return
    setDownloading(true)
    try {
      const result = await window.flowtask.skillDocs.downloadZip({})
      if (!result.cancelled) {
        toast.success(`已保存 ${result.archive.fileName}`)
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setDownloading(false)
    }
  }

  const jumpToHeading = (id: string) => {
    const target = document.getElementById(id)
    if (!target) return
    target.tabIndex = -1
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    })
    target.focus({ preventScroll: true })
  }

  const ready = Boolean(doc)

  return (
    <div className="ft-content h-full ft-skill-page">
      <div className="ft-page-head ft-skill-hero">
        <div>
          <span className="ft-skill-eyebrow">
            <BookOpen className="ts-icon" />
            资源 · 技能
          </span>
          <h2>FlowTask 技能</h2>
          <p>
            内置 <code>flowtask</code> Skill 的原始文档。页面展示、原文复制、ZIP
            归档与“MCP 配置”页的一键安装共用同一份内置源文件。
          </p>
          <div className="ft-skill-summary">
            <span className="ft-skill-summary__item">
              <Lock className="ts-icon" />
              只读内置源文件
            </span>
            <span className="ft-skill-summary__item">
              <Fingerprint className="ts-icon" />
              原文与落盘 Markdown 逐字节一致
            </span>
            <span className="ft-skill-summary__item">
              <FileArchive className="ts-icon" />
              单文件标准 ZIP
            </span>
          </div>
        </div>
        <div className="ft-btnrow">
          <button
            type="button"
            className="ts-btn ts-btn--secondary ts-btn--sm"
            onClick={() => void copyRaw()}
            disabled={!ready || copying}
            data-testid="skill-copy"
          >
            <Copy className="ts-icon" aria-hidden="true" />
            {copying ? '复制中…' : '复制原文'}
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary ts-btn--sm"
            onClick={() => void downloadZip()}
            disabled={!ready || downloading}
            data-testid="skill-download"
          >
            <Download className="ts-icon" aria-hidden="true" />
            {downloading ? '等待保存…' : '保存 ZIP 归档'}
          </button>
        </div>
      </div>

      {docQuery.isLoading ? (
        <div className="ft-card">
          <LoadingState label="加载 Skill 文档…" />
        </div>
      ) : docQuery.isError || !doc ? (
        <div className="ft-card">
          <ErrorState
            message={errorMessage(docQuery.error)}
            onRetry={() => void docQuery.refetch()}
          />
        </div>
      ) : (
        <div className="ft-skill-layout">
          <div className="ft-skill-main">
            <article className="ft-card ft-skill-article" aria-labelledby="skill-doc-title">
              <header className="ft-skill-article__head">
                <span className="ft-skill-article__icon" aria-hidden="true">
                  <BookOpen className="ts-icon" />
                </span>
                <div className="ft-skill-article__heading">
                  <div className="ft-skill-article__titleline">
                    <h3 id="skill-doc-title">
                      <code>{doc.archive.entryName}</code>
                    </h3>
                    <span className="ts-badge ts-badge--info">
                      <Lock className="ts-icon" aria-hidden="true" />
                      内置只读
                    </span>
                    <span className="ts-badge">Markdown</span>
                  </div>
                  <p>{doc.description}</p>
                </div>
              </header>
              <div className="ft-skill-article__body">
                <Markdown className="ft-skill-doc" headingIds>
                  {body}
                </Markdown>
              </div>
            </article>
          </div>

          <aside className="ft-skill-side">
            <nav className="ft-card ft-skill-toc" aria-label="文档目录">
              <div className="ft-skill-card__head">
                <span className="ft-skill-card__icon" aria-hidden="true">
                  <ListTree className="ts-icon" />
                </span>
                <div>
                  <h3>文档目录</h3>
                  <p>{headings.length > 0 ? `${headings.length} 个章节` : '暂无章节'}</p>
                </div>
              </div>
              {headings.length > 0 ? (
                <ol className="ft-skill-toc__list">
                  {headings.map((heading) => (
                    <li key={heading.id}>
                      <button
                        type="button"
                        className={`ft-skill-toc__item ft-skill-toc__item--level-${heading.level}`}
                        onClick={() => jumpToHeading(heading.id)}
                      >
                        <span className="ft-skill-toc__marker" aria-hidden="true" />
                        <span>{heading.text}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ft-skill-toc__empty">这份文档没有可跳转的小节。</p>
              )}
            </nav>

            <section className="ft-card ft-skill-archive" aria-labelledby="skill-archive-title">
              <div className="ft-skill-card__head">
                <span className="ft-skill-card__icon ft-skill-card__icon--archive" aria-hidden="true">
                  <FileArchive className="ts-icon" />
                </span>
                <div>
                  <h3 id="skill-archive-title">可安装归档</h3>
                  <p>由主进程按需生成，固定条目与时间戳。</p>
                </div>
              </div>

              <div className="ft-skill-archive__filename">
                <FileText className="ts-icon" aria-hidden="true" />
                <div>
                  <span>文件名</span>
                  <strong data-testid="skill-zip-name">{doc.archive.fileName}</strong>
                </div>
              </div>

              <dl className="ft-skill-archive__facts">
                <div>
                  <dt>归档条目</dt>
                  <dd>
                    <code>{doc.archive.entryName}</code>
                  </dd>
                </div>
                <div>
                  <dt>大小</dt>
                  <dd>
                    <span data-testid="skill-zip-size">{formatBytes(doc.archive.sizeBytes)}</span>
                    <span className="ft-skill-archive__bytes">
                      {' '}
                      · {doc.archive.sizeBytes.toLocaleString('zh-CN')} 字节
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>SHA-256</dt>
                  <dd>
                    <code className="ft-skill-archive__hash" data-testid="skill-sha256">
                      {doc.archive.sha256}
                    </code>
                  </dd>
                </div>
              </dl>

              <div className="ft-skill-archive__note">
                <ShieldCheck className="ts-icon" aria-hidden="true" />
                <p>
                  归档只包含这一个 Markdown 文件，使用标准 CRC32 与存储方式；SHA-256
                  是 ZIP 文件本身的哈希。
                </p>
              </div>
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm ft-skill-archive__action"
                onClick={() => void downloadZip()}
                disabled={downloading}
                data-testid="skill-download-side"
              >
                <Download className="ts-icon" aria-hidden="true" />
                {downloading ? '等待保存…' : '保存到本机'}
              </button>
            </section>

            <section className="ft-card ft-skill-guide" aria-labelledby="skill-guide-title">
              <span className="ft-skill-side__eyebrow">接入路径</span>
              <h3 id="skill-guide-title">从文档到可用 Skill</h3>
              <div className="ft-steps">
                {GUIDE_STEPS.map((step, index) => (
                  <div key={step.title} className="ft-step">
                    <span className="ft-stepnum">{String(index + 1)}</span>
                    <div>
                      <strong>{step.title}</strong>
                      <span>{step.description}</span>
                    </div>
                  </div>
                ))}
              </div>
              <Link
                to="/mcp"
                className="ts-btn ts-btn--secondary ts-btn--sm ft-skill-guide__link"
              >
                到 MCP 配置页一键安装
                <ArrowUpRight className="ts-icon" aria-hidden="true" />
              </Link>
              <div className="ft-skill-guide__links">
                <Link to="/templates">
                  查看任务模板
                  <ArrowRight className="ts-icon" aria-hidden="true" />
                </Link>
                <span>
                  <CheckCircle2 className="ts-icon" aria-hidden="true" />
                  本页只读，不修改内置文档
                </span>
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}
