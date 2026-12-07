import { useId, type ReactNode } from 'react'
import { InfoTip } from './InfoTip'

/** An on/off setting: a native checkbox with role="switch", styled as a track and knob; its
 * explanation, if any, is an InfoTip beside the label (v1.9). */
export function Switch({
  checked,
  onChange,
  label,
  info,
  status,
  disabled = false,
  ...data
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  info?: ReactNode
  // One short line of state under the label (e.g. "22.6 kB kept"), not an explanation.
  status?: ReactNode
  disabled?: boolean
} & Record<`data-${string}`, string | boolean>) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4 py-2" {...data}>
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="cursor-pointer text-sm font-medium text-fg">
            {label}
          </label>
          {info && <InfoTip label={`About ${label}`}>{info}</InfoTip>}
        </div>
        {status && <p className="text-xs text-muted">{status}</p>}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="relative mt-0.5 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full border border-line-strong bg-subtle transition-colors duration-150 before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-muted before:transition-transform before:duration-150 checked:border-accent checked:bg-accent checked:before:translate-x-4 checked:before:bg-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  )
}
