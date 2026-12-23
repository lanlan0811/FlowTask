export function FlowTaskOriginalIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 5h14v14H5z" />
      <path d="M8 9h7l-7 3h8" />
      <path d="M8 15h4" />
    </svg>
  )
}

export function FlowTaskPiMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect x="6" y="6" width="52" height="52" rx="14" fill="currentColor" opacity="0.1" />
      <path
        d="M20 45V19h24M20 31h19M38 31l8 14"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
