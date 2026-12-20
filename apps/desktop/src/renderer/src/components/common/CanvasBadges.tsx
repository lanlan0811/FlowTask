import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type CanvasTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

const TONE_CLASS: Record<CanvasTone, string> = {
  neutral: '',
  success: 'ts-badge--success',
  warning: 'ts-badge--warning',
  danger: 'ts-badge--danger',
  info: 'ts-badge--info'
}

export function CanvasBadge({
  tone = 'neutral',
  children,
  className
}: {
  tone?: CanvasTone
  children: ReactNode
  className?: string
}) {
  return <span className={cn('ts-badge', TONE_CLASS[tone], className)}>{children}</span>
}
