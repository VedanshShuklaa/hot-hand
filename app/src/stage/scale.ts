export interface Range { lo: number; hi: number }

/** The chart never zooms in closer than this share of the price, or calm seconds would look wild. */
const LEAST = 0.06

/** The vertical range to show: the line itself, plus any useful level that is close enough. */
export function fit(lo: number, hi: number, levels: readonly number[], base: number): Range {
  const span = Math.max(hi - lo, base * LEAST), mid = (lo + hi) / 2
  let bottom = mid - span / 2, top = mid + span / 2
  for (const level of levels) if (level >= mid - span * 1.5 && level <= mid + span * 1.5) {
    bottom = Math.min(bottom, level)
    top = Math.max(top, level)
  }
  const pad = (top - bottom) * 0.12
  return { lo: bottom - pad, hi: top + pad }
}
