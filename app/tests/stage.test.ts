import { describe, expect, test } from 'vitest'
import { layout, waiting, type Box } from '../src/stage/layout'
import { fit } from '../src/stage/scale'
import { Spring } from '../src/stage/spring'

describe('spring', () => {
  const run = (s: Spring, seconds: number, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) s.step(dt); return s.x }

  test('settles on its target', () => {
    const s = new Spring(0)
    s.target = 100
    expect(run(s, 2)).toBeCloseTo(100, 1)
  })
  test('keeps its speed when the target changes halfway', () => {
    const s = new Spring(0)
    s.target = 100
    run(s, 0.08)
    const speed = s.v
    s.target = -100
    expect(s.v).toBe(speed)
    expect(run(s, 2)).toBeCloseTo(-100, 1)
  })
  test('a loose spring overshoots and a tight one does not', () => {
    const peak = (s: Spring) => { s.target = 1; let top = 0; for (let i = 0; i < 120; i++) { s.step(1 / 60); top = Math.max(top, s.x) } return top }
    expect(peak(new Spring(0, 300, 12))).toBeGreaterThan(1.2)
    expect(peak(new Spring(0, 170, 30))).toBeLessThan(1.01)
  })
  test('survives a long pause between frames', () => {
    const s = new Spring(0, 600, 20)
    s.target = 50
    for (let i = 0; i < 30; i++) s.step(0.25)
    expect(s.x).toBeCloseTo(50, 1)
  })
})

describe('layout', () => {
  const sizes = [[360, 640], [375, 667], [390, 780], [412, 915], [720, 820], [820, 1180], [1024, 700], [1280, 720], [1440, 900], [1920, 1080]] as const
  const around = (at: readonly (readonly [number, number])[], s: { w: number; h: number }): Box => {
    const xs = at.map(p => p[0]), ys = at.map(p => p[1])
    return { x: Math.min(...xs) - s.w / 2, y: Math.min(...ys) - s.h / 2, w: Math.max(...xs) - Math.min(...xs) + s.w, h: Math.max(...ys) - Math.min(...ys) + s.h }
  }
  const apart = (a: Box, b: Box) => a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5

  test('a page that opens out of sight, with no size, still gets cards that can be drawn', () => {
    const l = layout(0, 0)
    for (const size of [l.card, l.mini, l.draft]) expect(Math.min(size.w, size.h)).toBeGreaterThan(20)
  })

  const sideways = [[667, 375], [844, 390], [932, 430]] as const

  test.each([...sizes, ...sideways])('%i by %i: nothing leaves the screen or covers anything else', (w, h) => {
    const l = layout(w, h)
    const boxes: Record<string, Box> = {
      title: l.title, rivalMoney: l.rivalMoney, rivalHand: around(l.rival, l.mini), chart: l.chart,
      timer: { x: l.timer.x0, y: l.timer.y - 6, w: l.timer.x1 - l.timer.x0, h: 12 }, hint: l.hint, myMoney: l.myMoney, hand: around(l.hand, l.card),
    }
    for (const [name, b] of Object.entries(boxes)) {
      expect(b.x, name).toBeGreaterThanOrEqual(0)
      expect(b.y, name).toBeGreaterThanOrEqual(0)
      expect(b.x + b.w, name).toBeLessThanOrEqual(w + 0.5)
      expect(b.y + b.h, name).toBeLessThanOrEqual(h + 0.5)
      expect(Math.min(b.w, b.h), name).toBeGreaterThan(8)
    }
    const all = Object.entries(boxes)
    all.forEach(([a, x], i) => all.slice(i + 1).forEach(([b, y]) => expect(apart(x, y), `${a} and ${b}`).toBe(true)))
  })
  test.each(sizes)('%i by %i: cards and choices are big enough to tap and stay on screen', (w, h) => {
    const l = layout(w, h), draft = around(l.draft.at, l.draft)
    expect(l.card.w).toBeGreaterThanOrEqual(88)
    expect(l.mini.w).toBeGreaterThanOrEqual(44)
    expect(l.draft.w).toBeGreaterThanOrEqual(96)
    expect(draft.x).toBeGreaterThanOrEqual(0)
    expect(draft.x + draft.w).toBeLessThanOrEqual(w)
    expect(apart(draft, around(l.hand, l.card))).toBe(true)
  })
  test.each([...sizes, ...sideways])('%i by %i: your help line and money lie on the table, not on the devil', (w, h) => {
    const l = layout(w, h)
    expect(l.table).toBeLessThanOrEqual(Math.min(l.hint.y, l.myMoney.y))
  })
  test.each([...sizes, ...sideways])('%i by %i: the choices never cover the devil\'s eyes', (w, h) => {
    const l = layout(w, h), k = l.devil.scale * 1.07
    const eyes = { x: l.devil.x - 110 * k, y: l.devil.y - 212 * k, w: 220 * k, h: 80 * k }
    for (const [x, y] of l.draft.at) expect(apart({ x: x - l.draft.w / 2, y: y - l.draft.h / 2, w: l.draft.w, h: l.draft.h }, eyes)).toBe(true)
  })
  test.each([...sizes, ...sideways])('%i by %i: locked cards wait inside the chart, and leave room for the line', (w, h) => {
    const l = layout(w, h), { chart, down } = l
    for (const at of [1 / 4, 2 / 4, 3 / 4]) {
      const [mine, theirs] = waiting(l, at).map(([x, y]) => ({ x: x - down.w / 2, y: y - down.h / 2, w: down.w, h: down.h }))
      for (const b of [mine, theirs]) expect(b.x >= chart.x && b.y >= chart.y && b.x + b.w <= chart.x + chart.w && b.y + b.h <= chart.y + chart.h).toBe(true)
      expect(mine.y - (theirs.y + theirs.h)).toBeGreaterThan(chart.h * 0.15)
    }
  })
  test('the chart gets most of the width', () => {
    for (const [w, h] of sizes) expect(layout(w, h).chart.w / w).toBeGreaterThan(0.85)
  })
})

describe('chart scale', () => {
  test('a calm price still gets a readable scale', () => {
    const r = fit(1000, 1001, [], 1000)
    expect(r.hi - r.lo).toBeGreaterThanOrEqual(60)
    expect((r.hi + r.lo) / 2).toBeCloseTo(1000.5, 1)
  })
  test('the line never touches the edges', () => {
    const r = fit(800, 1400, [], 1000)
    expect(r.lo).toBeLessThan(800 - 30)
    expect(r.hi).toBeGreaterThan(1400 + 30)
  })
  test('a nearby level is kept in view and a far one is not', () => {
    expect(fit(950, 1050, [900], 1000).lo).toBeLessThan(900)
    expect(fit(990, 1010, [667], 1000).lo).toBeGreaterThan(667)
  })
})
