/** Cartoon fire and loose sparks. */
import { Container, Particle, ParticleContainer, Rectangle, type Texture } from 'pixi.js'
import { C } from '../art/ink'
import { createFireFilter } from './shaders'

interface Blob { p: Particle; vx: number; vy: number; age: number; life: number; size: number; heat: number; sway: number }

const MAX = 900

export class Fire {
  readonly view = new Container()
  private blobs: Blob[] = []
  private spare: Blob[] = []
  private crowd: ParticleContainer
  private filter = createFireFilter()
  private time = 0

  constructor(private texture: Texture) {
    this.crowd = new ParticleContainer({ texture, dynamicProperties: { position: true, vertex: true, color: true, rotation: false }, boundsArea: new Rectangle(0, 0, 1, 1) })
    this.view.addChild(this.crowd)
    this.view.filters = [this.filter.filter]
    this.view.filterArea = new Rectangle(0, 0, 1, 1)
    this.view.eventMode = 'none'
  }

  /** One puff of flame. `size` is roughly how tall the flame looks. */
  puff(x: number, y: number, size: number, vx = 0, vy = 0, heat = 1) {
    if (this.blobs.length >= MAX) return
    const b = this.spare.pop() ?? { p: new Particle({ texture: this.texture, anchorX: 0.5, anchorY: 0.5 }), vx: 0, vy: 0, age: 0, life: 1, size: 1, heat: 1, sway: 0 }
    // Wide at the foot, drawn in towards the tip.
    const off = (Math.random() + Math.random() - 1) * size * 0.26
    b.p.x = x + off
    b.p.y = y + (Math.random() - 0.5) * size * 0.1
    b.vx = vx - off * 2.6
    b.vy = vy - size * (1.2 + Math.random() * 1.5)
    b.sway = Math.random() * 6.3
    b.age = 0
    b.life = 0.3 + Math.random() * 0.3
    b.size = size * (0.8 + Math.random() * 0.34)
    b.heat = heat
    this.blobs.push(b)
    this.crowd.addParticle(b.p)
  }

  /** Keeps a flame burning at a point. Call every frame. */
  burn(x: number, y: number, size: number, dt: number, vx = 0, vy = 0, heat = 1) {
    let n = dt * 62
    while (n > 0) { if (Math.random() < n) this.puff(x, y, size, vx, vy, heat); n-- }
  }

  /** Keeps a whole edge burning. */
  burnLine(points: readonly (readonly [number, number])[], size: number, dt: number, heat = 1) {
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i], length = Math.hypot(bx - ax, by - ay)
      let n = dt * 34 * (length / (size * 0.5))
      while (n > 0) { if (Math.random() < n) { const k = Math.random(); this.puff(ax + (bx - ax) * k, ay + (by - ay) * k, size, 0, 0, heat) } n-- }
    }
  }

  tick(dt: number) {
    this.time += dt
    this.filter.u.uTime = this.time
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = this.blobs.length - 1; i >= 0; i--) {
      const b = this.blobs[i], k = (b.age += dt) / b.life
      if (k >= 1) {
        this.crowd.removeParticle(b.p)
        this.blobs.splice(i, 1)
        this.spare.push(b)
        continue
      }
      b.p.x += (b.vx + Math.cos(b.sway + b.age * 17) * b.size * 1.1 * k) * dt
      b.p.y += b.vy * dt
      b.vx *= 1 - 2.4 * dt
      const size = b.size * (k < 0.12 ? 0.7 + k * 2.5 : 1 - (k - 0.12) * 0.84)
      b.p.scaleX = b.p.scaleY = size / 64
      b.p.alpha = 0.36 * b.heat * (k < 0.1 ? k * 10 : 1 - (k - 0.1) * 0.35)
      const r = size / 2
      if (b.p.x - r < x0) x0 = b.p.x - r
      if (b.p.x + r > x1) x1 = b.p.x + r
      if (b.p.y - r < y0) y0 = b.p.y - r
      if (b.p.y + r > y1) y1 = b.p.y + r
    }
    this.view.visible = this.blobs.length > 0
    if (!this.view.visible) return
    const area = this.view.filterArea!
    area.x = Math.floor(x0)
    area.y = Math.floor(y0)
    area.width = Math.ceil(x1 - x0)
    area.height = Math.ceil(y1 - y0)
    this.crowd.boundsArea = area
  }

  clear() {
    for (const b of this.blobs) this.crowd.removeParticle(b.p)
    this.spare.push(...this.blobs)
    this.blobs = []
  }
}

interface Spark { p: Particle; vx: number; vy: number; age: number; life: number; size: number; fall: number }
const SPARKS = [C.mustard, C.orange, C.creamLight, C.red]

export class Sparks {
  readonly view: ParticleContainer
  private all: Spark[] = []
  constructor(private texture: Texture, w: number, h: number) {
    this.view = new ParticleContainer({ texture, dynamicProperties: { position: true, vertex: true, color: true, rotation: true }, boundsArea: new Rectangle(0, 0, w, h) })
    this.view.eventMode = 'none'
  }
  /** Throws sparks (or ash) out from a point. */
  throw(x: number, y: number, count: number, speed: number, { size = 5, up = 0, fall = 900, life = 0.6, colours = SPARKS as readonly string[], angle = 0, spread = Math.PI * 2 } = {}) {
    for (let i = 0; i < count && this.all.length < 500; i++) {
      const a = angle + (Math.random() - 0.5) * spread, v = speed * (0.35 + Math.random() * 0.65)
      const p = new Particle({ texture: this.texture, anchorX: 0.5, anchorY: 0.5, x, y, tint: colours[Math.floor(Math.random() * colours.length)], rotation: Math.random() * 3 })
      this.all.push({ p, vx: Math.cos(a) * v, vy: Math.sin(a) * v - up, age: 0, life: life * (0.6 + Math.random() * 0.8), size: size * (0.5 + Math.random()), fall })
      this.view.addParticle(p)
    }
  }
  tick(dt: number) {
    for (let i = this.all.length - 1; i >= 0; i--) {
      const s = this.all[i], k = (s.age += dt) / s.life
      if (k >= 1) { this.view.removeParticle(s.p); this.all.splice(i, 1); continue }
      s.vy += s.fall * dt
      s.p.x += s.vx * dt
      s.p.y += s.vy * dt
      s.p.rotation += dt * 6
      s.p.scaleX = s.p.scaleY = (s.size * (1 - k * k)) / 8
    }
  }
}
