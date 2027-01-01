import type { ReactNode } from 'react'
import type { Brainstorm } from '@flowtask/contracts'
import {
  ArrowRight,
  Archive,
  CheckCircle2,
  CircleAlert,
  Clock3,
  KeyRound,
  Layers3,
  Lightbulb,
  LoaderCircle,
  LockKeyhole,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
  WifiOff
} from 'lucide-react'
import type { CanvasBridgeStatus } from './manager'
import { FlowTaskPiMark } from './icons'

export type MessageTone = 'success' | 'error' | 'warning'

export interface StormCardModel {
  id: string
  title: string
  archived: boolean
  statusLabel: string
  stageLabel: string
  nodeCount: number
  pendingProposalCount: number
  updatedLabel: string
}

export interface StormSummary {
  activeCount: number
  pendingProposalCount: number
}

export function summarizeStorms(
  items: Array<Pick<Brainstorm, 'status' | 'pendingProposalCount'>>
): StormSummary {
  let activeCount = 0
  let pendingProposalCount = 0
  for (const item of items) {
    if (item.status === 'active') activeCount += 1
    pendingProposalCount += item.pendingProposalCount
  }
  return { activeCount, pendingProposalCount }
}

function BrandConstellation() {
  return (
    <svg
      className="ftwb-dsh-constellation"
      viewBox="0 0 360 220"
      fill="none"
      aria-hidden="true"
    >
      <g className="ftwb-dsh-constellation__lines">
        <path d="M180 110 C 150 90, 112 72, 78 58" />
        <path d="M78 58 C 62 58, 50 66, 42 80" />
        <path d="M180 110 C 210 92, 250 80, 292 64" />
        <path d="M292 64 C 308 58, 322 48, 330 38" />
        <path d="M180 110 C 148 130, 108 150, 72 164" />
        <path d="M72 164 C 56 172, 44 184, 38 198" />
        <path d="M180 110 C 212 132, 250 150, 290 166" />
        <path d="M290 166 C 308 176, 322 188, 330 200" />
        <path d="M180 110 C 178 82, 178 58, 180 34" />
        <path d="M180 110 C 180 140, 182 165, 182 190" />
      </g>
      <g className="ftwb-dsh-constellation__nodes">
        <circle className="is-brand" cx="180" cy="110" r="11" />
        <circle className="is-brand" cx="180" cy="34" r="6" />
        <circle className="is-success" cx="182" cy="190" r="6" />
        <circle className="is-warn" cx="78" cy="58" r="7" />
        <circle className="is-warn" cx="42" cy="80" r="4" />
        <circle className="is-brand" cx="292" cy="64" r="7" />
        <circle className="is-brand" cx="330" cy="38" r="4" />
        <circle className="is-success" cx="72" cy="164" r="7" />
        <circle className="is-success" cx="38" cy="198" r="4" />
        <circle className="is-warn" cx="290" cy="166" r="7" />
        <circle className="is-warn" cx="330" cy="200" r="4" />
      </g>
    </svg>
  )
}

function StateFrame({
  title,
  description,
  icon,
  tone = 'brand',
  kind,
  busy = false,
  status = false,
  children,
  footer
}: {
  title: string
  description: string
  icon: ReactNode
  tone?: 'brand' | 'warning' | 'danger'
  kind?: 'pairing' | 'disconnected' | 'loading'
  busy?: boolean
  status?: boolean
  children?: ReactNode
  footer?: ReactNode
}) {
  return (
    <div
      className="ftwb-dsh-statepage"
      data-tone={tone}
      data-flowtask-pairing={kind === 'pairing' ? '' : undefined}
      data-flowtask-disconnected={kind === 'disconnected' ? '' : undefined}
      aria-busy={busy || undefined}
      role={status ? 'status' : undefined}
    >
      <aside className="ftwb-dsh-brandpane" aria-label="FlowTask 头脑风暴">
        <div className="ftwb-dsh-brandpane__top">
          <span className="ftwb-dsh-brandmark">
            <FlowTaskPiMark className="ftwb-dsh-brandmark__svg" />
          </span>
          <span className="ftwb-dsh-brandpane__eyebrow">FLOWTASK · BRAINSTORM STUDIO</span>
        </div>
        <div className="ftwb-dsh-brandpane__copy">
          <h1>
            把想法铺开，
            <br />
            把连接留在本机。
          </h1>
          <p>在 DSH 中继续你的思考画布，让每一个念头都有清晰的位置。</p>
        </div>
        <BrandConstellation />
        <ul className="ftwb-dsh-brandpane__facts">
          <li>
            <ShieldCheck aria-hidden="true" />
            本机一次性配对
          </li>
          <li>
            <Layers3 aria-hidden="true" />
            画布与桌面端同步
          </li>
          <li>
            <LockKeyhole aria-hidden="true" />
            凭据不进入浏览器存储
          </li>
        </ul>
      </aside>
      <section className="ftwb-dsh-actioncard">
        <div className="ftwb-dsh-actioncard__head">
          <span className="ftwb-dsh-stateicon" data-tone={tone}>
            {icon}
          </span>
          <div>
            <p className="ftwb-dsh-eyebrow">FLOWTASK · DSH</p>
            <h2>{title}</h2>
          </div>
        </div>
        <p className="ftwb-dsh-lead">{description}</p>
        {children}
        {footer ? <div className="ftwb-dsh-actioncard__foot">{footer}</div> : null}
      </section>
    </div>
  )
}

