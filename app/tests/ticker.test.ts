import { describe, expect, it } from 'vitest'
import { candles, change, usd } from '../src/ui/ticker'

describe('the price panel', () => {
  it('groups prices into candles that join up', () => {
    const k = candles([[0, 100], [0.5, 105], [1.5, 98], [2.1, 99], [3.9, 101]], 2)
    expect(k).toEqual([
      { t: 0, open: 100, high: 105, low: 98, close: 98 },
      { t: 2, open: 98, high: 101, low: 98, close: 101 },
    ])
  })

  it('shows more places for cheaper coins', () => {
    expect(usd(9_712_345_000_000)).toBe('$97,123.45')
    expect(usd(18_742_100_000)).toBe('$187.421')
    expect(usd(212_345_678)).toBe('$2.1235')
  })

  it('says how far the coin moved since the match began', () => {
    expect(change(100_500, 100_000)).toBe('+0.500%')
    expect(change(99_000, 100_000)).toBe('−1.000%')
    expect(change(99_999_999, 100_000_000)).toBe('0.000%')
  })
})
