import { Info } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { Popover } from './Popover'

/**
 * The one way an explanation is shown (v1.9): a small (i) button whose popover holds the text.
 * Keyboard: Enter/Space opens, Esc closes, focus returns to the button.
 */
export function InfoTip({ label, children, align = 'start', side = 'bottom' }: { label: string; children: ReactNode; align?: 'start' | 'end'; side?: 'bottom' | 'top' }) {
  return (
    <Popover
      label={label}
      align={align}
      side={side}
      panelClassName="w-72 p-3 text-[13px] leading-relaxed text-muted"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          aria-label={label}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-subtle hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          <Info className="size-4" weight="regular" aria-hidden="true" />
        </button>
      )}
    >
      {() => <div data-infotip>{children}</div>}
    </Popover>
  )
}
