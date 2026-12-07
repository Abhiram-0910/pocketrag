import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

interface TriggerProps {
  'aria-expanded': boolean
  'aria-controls': string
  'aria-haspopup'?: 'menu' | 'dialog'
  onClick: () => void
  ref: (el: HTMLButtonElement | null) => void
}

/**
 * A button and the panel it opens, positioned under it (no top layer, no inline style: the
 * CSP has no 'unsafe-inline' for styles). Esc or a click outside closes it and focus goes
 * back to the button. `close` is handed to the panel for its own actions.
 */
export function Popover({
  trigger,
  children,
  align = 'start',
  side = 'bottom',
  role = 'dialog',
  label,
  panelClassName = 'w-72',
}: {
  trigger: (props: TriggerProps) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'start' | 'end'
  side?: 'bottom' | 'top'
  role?: 'dialog' | 'menu'
  label: string
  panelClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  // Move focus into the panel when it opens (first control, else the panel itself).
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]')
    ;(first ?? panel)?.focus()
  }, [open])

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
        if (role === 'menu' && open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          const items = [...(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])]
          if (items.length === 0) return
          e.preventDefault()
          const at = items.indexOf(document.activeElement as HTMLElement)
          items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
        }
      }}
    >
      {trigger({
        'aria-expanded': open,
        'aria-controls': id,
        ...(role === 'menu' ? { 'aria-haspopup': 'menu' as const } : {}),
        onClick: () => setOpen((o) => !o),
        ref: (el) => {
          buttonRef.current = el
        },
      })}
      {open && (
        <div
          ref={panelRef}
          id={id}
          role={role}
          aria-label={label}
          tabIndex={-1}
          className={`absolute z-40 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-surface p-1 text-sm text-fg shadow-lg focus:outline-none ${
            side === 'bottom' ? 'top-full mt-1' : 'bottom-full mb-1'
          } ${align === 'start' ? 'left-0' : 'right-0'} ${panelClassName}`}
        >
          {children(() => close())}
        </div>
      )}
    </span>
  )
}

/** A row of a role="menu" popover. */
export function MenuItem({
  children,
  onSelect,
  danger = false,
  disabled = false,
}: {
  children: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={`flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-left text-sm hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? 'text-danger' : 'text-fg'
      }`}
    >
      {children}
    </button>
  )
}
