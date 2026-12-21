import { Container, Sprite } from 'pixi.js'
import { JAW_DROP, LIT, PIECES, SHADOW, type Mouth, type PieceName, type Skin } from '../art/devil'
import { clamp, lerp } from '../art/ink'
import type { Art } from './art'
import { createBurnFilter } from './shaders'
import { Spring } from './spring'

interface Look { x: number; y: number; nod: number; tilt: number; brow: number; mouth: Mouth; squash: number; breath: number; blink: boolean }

/** One complete devil made of pictures. There are two: one in shadow and one in the light. */
class Rig {
  readonly view = new Container()
  private head = new Container()
  private body: Sprite
  private pupils: Sprite[]
  private lids: Container[]
  private brows: Container[]
  private mouths: Record<Mouth, Sprite>
  private beard: Sprite
  private chew: Sprite

  constructor(art: Art, skin: Skin, name: string, private k: number) {
    const make = (piece: PieceName) => {
      const p = PIECES[piece], s = new Sprite(art.piece(piece, skin, name, k))
      s.position.set(p.x * k, p.y * k)
      return s
    }
    const both = (piece: PieceName) => [1, -1].map(side => { const c = new Container(); c.addChild(make(piece)); c.scale.x = side; return c })
    this.body = make('body')
    this.pupils = [0, 1].map(() => make('pupil'))
    this.lids = both('lid')
    this.brows = both('brow')
    this.mouths = { grin: make('grin'), smirk: make('smirk'), laugh: make('laugh'), grit: make('grit') }
    this.beard = make('beard')
    this.chew = make('chew')
    this.head.addChild(make('horns'), make('head'), make('eyes'), ...this.pupils, ...this.lids, make('nose'), ...this.brows, ...Object.values(this.mouths), make('moustache'), this.chew, this.beard)
    this.head.pivot.set(0, -20 * k)
    this.view.addChild(this.body, this.head)
  }

  pose(l: Look) {
    const { k } = this
    this.body.scale.y = 1 + l.breath * 0.006
    this.head.position.set(l.x * 5 * k, (-20 + l.nod + l.breath * 2.2) * k)
    this.head.rotation = l.tilt
    this.pupils.forEach((p, i) => p.position.set(((i ? 52 : -52) + PIECES.pupil.x + l.x * 13) * k, (-168 + PIECES.pupil.y + l.y * 7) * k))
    this.lids.forEach(c => (c.visible = l.blink))
    this.brows.forEach((c, i) => { c.y = (-l.brow * 13 + (i ? l.brow * 5 : 0)) * k; c.rotation = (i ? -1 : 1) * l.brow * 0.07 })
    for (const [name, s] of Object.entries(this.mouths)) s.visible = name === l.mouth
    const m = this.mouths[l.mouth]
    m.scale.y = l.squash
    m.y = (PIECES[l.mouth].y + (1 - l.squash) * 30) * k
    this.beard.y = (PIECES.beard.y + (l.mouth === 'laugh' ? JAW_DROP * l.squash : 0)) * k
    this.chew.rotation = l.mouth === 'laugh' ? -0.05 : 0
  }
}

export class DevilView {
  readonly view = new Container()
  private dark: Rig
  private lit: Rig
  private fx = createBurnFilter(11)
  private lookX = new Spring(0, 90, 15)
  private lookY = new Spring(0, 90, 15)
  private brow = new Spring(0, 220, 15)
  private lean = new Spring(0, 70, 13)
  private nod = new Spring(0, 240, 13)
  private mouth: Mouth = 'grin'
  private squash = new Spring(1, 420, 17)
  private moodLeft = 0
  /** The face he goes back to once a passing one wears off. */
  private resting: [Mouth, number] = ['grin', 0]
  private time = 0
  private nextBlink = 2
  private light = 0
  /** 1 brings him out of the dark. */
  lightTarget = 0

  constructor(art: Art, readonly k: number) {
    this.dark = new Rig(art, SHADOW, 'dark', k)
    this.lit = new Rig(art, LIT, 'lit', k)
    this.view.addChild(this.lit.view, this.dark.view)
    this.fx.u.uFrom = new Float32Array([0.66, 0.5])
  }

  /** Looks at a point on screen. */
  watch(x: number, y: number, w: number, h: number) {
    this.lookX.target = clamp((x - this.view.x) / (w * 0.4), -1, 1)
    this.lookY.target = clamp((y - (this.view.y - 170 * this.k)) / (h * 0.35), -1, 1)
  }
  /** Pulls a face for a while. */
  feel(mouth: Mouth, seconds: number, brow = 0) {
    if (mouth !== this.mouth) this.squash.x = 0.55
    this.mouth = mouth
    this.moodLeft = seconds
    this.brow.target = brow
  }
  /** The face he keeps between passing ones, such as glee while your money sinks. Takes over now unless he is pulling another face. */
  settle(mouth: Mouth, brow = 0) {
    if (this.resting[0] === mouth && this.resting[1] === brow) return
    this.resting = [mouth, brow]
    if (this.moodLeft <= 0) this.feel(mouth, 0, brow)
  }
  /** A quick nod, for a snap, a laugh or a jolt. */
  jolt(amount: number) { this.nod.v += amount * 420 }
  leanIn(on: boolean) { this.lean.target = on ? 1 : 0 }

  /** Where the match in his teeth burns, on screen, and how lit he is. */
  match(): [number, number, number] {
    const s = this.view.scale.x * this.k
    return [this.view.x + 156 * s, this.view.y + (-96 + this.nod.x) * s, this.light]
  }

  tick(dt: number) {
    this.time += dt
    for (const s of [this.lookX, this.lookY, this.brow, this.lean, this.nod, this.squash]) s.step(dt)
    if (this.moodLeft > 0 && (this.moodLeft -= dt) <= 0) this.feel(this.resting[0], 0, this.resting[1])
    if (this.time > this.nextBlink + 0.12) this.nextBlink = this.time + 1.8 + Math.random() * 3.5
    const step = dt / (this.lightTarget > this.light ? 0.75 : 0.6)
    this.light = clamp(this.light + clamp(this.lightTarget - this.light, -step, step))
    const laugh = this.mouth === 'laugh' ? Math.sin(this.time * 26) * 4.5 : 0
    const look: Look = {
      x: this.lookX.x, y: this.lookY.x, nod: this.nod.x + laugh, tilt: this.lookX.x * 0.035 + Math.sin(this.time * 0.7) * 0.008,
      brow: this.brow.x, mouth: this.mouth, squash: this.squash.x, breath: Math.sin(this.time * 1.7), blink: this.time > this.nextBlink,
    }
    this.lit.view.visible = this.light > 0.002
    this.dark.view.visible = this.light < 0.998
    if (this.lit.view.visible) this.lit.pose(look)
    if (this.dark.view.visible) this.dark.pose(look)
    this.fx.u.uBurn = this.light
    this.fx.u.uTime = this.time
    this.dark.view.filters = this.light > 0.002 && this.light < 0.998 ? [this.fx.filter] : []
    this.view.scale.set(lerp(1, 1.07, this.lean.x))
  }
}
