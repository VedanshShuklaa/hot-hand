import { Container, FillPattern, Graphics, Sprite } from 'pixi.js'
import { C, clamp, lerp } from '../art/ink'
import { ONE, type Card } from '../rules'
import type { Art, Who } from './art'
import type { Fire } from './fire'
import { chartX, waiting, type Layout, type Spot } from './layout'
import { fit } from './scale'
import { Spring } from './spring'
import { candles, look } from '../ui/ticker'

/** How many candles fit across a round when the chart draws candles or bars. */
const CANDLES = 64

/** The level that matters to you: where you bought, or where your bet on a fall started. */
export interface Level { index: number; label: string; since: number; up: boolean }

export interface ChartState {
  /** How far through the round we are, 0 to 1. */
  at: number
  index: number
  /** Index when the round began. */
  base: number
  turn: number
  /** Whose card still has to be locked for the next bell: yours and your rival's. Null when no card can be. */
  open: readonly [boolean, boolean] | null
  level: Level | null
  /** Index that would burn you out, or 0. */
  ruin: number
  leveraged: boolean
  running: boolean
  /** A shield: your SOL can't fall below this index until the bell. */
  guard: { index: number; from: number; to: number } | null
  /** The background is red, so red areas need another colour. */
  hot: boolean
}

export function dashes(g: Graphics, x0: number, y: number, x1: number, on: number, off: number) {
  for (let x = x0; x < x1; x += on + off) g.moveTo(x, y).lineTo(Math.min(x + on, x1), y)
}

/** The price line with everything drawn around it. */
export class Chart {
  readonly view = new Container()
  /** Shows 1, 2, 3 behind the line. */
  private count: Sprite
  private under = new Graphics()
  private line = new Graphics()
  private stamps = new Container()
  private tag: Sprite
  private note: Sprite
  private warning: Sprite
  private labels: Sprite[]
  private points: [number, number][] = []
  private placed: { sprite: Sprite; card: Card; who: Who; at: number; index: number; pop: Spring }[] = []
  private lo = new Spring(ONE * 0.97, 110, 21)
  private hi = new Spring(ONE * 1.03, 110, 21)
  private fade = new Spring(0, 90, 19)
  private countPop = new Spring(1, 300, 16)
  private counting = 0
  /** Where the line ends right now, on screen. */
  tip: Spot = [0, 0]
  /** Recent speed of the line, in shares of the chart's height per second. */
  rush = 0

  /** A part of the chart for every card, and one more in which you only ride. */
  /** Comic-book dots over the colour between the line and your level: dark green where you are up, dark red where you are down. */
  private dots: [FillPattern, FillPattern]

  constructor(private art: Art, private l: Layout, private fire: Fire, private cards: number) {
    const s = l.s
    const tile = (colour: string) => new FillPattern({
      texture: art.picture(`dots ${colour}`, 16, 16, g => {
        g.fillStyle = colour
        for (const [x, y] of [[4, 4], [12, 12]]) { g.beginPath(); g.arc(x, y, 2.7, 0, Math.PI * 2); g.fill() }
      }),
      repetition: 'repeat',
    })
    this.dots = [tile('rgba(6, 74, 40, 0.62)'), tile('rgba(110, 16, 22, 0.6)')]
    this.count = new Sprite({ anchor: 0.5, alpha: 0 })
    this.tag = new Sprite({ anchor: { x: 0, y: 0.5 } })
    this.note = new Sprite({ anchor: { x: 1, y: 0.5 }, visible: false })
    this.warning = new Sprite({ anchor: { x: 1, y: 0.5 }, visible: false, texture: art.tag('You burn out here', 15 * s, C.red, C.creamLight) })
    this.labels = Array.from({ length: cards + 1 }, (_, i) => new Sprite({ texture: art.label(i < cards ? `Card ${i + 1}` : 'Last ride', 16 * s, C.creamLight, 700), anchor: { x: 0, y: 0 } }))
    this.view.addChild(this.under, this.count, ...this.labels, this.line, this.stamps, this.note, this.warning, this.tag)
    this.view.eventMode = 'none'
    this.view.visible = false
  }

  set shown(on: boolean) { this.fade.target = on ? 1 : 0 }
  get shown() { return this.fade.target > 0.5 }

  x(at: number) { return chartX(this.l, at) }
  y(index: number) { const { chart } = this.l; return chart.y + chart.h * (1 - (index - this.lo.x) / (this.hi.x - this.lo.x)) }

  /** Starts an empty chart for a new round. */
  reset(base: number) {
    this.points = [[0, base]]
    for (const p of this.placed) p.sprite.destroy()
    this.placed = []
    const r = fit(base, base, [], base)
    this.lo.set(r.lo)
    this.hi.set(r.hi)
  }

  /** Carries on from a chart that was drawn for another screen size. */
  resume(old: Chart) {
    this.points = old.points
    this.lo.set(old.lo.x)
    this.hi.set(old.hi.x)
    for (const p of old.placed) this.stamp(p.card, p.who, p.at, p.index, 1)
  }

