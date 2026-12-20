import * as SelectPrimitive from '@radix-ui/react-select'
import type { ThemePreference } from '@flowtask/contracts'
import { SelectContent, SelectItem } from '@/components/ui/select'

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]

/**
 * 画布中的主题分段选择器。
 * 视觉上是三段式分段控件，但保留 combobox 语义与下拉选项，兼容既有 e2e（getByRole('combobox') + option）。
 */
export function ThemeSegmentedSelect({
  value,
  disabled = false,
  onValueChange
}: {
  value: ThemePreference
  disabled?: boolean
  onValueChange: (value: ThemePreference) => void
}) {
  return (
    <SelectPrimitive.Root
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(next as ThemePreference)}
    >
      <SelectPrimitive.Trigger
        className="ft-themeseg"
        aria-label="主题"
        style={{
          width: '100%',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.5 : undefined
        }}
      >
        {THEME_OPTIONS.map((option) => {
          const selected = option.value === value
          return (
            <span
              key={option.value}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 'var(--ts-space-2)',
                borderRadius: 'var(--ts-radius-sm)',
                fontSize: 'var(--ts-fs-sm)',
                lineHeight: 'var(--ts-lh-snug)',
                color: selected
                  ? 'var(--ts-color-action-primary)'
                  : 'var(--ts-color-text-secondary)',
                background: selected ? 'var(--ts-color-bg-surface)' : 'transparent',
                fontWeight: selected ? 'var(--ts-weight-medium)' : 'var(--ts-weight-regular)',
                boxShadow: selected ? 'var(--ts-shadow-sm)' : 'none'
              }}
            >
              {option.label}
            </span>
          )
        })}
      </SelectPrimitive.Trigger>
      <SelectContent>
        {THEME_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </SelectPrimitive.Root>
  )
}
