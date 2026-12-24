import type { ThemePreference } from '@flowtask/contracts'
import { cn } from '@/lib/utils'

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '黑色' }
]

/**
 * Three immediately clickable radio buttons. This deliberately is not a
 * select/popover: choosing the theme must take one click and every choice must
 * stay visible.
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
    <div className="ft-themeseg" role="radiogroup" aria-label="主题">
      {THEME_OPTIONS.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            className={cn('ft-themeseg-option', selected && 'ft-themeseg-option--selected')}
            disabled={disabled}
            onClick={() => {
              if (!selected) onValueChange(option.value)
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
