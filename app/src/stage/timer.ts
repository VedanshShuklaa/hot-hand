import { Container, Graphics } from 'pixi.js'
import { C, noise } from '../art/ink'
import type { Art } from './art'
import type { Fire } from './fire'
import { HandView } from './hand-view'
import type { Layout } from './layout'
import { Spring } from './spring'

/** The clock: a long match burning down towards the glove that holds it. */
export class MatchTimer {
  readonly view = new Container()
  private g = new Graphics()
  readonly glove: HandView
  private shown = new Spring(0, 120, 18)
  private shake = 0
  /** Seconds since this match was lit. */
  private lit = 9

  constructor(art: Art, private l: Layout, private fire: Fire) {
    const s = l.s
    this.glove = new HandView(art, 'you', 0.36 * s, 'fist')
    this.glove.view.visible = true
    this.glove.view.rotation = Math.PI / 2
    this.view.addChild(this.g, this.glove.view)
    this.view.eventMode = 'none'
    this.view.visible = false
  }

  set on(on: boolean) { this.shown.target = on ? 1 : 0 }
  /** Strikes a fresh match. */
  light() { this.lit = 0 }

  /** left: share of the time that remains. */
  tick(dt: number, left: number, hurry: boolean) {
    const { g, l, fire } = this, { x0, x1, y } = l.timer, s = l.s, show = this.shown.step(dt)
    this.lit += dt
    this.view.visible = show > 0.02
    if (!this.view.visible) return
    this.shake = hurry ? Math.sin(this.lit * 60) * 1.6 * s : 0
    const slide = (1 - show) * -(x1 + 60 * s), at = x0 + (x1 - x0) * left
    this.view.position.set(slide, this.shake)
    g.clear()
    // Burnt end: thin, black, and curling up as it cools.
    const ash = Math.min(x1 - at, 120 * s), knots = 12
    if (ash > 4) {
      for (let i = 0; i <= knots; i++) {
        const k = i / knots, x = at + ash * k, wob = (noise(i * 3.3) - 0.5) * 5 * s * k, rise = -k * k * 20 * s
        if (i) g.lineTo(x, y + rise + wob)
        else g.moveTo(x, y)
      }
      g.stroke({ width: 4.5 * s, color: C.ink, cap: 'round', join: 'round' })
      g.moveTo(at, y).lineTo(at + Math.min(ash, 16 * s), y - 1 * s).stroke({ width: 5 * s, color: C.red, cap: 'round' })
    }
    if (left > 0.002) {
      g.moveTo(x0 - 8 * s, y).lineTo(at, y).stroke({ width: 13 * s, color: C.ink, cap: 'round' })
      g.moveTo(x0 - 8 * s, y).lineTo(at, y).stroke({ width: 7.5 * s, color: C.cream, cap: 'round' })
      g.moveTo(x0 - 8 * s, y + 2.2 * s).lineTo(at, y + 2.2 * s).stroke({ width: 2.6 * s, color: C.creamDeep, cap: 'round' })
      if (left > 0.975) g.ellipse(x1 + 3 * s, y, 11 * s, 8.5 * s).fill(C.red).stroke({ width: 3 * s, color: C.ink })
    }
    this.glove.view.position.set(x0 - 46 * s, y + 1 * s)
    this.glove.tick(dt)
    if (left > 0.002 && show > 0.9) {
      const flare = this.lit < 0.35 ? 1.9 - this.lit * 2.6 : 1
      fire.burn(at + slide, y - 2 * s + this.shake, (hurry ? 40 : 31) * flare * s, dt)
    }
  }
}
