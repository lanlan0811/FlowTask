import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ImageOff, ImagePlus, Palette, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type {
  ColorPaletteId,
  ThemePreference,
  WallpaperItem,
  WallpaperSelection
} from '@flowtask/contracts'
import { CanvasBadge } from '@/components/common/CanvasBadges'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { ThemeSegmentedSelect } from '@/components/settings/ThemeSegmentedSelect'
import { SettingsPanelHeader } from '@/components/settings/SettingsPanelHeader'
import {
  WallpaperRotationSettings,
  type WallpaperRotationDraftStore
} from '@/components/settings/WallpaperRotationSettings'
import {
  useAppearance,
  type AppearancePreview
} from '@/appearance/AppearanceProvider'
import type { WallpaperAnimationState } from '@/appearance/AnimatedWallpaper'
import { PALETTE_LIST } from '@/appearance/tokens'
import { useSettings } from '@/hooks/useSettings'
import { errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

type PreviewPatch = AppearancePreview

function previewKeys(patch: PreviewPatch): Array<keyof AppearancePreview> {
  return Object.keys(patch) as Array<keyof AppearancePreview>
}

function wallpaperSelectionFor(item: WallpaperItem): WallpaperSelection {
  return { source: item.source, id: item.id }
}

function sourceLabel(item: WallpaperItem): string {
  return item.source === 'bundled' ? '内置' : '已导入'
}

function gifStatusLabel(state: WallpaperAnimationState | null): string {
  switch (state) {
    case 'playing':
      return '播放中'
    case 'paused-reduced-motion':
      return '已暂停（系统要求减少动态效果）'
    case 'paused-hidden':
      return '已暂停（窗口隐藏）'
    case 'paused-memory':
      return '已暂停（内存优化）'
    case 'unsupported':
      return '当前环境不支持动画解码，显示静态海报'
    case 'failed':
      return '动画加载失败，显示静态海报'
    default:
      return '正在准备动画…'
  }
}

function videoDurationLabel(durationMs: number | undefined): string {
  const totalSeconds = Math.max(1, Math.round((durationMs ?? 0) / 1000))
  if (totalSeconds < 60) return `${totalSeconds} 秒`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds === 0 ? `${minutes} 分钟` : `${minutes} 分 ${seconds} 秒`
}

function WallpaperPreview({ item }: { item: WallpaperItem }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="ft-wallpaper-thumb" aria-hidden="true">
      {failed ? (
        <ImageOff className="ts-icon" />
      ) : (
        <img
          src={item.thumbnailUrl}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  )
}

export function AppearanceSettings({
  onOpenMemory,
  rotationDrafts
}: {
  onOpenMemory?: () => void
  rotationDrafts?: WallpaperRotationDraftStore
} = {}) {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const {
    preferences,
    resolvedTheme,
    catalog,
    catalogLoading,
    catalogError,
    wallpaperAnimationState,
    setPreview,
    clearPreview
  } = useAppearance()
  const saved = settings.data?.preferences ?? preferences
  const controlsLockedRef = useRef(false)
  const blurSavingRef = useRef(false)
  const pendingBlurRef = useRef<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [blurSaving, setBlurSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<WallpaperItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const refreshAppearance = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
      queryClient.invalidateQueries({ queryKey: ['appearance'] })
    ])
  }

  const applyPreviewPatch = async (
    patch: PreviewPatch,
    successMessage: string
  ): Promise<boolean> => {
    if (controlsLockedRef.current || blurSavingRef.current) return false
    const keys = previewKeys(patch)
    controlsLockedRef.current = true
    setBusy(true)
    setPreview(patch)
    try {
      await window.flowtask.settings.updatePreferences(patch)
      await refreshAppearance()
      clearPreview(keys)
      toast.success(successMessage)
      return true
    } catch (error) {
      clearPreview(keys)
      toast.error(errorMessage(error))
      return false
    } finally {
      controlsLockedRef.current = false
      setBusy(false)
    }
  }

  const saveWallpaper = async (
    selection: WallpaperSelection,
    successMessage: string
  ): Promise<boolean> => {
    if (controlsLockedRef.current || blurSavingRef.current) return false
    controlsLockedRef.current = true
    setBusy(true)
    try {
      await window.flowtask.settings.updatePreferences({ wallpaper: selection })
      await refreshAppearance()
      toast.success(successMessage)
      return true
    } catch (error) {
      toast.error(errorMessage(error))
      return false
    } finally {
      controlsLockedRef.current = false
      setBusy(false)
    }
  }

  const commitBlur = async (): Promise<void> => {
    if (blurSavingRef.current || controlsLockedRef.current) return
    const value = pendingBlurRef.current
    if (value === null) return
    pendingBlurRef.current = null
    if (!preferences.glassEnabled || value === saved.glassBlurPx) {
      clearPreview(['glassBlurPx'])
      return
    }
    blurSavingRef.current = true
    setBlurSaving(true)
    try {
      await window.flowtask.settings.updatePreferences({ glassBlurPx: value })
      await refreshAppearance()
      clearPreview(['glassBlurPx'])
      toast.success('毛玻璃模糊度已更新')
    } catch (error) {
      clearPreview(['glassBlurPx'])
      toast.error(errorMessage(error))
    } finally {
      blurSavingRef.current = false
      setBlurSaving(false)
    }
  }

  const importWallpaper = async (): Promise<void> => {
    if (controlsLockedRef.current || blurSavingRef.current) return
    controlsLockedRef.current = true
    setImportBusy(true)
    const beforeIds = new Set((catalog?.items ?? []).map((item) => item.id))
    try {
      const result = await window.flowtask.appearance.importWallpaper({})
      if (result.cancelled) {
        toast('已取消导入')
        return
      }
      await refreshAppearance()
      if (result.imported && beforeIds.has(result.imported.id)) {
        toast.success('相同壁纸已存在，已切换使用')
      } else {
        toast.success('壁纸已导入并应用')
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      controlsLockedRef.current = false
      setImportBusy(false)
    }
  }

  const deleteImported = async (): Promise<void> => {
    if (!deleteTarget || deleteBusy) return
    const target = deleteTarget
    const wasSelected =
      preferences.wallpaper.source === 'imported' &&
      preferences.wallpaper.id === target.id
    const hasFallback = Boolean(catalog?.defaultId)
    setDeleteBusy(true)
    try {
      await window.flowtask.appearance.deleteWallpaper({ wallpaperId: target.id })
      await refreshAppearance()
      setDeleteTarget(null)
      toast.success(
        wasSelected
          ? hasFallback
            ? '已删除导入壁纸并改用回退壁纸'
            : '已删除导入壁纸，当前不显示壁纸'
          : '已删除导入壁纸'
      )
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setDeleteBusy(false)
    }
  }

  const resetAppearance = async (): Promise<void> => {
    if (controlsLockedRef.current || blurSavingRef.current) return
    const patch: PreviewPatch = {
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16
    }
    controlsLockedRef.current = true
    pendingBlurRef.current = null
    setBusy(true)
    setPreview(patch)
    try {
      await window.flowtask.settings.updatePreferences({
        ...patch,
        wallpaper: { source: 'bundled', id: null }
      })
      await refreshAppearance()
      clearPreview(['colorPalette', 'glassEnabled', 'glassBlurPx'])
      toast.success('已恢复默认外观')
    } catch (error) {
      clearPreview(['colorPalette', 'glassEnabled', 'glassBlurPx'])
      toast.error(errorMessage(error))
    } finally {
      controlsLockedRef.current = false
      setBusy(false)
    }
  }

  const controlsDisabled = busy || importBusy || blurSaving || deleteBusy
  const blurValue = preferences.glassBlurPx
  const defaultId = catalog?.defaultId ?? null
  const selectedId =
    preferences.wallpaper.source === 'none'
      ? null
      : preferences.wallpaper.source === 'bundled' && preferences.wallpaper.id === null
        ? defaultId
        : preferences.wallpaper.id
  const noneSelected = preferences.wallpaper.source === 'none'
  const effective = catalog?.effective
  const fallbackWarning =
    effective?.fallbackReason === 'missing-wallpaper'
      ? effective.wallpaper
        ? '所选壁纸不可用，当前临时显示默认壁纸。'
        : '所选壁纸不可用，且没有内置壁纸可回退，当前不显示壁纸。'
      : null
  const isEmptyLibrary =
    !catalogLoading && !catalogError && (catalog?.items.length ?? 0) === 0
  const selectedWallpaper = catalog?.effective.wallpaper ?? null
  const hasLegacyStaticGif = (catalog?.items ?? []).some(
    (item) => item.source === 'imported' && item.format === 'gif' && !item.animated
  )

  return (
    <section
      className="ft-card ft-appearance ft-settings-section"
      id="appearance"
      data-testid="appearance-section"
    >
      <SettingsPanelHeader
        icon={Palette}
        title="外观"
        description="主题、配色、壁纸与液态玻璃材质；改动即时预览，并只保存在本机。"
        badge={<CanvasBadge>本机偏好</CanvasBadge>}
      />
      <div className="ft-cardbody ft-appearance-body">
        <div className="ft-field">
          <span className="ft-label" id="appearance-theme-label">
            主题
          </span>
          <ThemeSegmentedSelect
            value={preferences.theme}
            disabled={controlsDisabled}
            onValueChange={(theme: ThemePreference) =>
              void applyPreviewPatch({ theme }, '偏好已更新')
            }
          />
          <span className="ft-hint">跟随系统时，系统主题变化会即时切换界面。</span>
        </div>

        <div className="ft-field">
          <div className="ft-appearance-labelrow">
            <span className="ft-label" id="appearance-palette-label">
              配色
            </span>
            <span className="ft-hint">浅色和深色各一套，成功、警告和危险色保持不变。</span>
          </div>
          <div
            className="ft-palette-grid"
            role="radiogroup"
            aria-labelledby="appearance-palette-label"
          >
            {PALETTE_LIST.map((palette) => {
              const selected = preferences.colorPalette === palette.id
              return (
                <label
                  key={palette.id}
                  className={cn(
                    'ft-palette-option',
                    selected && 'ft-palette-option--selected'
                  )}
                  data-testid={`palette-option-${palette.id}`}
                >
                  <input
                    className="ft-appearance-radio"
                    type="radio"
                    name="ft-color-palette"
                    value={palette.id}
                    checked={selected}
                    disabled={controlsDisabled}
                    aria-label={`${palette.label}配色`}
                    onChange={() =>
                      void applyPreviewPatch(
                        { colorPalette: palette.id as ColorPaletteId },
                        `已切换为${palette.label}配色`
                      )
                    }
                  />
                  <span
                    className="ft-palette-swatch"
                    aria-hidden="true"
                    style={{
                      background: `linear-gradient(135deg, ${palette.light.ambientA}, ${palette.swatch} 52%, ${palette.light.ambientB})`
                    }}
                  />
                  <span className="ft-palette-text">
                    <strong>{palette.label}</strong>
                    <span>{palette.description}</span>
                  </span>
                  {selected ? <Check className="ts-icon ft-choice-check" aria-hidden="true" /> : null}
                </label>
              )
            })}
          </div>
        </div>

        <div className="ft-field">
          <div className="ft-appearance-labelrow">
            <span className="ft-label" id="appearance-wallpaper-label">
              壁纸
            </span>
            <span className="ft-hint">
              壁纸仅在浅色主题显示；支持图片、GIF 与 50 MiB 以内的 MP4
              视频。视频无声循环，最长 120 秒、最长边 3840 像素、最高 60 fps；导入不会修改原文件。
            </span>
          </div>
          {hasLegacyStaticGif ? (
            <p className="ft-hint" role="status" data-testid="wallpaper-legacy-gif-hint">
              2.5.5 及更早版本导入的 GIF 只保留了静态首帧，无法恢复动画；如需播放请重新导入原 GIF。
            </p>
          ) : null}
          {selectedWallpaper?.animated ? (
            <p className="ft-hint" role="status" data-testid="wallpaper-gif-status">
              GIF 动画状态：
              {resolvedTheme === 'light'
                ? gifStatusLabel(wallpaperAnimationState)
                : '深色主题下显示静态海报'}
            </p>
          ) : null}
          {selectedWallpaper?.format === 'mp4' ? (
            <p className="ft-hint" role="status" data-testid="wallpaper-video-hint">
              视频仅在浅色主题、窗口可见且未开启减少动态效果时播放；隐藏、低内存或系统减少动态效果时显示静态封面。
            </p>
          ) : null}
          {resolvedTheme === 'dark' && (
            <p className="ft-hint" role="status" data-testid="wallpaper-dark-hint">
              当前为深色主题，壁纸暂不显示，切回浅色后会自动生效。
            </p>
          )}
          {fallbackWarning && (
            <div className="ft-appearance-warning" role="alert" data-testid="wallpaper-fallback">
              <span>{fallbackWarning}</span>
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                disabled={controlsDisabled}
                onClick={() => {
                  if (effective?.wallpaper) {
                    void saveWallpaper(
                      wallpaperSelectionFor(effective.wallpaper),
                      '已改用回退壁纸'
                    )
                  } else {
                    void saveWallpaper({ source: 'none' }, '已关闭壁纸')
                  }
                }}
              >
                {effective?.wallpaper ? '使用回退壁纸' : '设为无壁纸'}
              </button>
            </div>
          )}
          {catalogLoading && !catalog ? (
            <p className="ft-appearance-state">正在读取壁纸目录…</p>
          ) : catalogError && !catalog ? (
            <div className="ft-appearance-state ft-appearance-state--error" role="alert">
              <span>壁纸目录读取失败，请重试。</span>
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                onClick={() => void queryClient.invalidateQueries({ queryKey: ['appearance'] })}
              >
                重试
              </button>
            </div>
          ) : (
            <>
              {isEmptyLibrary && (
                <p className="ft-appearance-state" data-testid="wallpaper-empty">
                  壁纸库还是空的。可以导入本机图片或 MP4 视频作为浅色主题壁纸。
                </p>
              )}
              <div
                className="ft-wallpaper-grid"
                role="radiogroup"
                aria-labelledby="appearance-wallpaper-label"
              >
                <div className="ft-wallpaper-tile">
                  <label
                    className={cn(
                      'ft-wallpaper-pick',
                      noneSelected && 'ft-wallpaper-pick--selected'
                    )}
                  >
                    <input
                      className="ft-appearance-radio"
                      type="radio"
                      name="ft-wallpaper"
                      value="none"
                      checked={noneSelected}
                      disabled={controlsDisabled}
                      aria-label="无壁纸"
                      onChange={() => void saveWallpaper({ source: 'none' }, '已关闭壁纸')}
                      data-testid="wallpaper-option-none"
                    />
                    <span className="ft-wallpaper-thumb ft-wallpaper-thumb--none" aria-hidden="true">
                      <ImageOff className="ts-icon" />
                    </span>
                    <span className="ft-wallpaper-text">
                      <strong>无壁纸</strong>
                      <small>仅使用主题环境底</small>
                    </span>
                    {noneSelected && (
                      <Check className="ts-icon ft-choice-check" aria-hidden="true" />
                    )}
                  </label>
                </div>
                {(catalog?.items ?? []).map((item, index) => {
                  const selected = selectedId === item.id && !noneSelected
                  const ordinal = index + 1
                  return (
                    <div className="ft-wallpaper-tile" key={item.id}>
                      <label
                        className={cn(
                          'ft-wallpaper-pick',
                          selected && 'ft-wallpaper-pick--selected'
                        )}
                      >
                        <input
                          className="ft-appearance-radio"
                          type="radio"
                          name="ft-wallpaper"
                          value={item.id}
                          checked={selected}
                          disabled={controlsDisabled}
                          aria-label={`第 ${ordinal} 张壁纸（${sourceLabel(item)}${item.animated ? '，GIF 动画' : item.format === 'mp4' ? '，MP4 视频' : ''}）`}
                          onChange={() =>
                            void saveWallpaper(
                              wallpaperSelectionFor(item),
                              item.animated
                                ? '已切换为 GIF 动态壁纸'
                                : item.format === 'mp4'
                                  ? '已切换为 MP4 视频壁纸'
                                  : '壁纸已切换'
                            )
                          }
                          data-testid={`wallpaper-option-${item.id}`}
                        />
                        <WallpaperPreview item={item} />
                        {item.format === 'mp4' ? (
                          <span className="ft-wallpaper-media-badge">
                            MP4 · {videoDurationLabel(item.durationMs)}
                          </span>
                        ) : null}
                        {selected && (
                          <Check className="ts-icon ft-choice-check" aria-hidden="true" />
                        )}
                      </label>
                      {item.source === 'imported' && (
                        <button
                          type="button"
                          className="ts-icon-btn ft-wallpaper-delete"
                          aria-label={`删除第 ${ordinal} 张壁纸（已导入）`}
                          title="删除导入壁纸"
                          disabled={controlsDisabled}
                          onClick={() => setDeleteTarget(item)}
                          data-testid={`wallpaper-delete-${item.id}`}
                        >
                          <Trash2 className="ts-icon" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}
          <div className="ft-field">
            <span className="ft-label" id="appearance-fit-label">
              显示方式
            </span>
            <div
              className="ft-rotation-segmented ft-fit-options"
              role="radiogroup"
              aria-labelledby="appearance-fit-label"
            >
              {(
                [
                  ['contain', '完整显示'],
                  ['cover', '填充裁切']
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={preferences.wallpaperFit === value}
                  aria-label={label}
                  className={cn(
                    'ft-rotation-segmented-option',
                    preferences.wallpaperFit === value &&
                      'ft-rotation-segmented-option--selected'
                  )}
                  disabled={controlsDisabled}
                  onClick={() =>
                    void applyPreviewPatch(
                      { wallpaperFit: value },
                      value === 'contain' ? '壁纸已完整显示' : '壁纸已填充裁切'
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="ft-hint">
              完整显示不会裁掉画面；多出的区域由柔和背景补足。窗口变化时自动适配。
            </span>
          </div>
          <WallpaperRotationSettings
            rotation={preferences.wallpaperRotation}
            nextChangeAt={catalog?.rotation?.nextChangeAt ?? null}
            eligibleCount={catalog?.rotation?.eligibleCount ?? catalog?.items.length ?? 0}
            disabled={controlsDisabled || blurSaving}
            drafts={rotationDrafts}
            onSave={(wallpaperRotation) =>
              applyPreviewPatch({ wallpaperRotation }, '壁纸轮换设置已更新')
            }
          />
          <div className="ft-field">
            <div className="ft-appearance-labelrow">
              <span className="ft-label">内存自动优化</span>
              <span className="ft-hint">
                当前{preferences.memoryAutoOptimize ? '已开启' : '已关闭'}
              </span>
            </div>
            <div className="ft-btnrow">
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                onClick={onOpenMemory}
                disabled={!onOpenMemory}
                data-testid="appearance-open-memory"
              >
                打开内存与性能设置
              </button>
            </div>
          </div>
          <div className="ft-btnrow ft-appearance-actions">
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => void importWallpaper()}
              disabled={controlsDisabled}
              data-testid="wallpaper-import-button"
            >
              <ImagePlus className="ts-icon" />
              {importBusy ? '正在导入…' : '导入壁纸'}
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--ghost ts-btn--sm"
              onClick={() => void resetAppearance()}
              disabled={controlsDisabled}
              data-testid="appearance-reset"
            >
              <RotateCcw className="ts-icon" />
              恢复默认外观
            </button>
          </div>
        </div>

        <div className="ft-field ft-glass-controls">
          <div className="ft-switchrow">
            <div className="ft-switchtext">
              <strong>毛玻璃效果</strong>
              <span>只控制背景模糊；关闭后仍保留液态玻璃材质、边缘高光与壁纸。</span>
            </div>
            <input
              className="ft-toggle"
              type="checkbox"
              role="switch"
              aria-label="毛玻璃效果"
              checked={preferences.glassEnabled}
              disabled={controlsDisabled || blurSaving}
              onChange={(event) =>
                void applyPreviewPatch(
                  { glassEnabled: event.target.checked },
                  event.target.checked ? '已开启毛玻璃' : '已关闭毛玻璃'
                )
              }
              data-testid="glass-enabled-switch"
            />
          </div>
          <div className="ft-blur-control">
            <label className="ft-label" htmlFor="appearance-glass-blur">
              模糊度
            </label>
            <input
              id="appearance-glass-blur"
              className="ft-blur-range"
              type="range"
              min={0}
              max={32}
              step={1}
              value={blurValue}
              disabled={!preferences.glassEnabled || controlsDisabled || blurSaving}
              aria-valuemin={0}
              aria-valuemax={32}
              aria-valuenow={blurValue}
              aria-valuetext={`${blurValue} 像素`}
              onChange={(event) => {
                const value = Number(event.target.value)
                pendingBlurRef.current = value
                setPreview({ glassBlurPx: value })
              }}
              onPointerUp={() => void commitBlur()}
              onKeyUp={() => void commitBlur()}
              onBlur={() => void commitBlur()}
              data-testid="glass-blur-slider"
            />
            <output className="ft-blur-output" htmlFor="appearance-glass-blur">
              {blurValue} px
            </output>
          </div>
          <span className="ft-hint">
            0 表示不模糊（保留半透明材质），32 为最模糊；松开滑杆或键盘调整后保存。
          </span>
        </div>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) setDeleteTarget(null)
        }}
        title="删除导入的壁纸"
        description="将从 FlowTask 的数据目录中删除这张导入壁纸。原始文件不会被删除；如果正在使用，会改用回退壁纸。"
        confirmLabel={deleteBusy ? '删除中…' : '确认删除'}
        destructive
        disabled={deleteBusy}
        onConfirm={() => void deleteImported()}
      />
    </section>
  )
}
