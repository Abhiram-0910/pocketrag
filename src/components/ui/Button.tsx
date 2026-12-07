import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { CircleNotch } from '@phosphor-icons/react'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  loading?: boolean
  children: ReactNode
  ref?: Ref<HTMLButtonElement>
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover disabled:opacity-50',
  secondary: 'border border-line-strong bg-surface text-fg hover:bg-subtle disabled:text-muted disabled:opacity-60',
  ghost: 'text-fg hover:bg-subtle disabled:text-muted disabled:opacity-60',
  destructive: 'bg-danger text-on-accent hover:opacity-90 disabled:opacity-50',
}

/** Shared button: variant styling, loading spinner, focus ring. 36px tall (40px on touch screens). */
export function Button({ variant = 'primary', loading = false, disabled, className = '', children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed pointer-coarse:min-h-10 ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {loading && <CircleNotch className="size-4 animate-spin motion-reduce:animate-none" weight="bold" aria-hidden="true" />}
      {children}
    </button>
  )
}

/** A square icon-only button; the label is its accessible name (and tooltip). */
export function IconButton({
  label,
  children,
  className = '',
  ref,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted transition-colors duration-150 hover:bg-subtle hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 pointer-coarse:size-10 ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}
