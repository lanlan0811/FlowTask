import { useId } from 'react'
import { cn } from '@/lib/utils'

export function BrandMark({ className }: { className?: string }) {
  const rawId = useId()
  const uid = rawId.replace(/:/g, '')
  const top = `${uid}-top`
  const left = `${uid}-left`
  const right = `${uid}-right`
  const check = `${uid}-check`
  const shadow = `${uid}-shadow`

  return (
    <svg viewBox="0 0 256 256" className={cn('shrink-0', className)} aria-hidden="true">
      <defs>
        <linearGradient id={top} x1="0" y1="0" x2="1" y2="0.8">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="1" stopColor="#0ea5e9" />
        </linearGradient>
        <linearGradient id={left} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1d4ed8" />
          <stop offset="1" stopColor="#0b1838" />
        </linearGradient>
        <linearGradient id={right} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0b1838" />
          <stop offset="1" stopColor="#050a16" />
        </linearGradient>
        <linearGradient id={check} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#5eead4" />
          <stop offset="0.5" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#c4b5fd" />
        </linearGradient>
        <filter id={shadow} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="14" stdDeviation="12" floodColor="#0f172a" floodOpacity="0.24" />
        </filter>
      </defs>
      <g filter={`url(#${shadow})`}>
        <path
          d="M128 30 L214 80 L128 130 L42 80 Z"
          fill={`url(#${top})`}
          stroke="#ffffff"
          strokeOpacity="0.3"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M42 80 L128 130 L128 224 L42 174 Z"
          fill={`url(#${left})`}
          stroke="#ffffff"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M214 80 L214 174 L128 224 L128 130 Z"
          fill={`url(#${right})`}
          stroke="#ffffff"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M42 80 L128 130 L214 80"
          fill="none"
          stroke="#7dd3fc"
          strokeOpacity="0.7"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path
          d="M166 140 L182 158 L204 126"
          fill="none"
          stroke={`url(#${check})`}
          strokeWidth="13"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}
