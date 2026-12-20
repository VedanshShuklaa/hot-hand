/** One-off effects. Each one cleans up after itself. */
import { Graphics } from 'pixi.js'
import { C, lerp } from '../art/ink'
import type { Layout, Spot } from './layout'
import { Spring } from './spring'
import { ease, type Stage } from './stage'

/** A shout in a comic burst. */
export async function shout(stage: Stage, text: string, colour: string, x: number, y: number, size = 34, hold = 0.5) {
  const s = stage.l.s, t = stage.art.shout(text, colour, size * s), v = stage.sprite(t, 'shouts')
  const halfW = t.width / 2, halfH = t.height / 2
  v.position.set(Math.min(Math.max(x, halfW), stage.l.w - halfW), Math.max(y, halfH))
  const pop = new Spring(0.2, 520, 19), lean = (Math.random() - 0.5) * 0.16
  pop.target = 1
  let last = 0
  await stage.run(hold, k => { pop.step((k - last) * hold); last = k; v.scale.set(stage.calm ? 1 : pop.x); v.rotation = lean * (2 - pop.x) })
  await stage.run(0.13, k => { v.scale.set(1 + k * 0.12); v.alpha = 1 - k })
  v.destroy()
}

/** Ink lines that jump out from a hit. */
export function impact(stage: Stage, x: number, y: number, size = 1, colour: string = C.creamLight) {
  if (stage.calm) return
  const g = new Graphics(), s = stage.l.s * size, start = Math.random() * 6
  stage.layer.shouts.addChildAt(g, 0)
  void stage.run(0.26, k => {
    g.clear()
    for (let i = 0; i < 12; i++) {
      const a = start + (i / 12) * Math.PI * 2, r0 = (70 + k * 78 + (i % 3) * 12) * s, r1 = r0 + (1 - k) * (46 + (i % 2) * 26) * s
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0).lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1)
    }
    g.stroke({ width: 7 * s * (1 - k) + 1, color: colour, cap: 'round' })
  }, ease.out).then(() => g.destroy())
}

/** Coins that hop from one place to another. */
export function coins(stage: Stage, from: () => Spot, to: () => Spot, count: number, landed: () => void) {
  const { art, l } = stage, r = 13 * l.s
  for (let i = 0; i < count; i++) {
    const v = stage.sprite(art.coin(0, r), 'shouts'), rise = (60 + Math.random() * 90) * l.s, side = (Math.random() - 0.5) * 70 * l.s, spin = 2 + Math.random() * 3
    v.visible = false
    void stage.wait(i * 0.045).then(() => {
      v.visible = true
      return stage.run(0.4 + Math.random() * 0.12, k => {
        const [ax, ay] = from(), [bx, by] = to(), arc = Math.sin(k * Math.PI)
        v.position.set(lerp(ax, bx, k) + side * arc, lerp(ay, by, k) - rise * arc)
        v.scale.x = Math.cos(k * Math.PI * spin)
      }, ease.both)
    }).then(() => { v.destroy(); landed() })
  }
}

/** Coins pouring down for the winner. */
export function rain(stage: Stage, seconds: number) {
  const { art, l } = stage, r = 14 * l.s, count = stage.calm ? 0 : Math.round(26 * seconds)
  for (let i = 0; i < count; i++) {
    const v = stage.sprite(art.coin(0, r), 'table', Math.random() * l.w, -30), spin = 3 + Math.random() * 5, fall = 0.9 + Math.random() * 0.7
    v.visible = false
    void stage.wait(Math.random() * seconds).then(() => { v.visible = true; return stage.run(fall, k => { v.y = -30 + (l.h + 60) * k; v.scale.x = Math.cos(k * spin * 3) }, k => k * k * 0.6 + k * 0.4) }).then(() => v.destroy())
  }
}

/** A number that floats up, such as money won or lost. */
export async function popup(stage: Stage, text: string, colour: string, x: number, y: number, size = 40) {
  const s = stage.l.s, v = stage.sprite(stage.art.title(text, size * s, colour), 'shouts', x, y)
  await stage.run(0.22, k => { v.scale.set(lerp(0.4, 1, k)); v.y = y - 14 * s * k }, ease.back)
  await stage.wait(0.5)
  await stage.run(0.3, k => { v.alpha = 1 - k; v.y = y - (14 + 26 * k) * s })
  v.destroy()
}

/** A spark that hops to a spot and lights it. */
export async function spark(stage: Stage, from: Spot, to: Spot, seconds: number, size = 26, high = 90) {
  const s = stage.l.s
  let last = 0
  await stage.run(seconds, k => {
    const x = lerp(from[0], to[0], k), y = lerp(from[1], to[1], k) - Math.sin(k * Math.PI) * high * s
    for (let i = 0; i < 3; i++) stage.high.puff(x, y, size * s)
    if (k - last > 0.08) { last = k; stage.sparks.throw(x, y, 1, 90 * s, { size: 4 * s }) }
  }, ease.both)
  stage.sparks.throw(to[0], to[1], 9, 260 * s, { size: 5 * s, up: 120 * s })
}

export const matchboxWidth = (l: Layout) => Math.min(l.w * 0.94, 720 * l.s)
export const matchboxWords = (round: number, boost: number, coin: string) => [`Round ${round + 1}`, `${coin} moves ${boost} times faster`] as const

/** The matchbox that slides over the table between rounds. */
export async function matchbox(stage: Stage, title: string, line: string, struck: () => void) {
  const { l, art } = stage, w = matchboxWidth(l), box = stage.sprite(art.matchbox(title, line, w), 'cover', l.w / 2, l.h * 0.46), home = l.w / 2
  stage.dark.target = 0.75
  if (stage.calm) {
    await stage.run(0.15, k => (box.alpha = k))
    struck()
    await stage.wait(0.6)
    await stage.run(0.15, k => (box.alpha = 1 - k))
  } else {
    await stage.run(0.2, k => { box.x = lerp(-w, home, k); box.rotation = lerp(-0.14, -0.025, k); box.skew.x = (1 - k) * 0.3 }, ease.out)
    stage.punch(5, 0)
    struck()
    // A match is dragged along the side and catches.
    await stage.run(0.3, k => {
      const x = box.x + w * lerp(-0.42, 0.42, k), y = box.y + w * 0.185
      stage.high.puff(x, y, (14 + 46 * k) * l.s)
      stage.sparks.throw(x, y, 2, 420 * l.s, { angle: Math.PI * 1.15, spread: 1, size: 6 * l.s, up: 60 * l.s })
    })
    await stage.wait(0.16)
    await stage.run(0.2, k => { box.x = lerp(home, l.w + w * 0.7, k); box.rotation = lerp(-0.025, 0.12, k); box.skew.x = -k * 0.3 }, ease.in)
  }
  stage.dark.target = 0
  box.destroy()
}
