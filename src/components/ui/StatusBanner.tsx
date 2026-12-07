import type { ReactNode } from 'react'
import { CheckCircle, Info, Warning, XCircle, type Icon } from '@phosphor-icons/react'

type StatusVariant = 'error' | 'warning' | 'success' | 'info'

interface StatusBannerProps {
  variant: StatusVariant
  children: ReactNode
  className?: string
  // Set when rendered inside an always-mounted aria-live container, which does the
  // announcing — the banner then drops its own role so it isn't announced twice.
  inLiveRegion?: boolean
}

// v1.9: one quiet surface for every variant; the icon (and its colour) tells them apart.
const VARIANT_CONFIG: Record<StatusVariant, { icon: Icon; iconClass: string; border: string }> = {
  error: { icon: XCircle, iconClass: 'text-danger', border: 'border-danger' },
  warning: { icon: Warning, iconClass: 'text-warn', border: 'border-line' },
  success: { icon: CheckCircle, iconClass: 'text-ok', border: 'border-line' },
  info: { icon: Info, iconClass: 'text-muted', border: 'border-line' },
}

/** Shared status/error/warning/success/info banner — one visual convention. */
export function StatusBanner({ variant, children, className = '', inLiveRegion = false }: StatusBannerProps) {
  const { icon: VariantIcon, iconClass, border } = VARIANT_CONFIG[variant]
  return (
    <div
      role={inLiveRegion ? undefined : variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded-sm border bg-surface px-3 py-2 text-sm text-fg ${border} ${className}`}
    >
      <VariantIcon className={`mt-0.5 size-4 shrink-0 ${iconClass}`} weight="bold" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}
