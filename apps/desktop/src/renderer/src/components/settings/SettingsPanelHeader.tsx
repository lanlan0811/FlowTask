import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function SettingsPanelHeader({
  icon: Icon,
  title,
  description,
  badge
}: {
  icon: LucideIcon
  title: string
  description: string
  badge?: ReactNode
}) {
  return (
    <div className="ft-settings-panel-head">
      <span className="ft-settings-panel-icon" aria-hidden="true">
        <Icon className="ts-icon" />
      </span>
      <div className="ft-settings-panel-copy">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      {badge ? <div className="ft-settings-panel-badge">{badge}</div> : null}
    </div>
  )
}
