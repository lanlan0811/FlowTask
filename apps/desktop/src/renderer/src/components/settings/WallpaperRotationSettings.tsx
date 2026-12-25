import { useEffect, useState } from 'react'
import type { WallpaperRotationPreferences } from '@flowtask/contracts'
import { RotateCw } from 'lucide-react'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const MODE_OPTIONS: Array<{ value: 'interval' | 'daily'; label: string }> = [
  { value: 'interval', label: '固定间隔' },
  { value: 'daily', label: '每日定时' }
]

const ORDER_OPTIONS: Array<{ value: 'sequential' | 'random'; label: string }> = [
  { value: 'sequential', label: '固定顺序' },
  { value: 'random', label: '随机' }
]

export interface WallpaperRotationDraft {
  intervalText?: string
  timesText?: string
}

export interface WallpaperRotationDraftStore {
  current: WallpaperRotationDraft
}

function parseTimes(value: string): string[] | null {
  const parts = value
    .split(/[,，\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length < 1 || parts.length > 12) return null
  if (parts.some((part) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(part))) return null
  return [...new Set(parts)].sort()
}

export function WallpaperRotationSettings({
  rotation,
  nextChangeAt,
  eligibleCount,
  disabled,
  drafts,
  onSave
}: {
  rotation: WallpaperRotationPreferences
  nextChangeAt: string | null
  eligibleCount: number
  disabled: boolean
  drafts?: WallpaperRotationDraftStore
  onSave: (rotation: WallpaperRotationPreferences) => Promise<boolean>
}) {
  const [intervalText, setIntervalText] = useState(
    () => drafts?.current.intervalText ?? String(rotation.intervalMinutes)
  )
  const [timesText, setTimesText] = useState(
    () => drafts?.current.timesText ?? rotation.dailyTimes.join(', ')
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const saved = String(rotation.intervalMinutes)
    if (drafts?.current.intervalText !== undefined) {
      if (drafts.current.intervalText === saved) {
        delete drafts.current.intervalText
        setIntervalText(saved)
      }
      return
    }
    setIntervalText(saved)
  }, [rotation.intervalMinutes, drafts])
  useEffect(() => {
    const saved = rotation.dailyTimes.join(', ')
    if (drafts?.current.timesText !== undefined) {
      if (drafts.current.timesText === saved) {
        delete drafts.current.timesText
        setTimesText(saved)
      }
      return
    }
    setTimesText(saved)
  }, [rotation.dailyTimes, drafts])

  const save = async (next: WallpaperRotationPreferences): Promise<boolean> => {
    if (disabled || saving) return false
    setSaving(true)
    setError(null)
    try {
      return await onSave(next)
    } finally {
      setSaving(false)
    }
  }

  const commitInterval = async () => {
    const value = Number(intervalText)
    if (!Number.isInteger(value) || value < 5 || value > 10080) {
      setError('固定间隔必须是 5–10080 分钟的整数。')
      return
    }
    if (value === rotation.intervalMinutes) {
      setError(null)
      if (drafts) delete drafts.current.intervalText
      return
    }
    if (!(await save({ ...rotation, intervalMinutes: value }))) {
      setIntervalText(String(rotation.intervalMinutes))
      if (drafts) delete drafts.current.intervalText
    } else if (drafts) {
      delete drafts.current.intervalText
    }
  }

  const commitTimes = async () => {
    const parsed = parseTimes(timesText)
    if (!parsed) {
      setError('请填写 1–12 个 24 小时制时间，如 09:00, 18:30。')
      return
    }
    if (JSON.stringify(parsed) === JSON.stringify([...rotation.dailyTimes].sort())) {
      setError(null)
      setTimesText(parsed.join(', '))
      if (drafts) delete drafts.current.timesText
      return
    }
    if (!(await save({ ...rotation, dailyTimes: parsed }))) {
      setTimesText(rotation.dailyTimes.join(', '))
      if (drafts) delete drafts.current.timesText
    } else if (drafts) {
      delete drafts.current.timesText
    }
  }

  const enabled = rotation.mode !== 'off'
  const busy = disabled || saving
  return (
    <div className="ft-rotation">
      <div className="ft-switchrow">
        <div className="ft-switchtext">
          <strong>自动轮换壁纸</strong>
          <span>按本机时间切换；关闭后可固定当前壁纸。</span>
        </div>
        <input
          className="ft-toggle"
          type="checkbox"
          role="switch"
          aria-label="自动轮换壁纸"
          checked={enabled}
          disabled={busy}
          onChange={(event) =>
            void save({
              ...rotation,
              mode: event.target.checked
                ? rotation.mode === 'off'
                  ? 'interval'
                  : rotation.mode
                : 'off'
            })
          }
          data-testid="wallpaper-rotation-toggle"
        />
      </div>
      {enabled ? (
        <>
          <div className="ft-rotation-row">
            <span className="ft-label">触发方式</span>
            <div className="ft-rotation-segmented" role="radiogroup" aria-label="壁纸轮换触发方式">
              {MODE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={rotation.mode === option.value}
                  className={cn(
                    'ft-rotation-segmented-option',
                    rotation.mode === option.value && 'ft-rotation-segmented-option--selected'
                  )}
                  disabled={busy}
                  onClick={() => void save({ ...rotation, mode: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="ft-rotation-row">
            <span className="ft-label">轮换顺序</span>
            <div className="ft-rotation-segmented" role="radiogroup" aria-label="壁纸轮换顺序">
              {ORDER_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={rotation.order === option.value}
                  className={cn(
                    'ft-rotation-segmented-option',
                    rotation.order === option.value && 'ft-rotation-segmented-option--selected'
                  )}
                  disabled={busy}
                  onClick={() => void save({ ...rotation, order: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {rotation.mode === 'interval' ? (
            <label className="ft-rotation-input">
              <span className="ft-label">间隔分钟</span>
              <input
                className="ts-input"
                type="number"
                min={5}
                max={10080}
                step={1}
                value={intervalText}
                disabled={busy}
                aria-label="壁纸轮换间隔分钟"
                onChange={(event) => {
                  setIntervalText(event.target.value)
                  if (drafts) drafts.current.intervalText = event.target.value
                }}
                onBlur={() => void commitInterval()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void commitInterval()
                }}
                data-testid="wallpaper-rotation-interval"
              />
              <span className="ft-hint">5–10080 分钟；从上次计划时间顺延，休眠后只补切一次。</span>
            </label>
          ) : (
            <label className="ft-rotation-input">
              <span className="ft-label">每日时间</span>
              <input
                className="ts-input"
                type="text"
                value={timesText}
                disabled={busy}
                aria-label="每日轮换时间"
                placeholder="09:00, 18:30"
                onChange={(event) => {
                  setTimesText(event.target.value)
                  if (drafts) drafts.current.timesText = event.target.value
                }}
                onBlur={() => void commitTimes()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void commitTimes()
                }}
                data-testid="wallpaper-rotation-times"
              />
              <span className="ft-hint">用逗号分隔 1–12 个本地时间（HH:mm）。</span>
            </label>
          )}
          {error ? (
            <p className="ft-rotation-error" role="alert">
              {error}
            </p>
          ) : null}
          <p className="ft-hint ft-rotation-next" role="status" data-testid="wallpaper-rotation-status">
            <RotateCw className="ts-icon" aria-hidden="true" />
            {eligibleCount < 2
              ? '壁纸库至少需要两张可用壁纸，轮换才会生效。'
              : nextChangeAt
                ? `下次切换：${formatDateTime(nextChangeAt)}`
                : '正在计算下次切换时间…'}
          </p>
        </>
      ) : null}
    </div>
  )
}
