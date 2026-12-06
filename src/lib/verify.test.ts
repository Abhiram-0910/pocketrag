import { describe, expect, it } from 'vitest'
import { bookValue, disagrees, modelValue, parseValue } from './verify'

describe('verify values', () => {
  it('reads the book value of math.pdf problems 3, 9 and 10 (as the maths rebuild writes them)', () => {
    expect(bookValue('3. f ^(′)(2) = lim x → 2 (x + −)/(x − 2) (1)/(x) (5)/(2) = (3)/(4 ) .')).toBe(0.75)
    expect(bookValue('9. From h (1) = f (1) g (1) and h^(′)(1) = f ^(′)(1) g (1) + f (1) g^(′)(1) it follows that g^(′)(1) = 9.')).toBe(9)
    // Runs into the next entry: only its own entry counts.
    expect(bookValue('10. 2 f ( g (1)) · f ^(′)( g (1)) · g^(′)(1) = 120. 11. f ^(′)( x ) = − (2)/(( x − 2)^2')).toBe(120)
  })

  it('gives up on multi-part and non-numeric answers', () => {
    expect(bookValue('5. (a) f′(a) = 2 (b) = 3')).toBeNull()
    expect(bookValue('4. y = 2x + 1')).toBeNull()
    expect(bookValue('7. = 2√3')).toBeNull()
    expect(bookValue('8. The limit does not exist.')).toBeNull()
  })

  it('reads the model FINAL line in its usual shapes', () => {
    expect(modelValue('work…\nFINAL: 8')).toBe(8)
    expect(modelValue("FINAL: g'(1) = 8")).toBe(8)
    expect(modelValue('FINAL: $\\frac{3}{4}$')).toBe(0.75)
    expect(modelValue('FINAL: 0.75')).toBe(0.75)
    expect(modelValue('FINAL: −2/3')).toBeCloseTo(-2 / 3)
    expect(modelValue('FINAL: 8x')).toBeNull()
    expect(modelValue('no final line')).toBeNull()
  })

  it('disagrees only when both parse and differ', () => {
    expect(disagrees(9, 8)).toBe(true)
    expect(disagrees(0.75, parseValue('3/4'))).toBe(false)
    expect(disagrees(120, null)).toBe(false)
  })
})

describe('verify values — PDF text shapes from the sweep', () => {
  it('rejoins spaced decimals and drops Note asides', () => {
    expect(bookValue('5. The linearization of the function f at a = 5 is L ( x ) = 2 + 4( x − 5). Thus f (4 . 9) ≈ L (4 . 9) = 2 − 0 . 4 = 1 . 6.')).toBe(1.6)
    expect(bookValue('11. Thus ln 0 . 9 ≈ L (0 . 9) = − 0 . 1. (Note: MAPLE gives ln 0 . 9 ≈ − . 1053605157.)')).toBe(-0.1)
  })
  it('stops at the next entry even without a full stop before it', () => {
    expect(bookValue('11. − (2)/(3 18. a = b = 4. Rationalize the numerator.')).toBeNull()
  })
})
