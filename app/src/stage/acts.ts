/** The set pieces: hands that slam cards down, cards that burn up, deals that get signed. They only move pictures. */
import { C, clamp, lerp } from '../art/ink'
import { Card, DOLLAR, type LogEntry } from '../rules'
import type { Sound } from '../sound'
import { NAMES, dollars } from '../ui/words'
import type { CardView } from './card-view'
import type { Chart } from './chart'
import type { DevilView } from './devil-view'
import { coins, impact, shout, spark } from './fx'
import type { HandView } from './hand-view'
import type { Spot } from './layout'
import { ease, type Stage } from './stage'

/** You are 0, your rival is 1. */
export type Side = 0 | 1

/** Everyone who appears in a set piece. */
export interface Cast {
  stage: Stage; sound: Sound
  chart: Chart; devil: DevilView
  claw: HandView; gloves: readonly [HandView, HandView]
}

const SHOUTS: Partial<Record<Card, string>> = { [Card.Stay]: 'Stay!', [Card.AllIn]: 'All in!', [Card.CashOut]: 'Cash out!', [Card.Shield]: 'Shield!', [Card.Steal]: 'Too late!' }
const SPENDS: readonly Card[] = [Card.Buy, Card.AllIn, Card.Devil, Card.Short]
const EARNS: readonly Card[] = [Card.Sell, Card.CashOut]

export interface Strike {
  side: Side; view: CardView; e: LogEntry
  /** When in the round it happens, from 0 to 1. */
  at: number
  /** Two cards that hit the line together lie side by side, yours on the left. */
  pair: boolean
  leverage: number
  purse: () => Spot
  /** A coin has reached the purse. */
  paid: () => void
}

/** A glove slams a card down on the price line. It ends as a small mark on the chart. */
export async function strike({ stage, sound, chart, devil, gloves }: Cast, { side, view, e, at, pair, leverage, purse, paid }: Strike) {
  const { l, layer } = stage, s = l.s, glove = gloves[side], dir = side ? -1 : 1, deal = e.card === Card.Devil
  const size1 = (pair ? 0.8 : 0.94) * (l.wide ? 1 : 0.92), w = view.w * size1
  const spot = (): Spot => {
    const half = w * (pair ? 1.06 : 0.55), h = view.h * size1 * 0.54, x = clamp(chart.x(at), l.chart.x + half, l.chart.x + l.chart.w - half)
    return [x + (pair ? w * 0.53 * -dir : 0), clamp(chart.y(e.index) - dir * 6 * s, l.chart.y + h, l.chart.y + l.chart.h - h)]
  }
  const x0 = view.x.x, y0 = view.y.x, turn0 = view.turn.x, size0 = view.size.x, lean = (side ? -0.07 : 0.06) + (Math.random() - 0.5) * 0.05
  layer.hands.addChildAt(view.view, 0)
  glove.pose('open', 0)
  glove.view.visible = true
  const hold = (x: number, y: number, turn: number, size: number, reach: number) => {
    view.place(x, y, turn, size)
    const d = dir * (view.h * size * 0.74 + reach)
    glove.view.position.set(x - Math.sin(turn) * d, y + Math.cos(turn) * d)
    glove.view.rotation = turn + (side ? Math.PI : 0)
  }
  sound.draw()
  view.lift.target = 1.5
  await stage.run(0.09, k => hold(x0, y0 + dir * 24 * s * k, turn0 - 0.1 * k * dir, size0 * (1 + 0.1 * k), (1 - k) * 330 * s), ease.out)
  await stage.run(0.1, k => {
    const [x, y] = spot()
    hold(lerp(x0, x, k), lerp(y0 + dir * 24 * s, y, k), lerp(turn0 - 0.1 * dir, lean, k), lerp(size0 * 1.1, size1 * 1.28, k), 0)
  }, ease.in)
  const [x, y] = spot()
  hold(x, y, lean, size1, 0)
  view.lift.x = 0
  view.lift.target = 0
  stage.freeze(deal ? 0.12 : 0.06)
  stage.punch((Math.random() - 0.5) * 6, -dir * (deal ? 10 : side ? 5 : 8))
  stage.kick(deal ? 1.4 : 0.5)
  sound.slap(deal)
  impact(stage, x, y, side ? 0.85 : 1, deal ? C.mustard : side ? C.cream : C.mustard)
  stage.sparks.throw(x, y, deal ? 46 : 16, 520 * s, { size: 6 * s, up: 80 * s })
  devil.jolt(0.25)
  if (deal) { devil.feel('laugh', 1.5, 0.6); sound.laugh() }
  const text = SHOUTS[e.card] ?? (deal ? `${leverage}x!` : `${NAMES[e.card]} ${dollars(e.amount)}!`), away = pair ? -dir : x > l.w / 2 ? -1 : 1
  void shout(stage, text, deal ? C.orange : side ? C.creamLight : C.mustard, x + away * w * 0.5, y - view.h * size1 * 0.5, (deal ? 50 : 32) * (side ? 0.92 : 1), 0.75)
  const tip = () => chart.tip, count = Math.round(clamp(e.amount / DOLLAR / 8, 2, 11))
  if (SPENDS.includes(e.card)) coins(stage, purse, tip, count, () => sound.coin())
  if (EARNS.includes(e.card)) coins(stage, tip, purse, count, () => { sound.coin(); paid() })
  if (deal) for (let i = 0; i < 40; i++) stage.high.puff(x + (Math.random() - 0.5) * w, y + (Math.random() - 0.5) * view.h * size1, 60 * s)
  await stage.wait(0.14)
  void stage.run(0.2, k => { const d = dir * (view.h * size1 * 0.74 + 420 * s * k); glove.view.position.set(x - Math.sin(lean) * d, y + Math.cos(lean) * d) }, ease.in).then(() => { glove.view.visible = false })
  // Long enough to read both cards.
  await stage.wait(pair ? 0.55 : 0.4)
  await stage.run(0.2, k => view.place(lerp(x, chart.x(at), k), lerp(y, chart.y(e.index) + (side ? -24 : 24) * s, k), lean + k * 1.5, lerp(size1, 0.12, k)), ease.in)
  chart.stamp(e.card, side ? 'rival' : 'you', at, e.index)
  stage.sparks.throw(chart.x(at), chart.y(e.index), 6, 170 * s, { size: 4 * s })
}

