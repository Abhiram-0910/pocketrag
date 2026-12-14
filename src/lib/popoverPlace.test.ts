import { describe, expect, it } from 'vitest'
import { placeTop, shiftInto } from './popoverPlace'

describe('shiftInto', () => {
  it('leaves a panel that fits, and moves one that overflows either side', () => {
    expect(shiftInto(20, 300, 8, 382)).toBe(0)
    expect(shiftInto(227, 515, 8, 382)).toBe(-133) // the answer-labels tip at 390px
    expect(shiftInto(-40, 200, 8, 382)).toBe(48)
  })
  it('keeps the left edge in view when the panel is wider than the pane', () => {
    expect(shiftInto(100, 600, 8, 382)).toBe(-92)
  })
})

describe('placeTop', () => {
  it('opens on the side asked for, flips when only the other has room, and stays in the window', () => {
    expect(placeTop({ top: 100, bottom: 130 }, 200, 'bottom', 900)).toBe(134)
    expect(placeTop({ top: 780, bottom: 810 }, 102, 'bottom', 900)).toBe(674) // the last document's menu
    expect(placeTop({ top: 60, bottom: 90 }, 200, 'top', 900)).toBe(94)
    expect(placeTop({ top: 200, bottom: 230 }, 380, 'top', 420)).toBe(8)
  })
})