  stamp(card: Card, who: Who, at: number, index: number, size = 2.4) {
    const sprite = new Sprite({ texture: this.art.stamp(card, who, 15 * this.l.s), anchor: 0.48 }), pop = new Spring(size, 380, 17)
    pop.target = 1
    this.placed.push({ sprite, card, who, at, index, pop })
    this.stamps.addChild(sprite)
  }

  countdown(n: number) {
    if (n === this.counting) return
    this.counting = n
    if (!n) return
    this.count.texture = this.art.title(String(n), this.l.chart.h * 0.62, C.creamLight, '#1b0f1400')
    this.countPop.x = 1.5
  }

  /** The same prices as candles or bars: one for each short stretch of the round, thick and inked like the rest. */
  private drawCandles(state: ChartState, s: number) {
    const { line } = this, step = 1 / CANDLES, slot = this.x(step) - this.x(0), body = Math.max(3 * s, slot * 0.62)
    const down = state.hot ? C.ink : C.red, rim = state.leveraged ? C.mustard : C.ink
    for (const k of candles([...this.points, [state.at, state.index]], step)) {
      const x = this.x(k.t + step / 2), rise = k.close >= k.open, fill = rise ? C.green : down
      const yHigh = this.y(k.high), yLow = this.y(k.low), yOpen = this.y(k.open), yClose = this.y(k.close)
      if (look.kind === 'candles') {
        line.moveTo(x, yHigh).lineTo(x, yLow).stroke({ width: 3 * s, color: rim, cap: 'round' })
        const top = Math.min(yOpen, yClose), tall = Math.max(3 * s, Math.abs(yClose - yOpen))
        line.roundRect(x - body / 2, top, body, tall, 2 * s).fill(fill).stroke({ width: 2.5 * s, color: rim })
      } else {
        const half = body / 2
        for (const [width, color] of [[8 * s, rim], [3.5 * s, fill]] as const) {
          line.moveTo(x, yHigh).lineTo(x, yLow).moveTo(x - half, yOpen).lineTo(x, yOpen).moveTo(x, yClose).lineTo(x + half, yClose)
          line.stroke({ width, color, cap: 'round', join: 'round' })
        }
      }
    }
  }

