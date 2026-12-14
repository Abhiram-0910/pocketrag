// Where an open popover goes. Positions are set through the CSSOM: the production CSP blocks
// style attributes in markup, not script-set properties.
const MARGIN = 8
const GAP = 4

/** How far to move [start, end] so it fits inside [min, max] (its start edge wins). */
export function shiftInto(start: number, end: number, min: number, max: number): number {
  const over = Math.min(0, max - end)
  return over + Math.max(0, min - (start + over))
}

/** Top of a panel `h` tall beside its trigger: on the side asked for, unless only the other has room. */
export function placeTop(t: { top: number; bottom: number }, h: number, side: 'top' | 'bottom', vh: number): number {
  const below = t.bottom + GAP
  const above = t.top - GAP - h
  const fitsBelow = below + h <= vh - MARGIN
  const fitsAbove = above >= MARGIN
  const top = side === 'bottom' ? (fitsBelow || !fitsAbove ? below : above) : fitsAbove || !fitsBelow ? above : below
  return top + shiftInto(top, top + h, MARGIN, vh - MARGIN)
}

/** Places a top-layer panel (position: fixed) next to its trigger, inside the window. */
export function placeByTrigger(panel: HTMLElement, trigger: HTMLElement, align: 'start' | 'end', side: 'top' | 'bottom'): void {
  const t = trigger.getBoundingClientRect()
  const { offsetWidth: w, offsetHeight: h } = panel
  const left = align === 'start' ? t.left : t.right - w
  panel.style.left = `${Math.round(left + shiftInto(left, left + w, MARGIN, document.documentElement.clientWidth - MARGIN))}px`
  panel.style.top = `${Math.round(placeTop(t, h, side, window.innerHeight))}px`
}

/** For a panel that scrolls with the thread (the Receipt): moves it sideways until the thread
 * doesn't cut it, then scrolls it into view (the newest answer's opens behind the composer). */
export function keepInView(panel: HTMLElement): void {
  let clip = panel.parentElement
  while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement
  const pane = (clip ?? document.documentElement).getBoundingClientRect()
  const box = panel.getBoundingClientRect()
  const dx = Math.round(shiftInto(box.left, box.right, pane.left + MARGIN, pane.left + (clip ?? document.documentElement).clientWidth - MARGIN))
  if (dx !== 0) panel.style.translate = `${dx}px`
  panel.scrollIntoView({ block: 'nearest' })
}
