import { Sprite } from 'pixi.js'
import type { PoseName } from '../art/hand'
import { STEPS, wrist, type Art, type Who } from './art'

/** A glove or a claw. Its position is the wrist, and fingers point up until you turn it. */
export class HandView {
  readonly view: Sprite
  private from: PoseName
  private k = 1
  private seconds = 0.1

  constructor(private art: Art, private who: Who, readonly size: number, private to: PoseName) {
    this.from = to
    this.view = new Sprite({ texture: art.hand(who, to, to, STEPS, size), anchor: wrist(who), visible: false })
  }

  pose(to: PoseName, seconds = 0.1) {
    if (to === this.to) return
    Object.assign(this, { from: this.to, to, k: 0, seconds })
  }

  tick(dt: number) {
    if (this.k >= 1) return
    this.k = Math.min(1, this.k + dt / this.seconds)
    this.view.texture = this.art.hand(this.who, this.from, this.to, Math.round(this.k * STEPS), this.size)
  }
}