  tick(dt: number, state: ChartState) {
    const { l, under, line } = this, { chart, s } = l, last = this.points[this.points.length - 1]
    this.view.alpha = this.fade.step(dt)
    this.view.visible = this.view.alpha > 0.01
    if (state.running) {
      if (!last || state.at - last[0] > 0.0022) this.points.push([state.at, state.index])
      else last[1] = state.index
    }
    let lo = state.index, hi = state.index
    for (const [, v] of this.points) { if (v < lo) lo = v; if (v > hi) hi = v }
    const range = fit(lo, hi, [state.level?.index ?? state.base, ...(state.ruin ? [state.ruin] : [])], state.base)
    this.lo.target = range.lo
    this.hi.target = range.hi
    this.lo.step(dt)
    this.hi.step(dt)
    // A big jump must never carry the line off the chart.
    const room = (this.hi.x - this.lo.x) * 0.04
    if (state.index < this.lo.x + room) this.lo.x = state.index - room
    if (state.index > this.hi.x - room) this.hi.x = state.index + room
    const before = this.tip[1]
    this.tip = [this.x(state.at), this.y(state.index)]
    this.rush = lerp(this.rush, dt ? (before - this.tip[1]) / chart.h / dt : 0, Math.min(1, dt * 12))
    if (!this.view.visible) return

    under.clear()
    const parts = this.cards + 1, edge = (i: number) => (i ? this.x(i / parts) : chart.x), top = chart.y, bottom = chart.y + chart.h, right = state.turn + 1 < parts ? edge(state.turn + 1) : chart.x + chart.w
    if (state.running) under.rect(edge(state.turn), top, right - edge(state.turn), chart.h).fill({ color: C.creamLight, alpha: 0.1 })
    for (let i = 1; i < parts; i++) {
      const next = state.running && i === state.turn + 1
      for (let y = top; y < bottom; y += 11 * s) under.circle(edge(i), y, (next ? 2.2 : 1.5) * s).fill({ color: C.creamLight, alpha: next ? 0.8 : 0.4 })
    }
    this.labels.forEach((label, i) => { label.position.set(edge(i) + 4 * s, top + 3 * s); label.alpha = !state.running || i === state.turn ? 1 : 0.6 })
    // A place for each card at the next bell, for as long as there is none.
    if (state.open) waiting(l, (state.turn + 1) / parts).forEach(([x, y], side) => {
      const { w, h } = l.down
      if (state.open![side]) under.roundRect(x - w / 2, y - h / 2, w, h, 8 * s).fill({ color: C.ink, alpha: 0.28 }).stroke({ width: 2.5 * s, color: C.creamLight, alpha: side ? 0.4 : 0.75 })
    })

    // Colour between the line and the level that matters.
    const level = state.level, zero = this.y(level ? level.index : state.base), floor = clamp(zero, top, bottom), inView = zero > top - 2 && zero < bottom + 2, from = level ? Math.max(0, level.since) : 1
    if (level && this.points.length > 1) {
      // One shape for each side of the level, so you can see when you were up and when you were down.
      for (const above of [true, false]) {
        const side = above ? Math.min : Math.max, area: number[] = [this.x(from), floor]
        for (const [t, v] of this.points) if (t >= from) area.push(this.x(t), side(this.y(v), floor))
        area.push(this.tip[0], side(this.tip[1], floor), this.tip[0], floor)
        if (area.length < 8) continue
        const good = above === level.up
        under.poly(area).fill(good ? { color: C.green, alpha: 0.62 } : { color: state.hot ? C.ink : C.red, alpha: state.hot ? 0.42 : 0.55 })
        if (!state.hot) under.poly(area).fill(this.dots[good ? 0 : 1])
      }
    }
    if (inView) dashes(under, chart.x, zero, chart.x + chart.w, 10 * s, 7 * s)
    under.stroke({ width: 3 * s, color: level ? C.mustard : C.creamLight, alpha: level ? 1 : 0.4, cap: 'round' })
    this.note.visible = !!level && inView
    if (level) {
      this.note.texture = this.art.tag(level.label, 15 * s, C.mustard)
      // Keep the note out of the way of the flame.
      const right = this.tip[0] > chart.x + chart.w - 260 * s && Math.abs(this.tip[1] - zero) < 34 * s
      this.note.anchor.x = right ? 0 : 1
      this.note.position.set(right ? chart.x + 2 * s : chart.x + chart.w - 2 * s, zero)
    }
    if (state.guard) {
      const y = this.y(state.guard.index), x0 = this.x(state.guard.from), x1 = this.x(state.guard.to)
      under.moveTo(x0, y).lineTo(x1, y).stroke({ width: 13 * s, color: C.ink, cap: 'round' })
      under.moveTo(x0, y).lineTo(x1, y).stroke({ width: 7 * s, color: C.sky, cap: 'round' })
    }
    const danger = state.ruin ? this.y(state.ruin) : 0, seen = state.ruin > 0 && danger < bottom + 4
    this.warning.visible = seen
    if (seen) {
      dashes(under, chart.x, danger, chart.x + chart.w, 14 * s, 7 * s)
      under.stroke({ width: 4 * s, color: C.red, cap: 'round' })
      this.warning.position.set(chart.x + chart.w - 2 * s, danger)
      const close = Math.max(0, 1 - Math.abs(danger - this.tip[1]) / (chart.h * 0.6))
      this.fire.burnLine([[chart.x, danger + 12 * s], [chart.x + chart.w, danger + 12 * s]], (16 + close * 34) * s, dt * 0.55, 0.9)
    }

    line.clear()
    const path = this.points.map(([t, v]) => [this.x(t), this.y(v)] as const)
    path.push(this.tip)
    const trace = () => path.forEach(([x, y], i) => (i ? line.lineTo(x, y) : line.moveTo(x, y)))
    if (look.kind === 'line') {
      trace()
      line.stroke({ width: 11 * s, color: C.ink, cap: 'round', join: 'round' })
      trace()
      line.stroke({ width: 5 * s, color: state.leveraged ? C.mustard : C.creamLight, cap: 'round', join: 'round' })
    } else this.drawCandles(state, s)
    if (state.leveraged && state.running) this.fire.burnLine(path.slice(-70), 24 * s, dt * 0.8, 0.95)

    for (const p of this.placed) {
      p.sprite.position.set(this.x(p.at), this.y(p.index) + (p.who === 'you' ? 24 : -24) * s)
      p.sprite.scale.set(Math.max(0, p.pop.step(dt)))
    }

    const change = (state.index / (level ? level.index : state.base) - 1) * 100, good = level && !level.up ? change <= 0 : change >= 0
    this.tag.texture = this.art.passingTag(`${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(1)}%`, 19 * s, good ? '#c9ffd9' : '#ffd0c8')
    const flip = this.tip[0] + this.tag.width + 34 * s > l.w
    this.tag.anchor.x = flip ? 1 : 0
    this.tag.position.set(this.tip[0] + (flip ? -26 : 24) * s, this.tip[1])

    this.count.position.set((edge(state.turn) + right) / 2, chart.y + chart.h * 0.5)
    this.count.alpha = lerp(this.count.alpha, this.counting ? 0.4 : 0, Math.min(1, dt * 14))
    this.count.scale.set(this.countPop.step(dt))

    // The flame at the tip leans away from where the price is heading.
    const heat = 30 + Math.min(34, Math.abs(this.rush) * 90)
    this.fire.burn(this.tip[0], this.tip[1] + 3 * s, heat * s, dt, -26 * s, -this.rush * 120 * s)
  }
}