/** A glove throws the Steal card, grabs the prize and drags it home. `to` is where it ends up. */
export async function steal({ stage, sound, devil, gloves }: Cast, side: Side, view: CardView, prize: CardView, to: Spot, size: number, thrown: () => void) {
  const { l, layer } = stage, s = l.s, dir = side ? -1 : 1, glove = gloves[side]
  const x1 = prize.x.x, y1 = prize.y.x, size1 = prize.size.x, x0 = view.x.x, y0 = view.y.x, size0 = view.size.x
  layer.hands.addChildAt(prize.view, 0)
  layer.hands.addChildAt(view.view, 0)
  glove.pose('grab', 0)
  glove.view.visible = true
  const reach = (x: number, y: number, turn: number, gap: number, holding = false) => {
    const d = dir * ((holding ? prize.h * prize.size.x * 0.5 + 92 * glove.size : 112 * glove.size) + gap)
    glove.view.position.set(x - Math.sin(turn) * d, y + Math.cos(turn) * d)
    glove.view.rotation = turn + (side ? Math.PI : 0)
  }
  sound.whoosh()
  await stage.run(0.2, k => { view.place(lerp(x0, x1, k), lerp(y0, y1, k), k * 5 * dir, size0 * (1 - k * 0.75)); reach(lerp(x0, x1, k), lerp(y0, y1, k), 0, (1 - k) * 60 * s) }, ease.in)
  thrown()
  glove.pose('fist', 0.06)
  stage.freeze(0.05)
  stage.punch(0, -dir * 6)
  sound.slap(false)
  impact(stage, x1, y1, 0.7, C.orange)
  stage.sparks.throw(x1, y1, 14, 420 * s, { size: 5 * s })
  void shout(stage, 'Stolen!', C.orange, clamp(x1 - 130 * s, 110 * s, l.w - 110 * s), y1 + dir * 74 * s, 32, 0.6)
  devil.feel('laugh', 0.8, 0.4)
  await stage.wait(0.1)
  await stage.run(0.34, k => {
    const x = lerp(x1, to[0], k) + Math.sin(k * Math.PI) * 60 * s, y = lerp(y1, to[1], k), turn = Math.sin(k * Math.PI) * 0.25 * dir
    prize.place(x, y, turn, lerp(size1, size, k))
    reach(x, y, turn, 0, true)
  }, ease.both)
  glove.pose('open', 0.08)
  sound.flick()
  void stage.run(0.2, k => reach(to[0], to[1], 0, 380 * s * k, true), ease.in).then(() => { glove.view.visible = false })
}

/** Burns a card until only ash is left. Returns where the ash lies, for a card of yours. */
export async function burnAway({ stage }: Cast, side: Side, view: CardView): Promise<Spot | null> {
  const s = stage.l.s, x = view.x.target, y = view.y.target, start = view.burn, { w, h } = view, big = side ? 0.45 : 1
  let dropped = 0
  await stage.run(0.9, k => {
    view.burn = lerp(start, 1.02, k)
    view.y.target = y + 6 * s * k
    if (k > 0.94) return
    // Flames follow the edge as it eats across the card.
    for (let n = 0; n < (side ? 1 : 4); n++) {
      const a = Math.PI * (0.5 + Math.random() * 0.5), r = (0.15 + view.burn * 1.02) * Math.hypot(w, h) * 0.86, fx = w / 2 + Math.cos(a) * r, fy = -h / 2 + Math.sin(a) * r
      if (Math.abs(fx) < w / 2 && Math.abs(fy) < h / 2) stage.high.puff(view.x.x + fx, view.y.x + fy, 36 * big * s)
    }
    if (k - dropped > 0.07) { dropped = k; stage.sparks.throw(view.x.x + (Math.random() - 0.5) * w * 0.8, view.y.x, 2, 60 * s, { colours: [C.ink, C.ink, '#5c4c50'], fall: 320 * s, life: 0.9, size: 7 * big * s }) }
  })
  return side ? null : [x + (Math.random() - 0.5) * w * 0.5, y + h * (0.24 + Math.random() * 0.16)]
}