function Notice({
  tone,
  role = 'status',
  id,
  children
}: {
  tone: MessageTone
  role?: 'status' | 'alert'
  id?: string
  children: ReactNode
}) {
  return (
    <p id={id} className="ftwb-dsh-message" data-tone={tone} role={role}>
      {tone === 'success' ? (
        <CheckCircle2 aria-hidden="true" />
      ) : (
        <CircleAlert aria-hidden="true" />
      )}
      <span>{children}</span>
    </p>
  )
}

export interface PairingViewProps {
  code: string
  busy: boolean
  message: string | null
  messageTone: MessageTone | null
  notice?: string | null
  onCodeChange: (value: string) => void
  onSubmit: () => void
}

export function PairingView({
  code,
  busy,
  message,
  messageTone,
  notice,
  onCodeChange,
  onSubmit
}: PairingViewProps) {
  return (
    <StateFrame
      kind="pairing"
      title="连接 FlowTask 头脑风暴"
      description="在 FlowTask 生成一次性配对码，粘贴到这里即可把 DSH 与本机画布连接起来。"
      icon={<KeyRound aria-hidden="true" />}
      footer={
        <p className="ftwb-dsh-footnote">
          <ShieldCheck aria-hidden="true" />
          配对由 FlowTask 桌面端确认；DSH 不修改 FlowTask 的数据文件。
        </p>
      }
    >
      {notice ? (
        <Notice tone="error" role="alert">
          {notice}
        </Notice>
      ) : null}
      <ol className="ftwb-dsh-steps">
        <li>
          <span className="ftwb-dsh-steps__num" aria-hidden="true">
            1
          </span>
          <div>
            <strong>生成配对码</strong>
            <p>在 FlowTask 打开“接入与配置 → DSH 插件”，生成一次性配对码。</p>
          </div>
        </li>
        <li>
          <span className="ftwb-dsh-steps__num" aria-hidden="true">
            2
          </span>
          <div>
            <strong>粘贴并连接</strong>
            <p>配对码只在本机有效，画布凭据由 DSH 保存。</p>
          </div>
        </li>
      </ol>
      <form
        className="ftwb-dsh-pairform"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <label htmlFor="flowtask-dsh-pair-code">配对码</label>
        <div className="ftwb-dsh-pairrow">
          <input
            id="flowtask-dsh-pair-code"
            name="pairing-code"
            className="ftwb-dsh-codeinput"
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(event) => onCodeChange(event.target.value)}
            placeholder="粘贴 FlowTask 生成的配对码"
          />
          <button type="submit" className="ftwb-dsh-primary" disabled={busy || !code.trim()}>
            {busy ? (
              <LoaderCircle className="ftwb-dsh-spin" aria-hidden="true" />
            ) : (
              <ArrowRight aria-hidden="true" />
            )}
            {busy ? '正在连接…' : '连接画布'}
          </button>
        </div>
      </form>
      {message && messageTone ? (
        <Notice tone={messageTone} role={messageTone === 'error' ? 'alert' : 'status'}>
          {message}
        </Notice>
      ) : null}
    </StateFrame>
  )
}

export interface DisconnectedViewProps {
  status: CanvasBridgeStatus
  onRefresh: () => void
  onUnpair: () => void
}

