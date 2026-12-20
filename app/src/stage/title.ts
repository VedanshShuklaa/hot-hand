/** The first thing you see: the name on fire, the devil in the light, and three cards in his claw. */
import { Container, type Sprite } from 'pixi.js'
import { C, lerp } from '../art/ink'
import { Card } from '../rules'
import { CardView } from './card-view'
import type { DevilView } from './devil-view'
import { HandView } from './hand-view'
import { Spring } from './spring'
import { ease, type Stage } from './stage'

export class TitleScreen {
  private cards: CardView[]
  private claw: HandView
  private words: { sprite: Sprite; pop: Spring; x: number; y: number; w: number; h: number; lean: number }[]
  private hand = new Container()
  private age = 0
  private home: readonly [number, number]
  private leaving = false
  /** 1 while a betting slip needs the room the name takes up. */
  private tucked = new Spring(0, 160, 22)

  constructor(private stage: Stage, private devil: DevilView) {
    const { l, art, layer } = stage, s = l.s, wide = l.wide
    devil.lightTarget = 1
    devil.leanIn(true)
    devil.view.x = wide ? l.w * 0.715 : l.w / 2
    devil.view.y = wide ? l.devil.y + 34 * s : l.h * 0.655

    const size = wide ? 188 * s : Math.min(84 * s, l.w * 0.188), x = wide ? l.w * 0.27 : l.w / 2
    this.words = (wide ? [['Hot', x - 66 * s, l.h * 0.225, -0.06], ['Hand', x + 10 * s, l.h * 0.485, -0.06]] as const : [['Hot Hand', x, Math.max(74 * s, size * 1.14), -0.04]] as const).map(([text, x, y, lean], i) => {
      const texture = art.title(text, size, C.mustard), sprite = stage.sprite(texture, 'cards', x, y), pop = new Spring(0, 240, 14)
      sprite.rotation = lean
      sprite.scale.set(0)
      void stage.wait(0.12 + i * 0.16).then(() => { pop.target = 1; pop.v = 6; stage.punch(0, 5) })
      return { sprite, pop, x, y, w: texture.width - size * 0.7, h: size, lean }
    })

    const k = wide ? s : 0.56 * s, w = 150 * k, h = w * 1.38
    this.home = wide ? [l.w * 0.845, l.h - 34 * s] : [l.w * 0.79, l.h - 176 * s]
    this.cards = [Card.Buy, Card.Sell, Card.Short].map((card, i) => {
      const view = new CardView(art, card, w, h)
      view.place((i - 1) * 46 * k, -172 * k + Math.abs(i - 1) * 12 * k, (i - 1) * 0.1)
      view.lift.set(0.4)
      view.turn.target = (i - 1) * 0.28
      view.x.target = (i - 1) * 84 * k
      this.hand.addChild(view.view)
      return view
    })
    this.claw = new HandView(art, 'devil', 0.86 * k, 'fist')
    this.claw.view.visible = true
    this.claw.view.position.set(0, 10 * k)
    this.hand.addChild(this.claw.view)
    this.hand.position.set(this.home[0], l.h + 500 * k)
    layer.hands.addChild(this.hand)
    void stage.run(0.5, t => { if (!this.leaving) this.hand.y = lerp(l.h + 500 * k, this.home[1], t) }, ease.back)
  }

  /** Makes the name small and moves it up out of the way, or back. Only wide screens need the room. */
  tuck(on: boolean) { this.tucked.target = on && this.stage.l.wide ? 1 : 0 }

  tick(dt: number) {
    const { stage } = this, { l } = stage, s = l.s, tuck = this.tucked.step(dt)
    this.age += dt
    for (const word of this.words) {
      const size = word.pop.step(dt) * lerp(1, 0.46, tuck)
      if (!this.leaving) word.sprite.position.set(lerp(word.x, word.x * 0.62, tuck), lerp(word.y, word.y * 0.5, tuck))
      word.sprite.scale.set(Math.max(0, size))
      if (word.pop.x < 0.6) continue
      // Flames along the top of the letters.
      const k = size, tilt = Math.sin(word.lean), half = word.w * 0.46 * k, x = word.sprite.x, y = word.sprite.y - word.h * 0.3 * k
      if (x + half <= 0) continue
      // Embers drift up off the name.
      if (Math.random() < dt * 7) stage.sparks.throw(x + (Math.random() - 0.5) * word.w * k, y - word.h * 0.2 * k, 1, 70 * s, { up: 150 * s, fall: -60 * s, life: 1.5, size: 5 * s })
      stage.low.burnLine([[x - half, y - half * tilt], [x + half, y + half * tilt]], word.h * 0.62 * k, dt * 0.62)
    }
    this.hand.rotation = Math.sin(this.age * 1.3) * 0.03
    for (const [i, view] of this.cards.entries()) {
      view.tiltY.target = Math.sin(this.age * 1.6 + i) * 0.14
      if (i === 2) view.burn = 0.12 + Math.sin(this.age * 2) * 0.015
      view.tick(dt)
    }
    this.claw.tick(dt)
    const top = this.cards[2], [cx, cy] = top.corner(), a = this.hand.rotation
    stage.high.burn(this.hand.x + cx * Math.cos(a) - cy * Math.sin(a), this.hand.y + cx * Math.sin(a) + cy * Math.cos(a), (l.wide ? 42 : 26) * s, dt)
    this.devil.watch(l.w * (0.4 + Math.sin(this.age * 0.6) * 0.3), l.h * 0.72, l.w, l.h)
  }

  /** Clears the table for the first deal. The devil walks back to the middle while the matchbox covers him. */
  async leave() {
    if (this.leaving) return
    this.leaving = true
    const { stage, devil } = this, { l } = stage, y = this.hand.y, from = [devil.view.x, devil.view.y] as const
    const starts = this.words.map(w => w.sprite.x)
    const out = stage.run(0.26, k => {
      this.hand.y = y + (l.h * 0.9) * k
      this.words.forEach((w, i) => { w.sprite.x = starts[i] - l.w * 0.9 * k; w.sprite.rotation = w.lean - k * 0.3 })
    }, ease.in)
    const walk = stage.run(0.5, k => devil.view.position.set(lerp(from[0], l.devil.x, k), lerp(from[1], l.devil.y, k)), ease.both)
    await Promise.all([out, walk])
    for (const w of this.words) w.sprite.destroy()
    this.hand.destroy({ children: true })
    this.words = []
  }
}