/** Your burning handprint lands on the devil's card. */
export async function sign({ stage, sound, devil, gloves }: Cast, view: CardView) {
  const { l, art, layer } = stage, s = l.s, glove = gloves[0], x = view.x.target, y = view.y.target
  layer.hands.addChildAt(view.view, 0)
  glove.pose('stop', 0)
  glove.view.visible = true
  await stage.run(0.15, k => { glove.view.position.set(x + 6 * s, lerp(l.h + 260 * s, y + 88 * s, k)); glove.view.rotation = lerp(0.3, 0.05, k) }, ease.in)
  stage.freeze(0.1)
  stage.punch(0, -10)
  stage.kick(1.6)
  sound.slap(true)
  sound.laugh()
  devil.feel('laugh', 1.8, 0.8)
  const print = stage.sprite(art.print(0.84 * s), 'hands', x + 6 * s, y)
  layer.hands.setChildIndex(print, 1)
  for (let i = 0; i < 46; i++) stage.high.puff(x + (Math.random() - 0.5) * view.w * 0.9, y + (Math.random() - 0.5) * view.h * 0.9, 58 * s)
  stage.sparks.throw(x, y, 40, 560 * s, { size: 6 * s, up: 140 * s })
  void shout(stage, 'Signed!', C.orange, x - view.w * 0.2, y - view.h * 0.66, 44, 0.7)
  void stage.run(0.5, k => stage.high.burn(x + (Math.random() - 0.5) * view.w * 0.6, y - 10 * s, 40 * (1 - k) * s, 1 / 60))
  await stage.run(0.24, k => { glove.view.y = lerp(y + 88 * s, l.h + 280 * s, k) }, ease.in)
  glove.view.visible = false
  await stage.run(0.1, k => { print.alpha = 1 - k })
  print.destroy()
}

/** The devil's claw wags over the table while the first cards fly out. */
export async function clawDeals({ stage, claw }: Cast) {
  const { l } = stage, k = l.devil.scale, x = l.devil.x + 60 * k, y = l.table + 74 * l.s
  stage.layer.hands.addChild(claw.view)
  claw.view.visible = true
  claw.pose('pinch', 0)
  await stage.run(0.12, t => { claw.view.position.set(x, lerp(l.h + 200 * k, y, t)); claw.view.rotation = lerp(-0.5, -0.14, t) }, ease.out)
  await stage.run(0.42, t => { claw.view.rotation = -0.14 + Math.sin(t * Math.PI * 6) * 0.2; claw.view.x = x + Math.sin(t * Math.PI * 6) * 18 * k })
  await stage.run(0.16, t => { claw.view.y = lerp(y, l.h + 200 * k, t) }, ease.in)
  claw.view.visible = false
}

/** The devil snaps his claws, and a spark jumps to each target. `lit` is called when it gets there. */
export async function snap({ stage, sound, devil, claw }: Cast, targets: () => (CardView | undefined)[], lit: (side: Side) => void) {
  const { l } = stage, k = l.devil.scale, x = l.devil.x + 178 * k, y = l.devil.y + 26 * k, tip: Spot = [x - 44 * k, y - 112 * k]
  stage.layer.arm.addChild(claw.view)
  claw.view.visible = true
  claw.pose('snap', 0)
  claw.view.rotation = 0.12
  await stage.run(0.13, t => claw.view.position.set(x, lerp(y + 190 * k, y, t)), ease.back)
  claw.pose('snapped', 0.05)
  sound.snap()
  devil.jolt(0.4)
  stage.sparks.throw(...tip, 10, 240 * l.s, { size: 5 * l.s })
  targets().forEach((view, side) => {
    if (view) void spark(stage, tip, view.corner(), 0.24, side ? 16 : 24, side ? 20 : 70).then(() => lit(side as Side))
  })
  await stage.wait(0.2)
  await stage.run(0.16, t => { claw.view.y = lerp(y, y + 220 * k, t) }, ease.in)
  claw.view.visible = false
}

/** The devil holds his own card up in his claw for as long as it is on offer. */
export async function holdOut({ stage, claw }: Cast, card: () => CardView | undefined) {
  const { l } = stage, k = 0.8 * l.s, low = l.h + 160 * k
  let y = low
  stage.layer.arm.addChild(claw.view)
  claw.view.visible = true
  claw.view.rotation = 0.06
  claw.pose('fist', 0)
  await stage.wait(0.16)
  const hold = (t: number) => { const v = card(); if (v) claw.view.position.set(v.x.x - 4 * l.s, y = lerp(low, v.y.x + v.h * 0.5 + 98 * k, t)) }
  await stage.run(0.2, hold, ease.out)
  while (card()) await stage.run(0.1, () => hold(1))
  await stage.run(0.22, t => { claw.view.y = lerp(y, low, t) }, ease.in)
  claw.view.visible = false
}