export function DisconnectedView({ status, onRefresh, onUnpair }: DisconnectedViewProps) {
  const incompatible = status.state === 'incompatible'
  const tone = incompatible ? 'danger' : 'warning'
  const title = incompatible ? '画布桥协议不兼容' : 'FlowTask 暂时不可用'
  const description =
    status.state === 'offline'
      ? '请确认 FlowTask 桌面端正在运行并能访问画布桥。已配对凭据会保留，连接恢复后回到画布。'
      : status.message ?? '当前无法连接 FlowTask 画布桥。'

  return (
    <StateFrame
      kind="disconnected"
      tone={tone}
      title={title}
      description={description}
      icon={incompatible ? <CircleAlert aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
      footer={
        <p className="ftwb-dsh-footnote">
          <ShieldCheck aria-hidden="true" />
          连接恢复前不会提交任何画布写入。
        </p>
      }
    >
      {incompatible ? (
        <Notice tone="error" role="alert">
          当前 DSH 插件与 FlowTask 画布桥协议不兼容。请升级 FlowTask 或从新版本 FlowTask 重新安装本插件。
        </Notice>
      ) : null}
      {status.state === 'offline' ? (
        <div className="ftwb-dsh-stateactions">
          <button type="button" className="ftwb-dsh-primary" onClick={onRefresh}>
            <RefreshCw aria-hidden="true" />
            重新检查
          </button>
          <button type="button" className="ftwb-dsh-linkbutton" onClick={onUnpair}>
            <Unplug aria-hidden="true" />
            解除本机配对
          </button>
        </div>
      ) : null}
    </StateFrame>
  )
}

export function LoadingView() {
  return (
    <StateFrame
      kind="loading"
      title="正在检查连接"
      description="正在确认 FlowTask 画布桥状态，请稍候。"
      icon={<LoaderCircle className="ftwb-dsh-spin" aria-hidden="true" />}
      busy
      status
    />
  )
}

export interface StormLobbyViewProps {
  storms: StormCardModel[]
  summary: StormSummary
  loading: boolean
  error: string | null
  title: string
  seed: string
  creating: boolean
  message: string | null
  onTitleChange: (value: string) => void
  onSeedChange: (value: string) => void
  onCreate: () => void
  onSelect: (brainstormId: string) => void
  onRetry: () => void
}

export function StormLobbyView({
  storms,
  summary,
  loading,
  error,
  title,
  seed,
  creating,
  message,
  onTitleChange,
  onSeedChange,
  onCreate,
  onSelect,
  onRetry
}: StormLobbyViewProps) {
  const canCreate = !creating && title.trim().length > 0 && seed.trim().length > 0

  return (
    <div className="ftwb-dsh-chooser" data-flowtask-chooser>
      <header className="ftwb-dsh-lobbyhero">
        <div className="ftwb-dsh-lobbyhero__copy">
          <p className="ftwb-dsh-eyebrow">
            <Sparkles aria-hidden="true" />
            FLOWTASK · DSH
          </p>
          <h1>FlowTask 头脑风暴</h1>
          <p className="ftwb-dsh-lead">选择一个头脑风暴继续，或从一句话开始新的思考。</p>
        </div>
        <div className="ftwb-dsh-lobbyhero__status">
          <span className="ftwb-dsh-online">
            <span aria-hidden="true" />
            已连接 FlowTask
          </span>
          <dl className="ftwb-dsh-summary">
            <div>
              <dt>进行中</dt>
              <dd>{loading ? '—' : summary.activeCount}</dd>
            </div>
            <div>
              <dt>待审提议</dt>
              <dd>{loading ? '—' : summary.pendingProposalCount}</dd>
            </div>
          </dl>
        </div>
      </header>

      <div className="ftwb-dsh-chooser__grid">
        <section className="ftwb-dsh-canvases" aria-labelledby="ftwb-dsh-open-title">
          <div className="ftwb-dsh-sectionhead">
            <div className="ftwb-dsh-sectionhead__main">
              <span className="ftwb-dsh-sectionicon" aria-hidden="true">
                <Layers3 />
              </span>
              <div>
                <h2 id="ftwb-dsh-open-title">打开画布</h2>
                <p>继续最近的思考。</p>
              </div>
            </div>
            {!loading && !error ? (
              <span className="ftwb-dsh-count">{storms.length} 张画布</span>
            ) : null}
          </div>

          {loading ? (
            <div className="ftwb-dsh-skeletons" aria-busy="true" aria-label="正在加载头脑风暴">
              <div className="ftwb-dsh-skeleton" aria-hidden="true" />
              <div className="ftwb-dsh-skeleton" aria-hidden="true" />
              <div className="ftwb-dsh-skeleton" aria-hidden="true" />
              <span className="ftwb-dsh-sr">正在加载头脑风暴…</span>
            </div>
          ) : null}

          {error ? (
            <div className="ftwb-dsh-inlinealert" role="alert">
              <CircleAlert aria-hidden="true" />
              <div>
                <strong>无法读取头脑风暴</strong>
                <p>{error}</p>
              </div>
              <button type="button" className="ftwb-dsh-secondary" onClick={onRetry}>
                <RefreshCw aria-hidden="true" />
                重试
              </button>
            </div>
          ) : null}

          {!loading && !error && storms.length === 0 ? (
            <div className="ftwb-dsh-empty">
              <span className="ftwb-dsh-empty__icon" aria-hidden="true">
                <Lightbulb />
              </span>
              <h3>还没有头脑风暴</h3>
              <p>在新建表单中写下一句话，就能开始第一张画布。</p>
            </div>
          ) : null}

          {!loading && !error && storms.length > 0 ? (
            <div className="ftwb-dsh-storms">
              {storms.map((storm) => (
                <button
                  key={storm.id}
                  type="button"
                  className="ftwb-dsh-storm"
                  data-status={storm.archived ? 'archived' : 'active'}
                  onClick={() => onSelect(storm.id)}
                >
                  <span className="ftwb-dsh-storm__icon" aria-hidden="true">
                    {storm.archived ? <Archive /> : <Lightbulb />}
                  </span>
                  <span className="ftwb-dsh-storm__main">
                    <span className="ftwb-dsh-storm__top">
                      <span className="ftwb-dsh-storm__title">{storm.title}</span>
                      <span
                        className="ftwb-dsh-badge"
                        data-tone={storm.archived ? 'neutral' : 'success'}
                      >
                        {storm.statusLabel}
                      </span>
                    </span>
                    <span className="ftwb-dsh-storm__meta">
                      <span>{storm.stageLabel}</span>
                      <span className="ftwb-dsh-dot" aria-hidden="true">
                        ·
                      </span>
                      <span>{storm.nodeCount} 个节点</span>
                      {storm.pendingProposalCount > 0 ? (
                        <span className="ftwb-dsh-pending">
                          <span className="ftwb-dsh-dot" aria-hidden="true">
                            ·
                          </span>
                          {storm.pendingProposalCount} 个待审提议
                        </span>
                      ) : null}
                      <span className="ftwb-dsh-storm__time">
                        <Clock3 aria-hidden="true" />
                        {storm.updatedLabel}
                      </span>
                    </span>
                  </span>
                  <span className="ftwb-dsh-storm__go" aria-hidden="true">
                    <ArrowRight />
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <form
          className="ftwb-dsh-newstorm"
          onSubmit={(event) => {
            event.preventDefault()
            onCreate()
          }}
        >
          <div className="ftwb-dsh-sectionhead">
            <div className="ftwb-dsh-sectionhead__main">
              <span className="ftwb-dsh-sectionicon" data-tone="brand" aria-hidden="true">
                <Plus />
              </span>
              <div>
                <h2>新建头脑风暴</h2>
                <p>从一句话或一个问题开始。</p>
              </div>
            </div>
          </div>

          <div className="ftwb-dsh-field">
            <div className="ftwb-dsh-field__label">
              <label htmlFor="flowtask-dsh-storm-title">标题</label>
              <span aria-hidden="true">{title.length}/500</span>
            </div>
            <input
              id="flowtask-dsh-storm-title"
              value={title}
              onChange={(event) => onTitleChange(event.target.value)}
              maxLength={500}
              required
              aria-required="true"
              aria-invalid={message ? true : undefined}
              aria-describedby={
                message ? 'ftwb-dsh-create-hint ftwb-dsh-create-error' : 'ftwb-dsh-create-hint'
              }
              placeholder="这次想讨论什么"
            />
          </div>

          <div className="ftwb-dsh-field">
            <div className="ftwb-dsh-field__label">
              <label htmlFor="flowtask-dsh-storm-seed">种子想法</label>
              <span aria-hidden="true">{seed.length}/20000</span>
            </div>
            <textarea
              id="flowtask-dsh-storm-seed"
              value={seed}
              onChange={(event) => onSeedChange(event.target.value)}
              maxLength={20000}
              rows={5}
              required
              aria-required="true"
              aria-invalid={message ? true : undefined}
              aria-describedby={
                message ? 'ftwb-dsh-create-hint ftwb-dsh-create-error' : 'ftwb-dsh-create-hint'
              }
              placeholder="写下一句话或一个问题"
            />
          </div>

          <p id="ftwb-dsh-create-hint" className="ftwb-dsh-formhint">
            标题和种子想法均为必填项。
          </p>
          <button type="submit" className="ftwb-dsh-primary ftwb-dsh-primary--wide" disabled={!canCreate}>
            {creating ? (
              <LoaderCircle className="ftwb-dsh-spin" aria-hidden="true" />
            ) : (
              <Plus aria-hidden="true" />
            )}
            {creating ? '正在创建…' : '创建并打开画布'}
          </button>
          {message ? (
            <Notice tone="error" role="alert" id="ftwb-dsh-create-error">
              {message}
            </Notice>
          ) : null}
          <p className="ftwb-dsh-composerhint">
            <ShieldCheck aria-hidden="true" />
            内容只保存在本机 FlowTask 中。
          </p>
        </form>
      </div>
    </div>
  )
}
