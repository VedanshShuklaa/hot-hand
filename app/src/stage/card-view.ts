import { Container, PerspectiveMesh, Sprite, type Texture } from 'pixi.js'
import { Card } from '../rules'
import type { FaceOptions } from '../art/cards'
import type { Art } from './art'
import { createBurnFilter } from './shaders'
import { Spring } from './spring'

/** How far away the eye is. Smaller means stronger tilt. */
const EYE = 700

/** One card on the table. Set the targets of its springs and it gets there by itself. Card.None has a back on both sides. */
export class CardView {
  readonly view = new Container()
  readonly x = new Spring(0, 230, 25)
  readonly y = new Spring(0, 230, 25)
  readonly turn = new Spring(0, 200, 20)
  readonly size = new Spring(1, 320, 24)
  /** Leans towards the pointer, in radians. */
  readonly tiltX = new Spring(0, 180, 16)
  readonly tiltY = new Spring(0, 180, 16)
  /** 0 is face up, 1 is face down. */
  readonly flip = new Spring(0, 130, 19)
  /** How far off the table it is, which moves the shadow. */
  readonly lift = new Spring(0, 260, 24)
  /** How charred the burning corner is, 0 to 1. At 1 the card is gone. */
  burn = 0
  /** Which place in the hand it lies at, from the left. */
  spot = 0
  private mesh: PerspectiveMesh
  private shade: Sprite
  private fx?: ReturnType<typeof createBurnFilter>
  private face: Texture
  private back: Texture
  private time = 0

  constructor(art: Art, readonly card: Card, readonly w: number, readonly h: number, options: FaceOptions = {}) {
    this.back = art.back(w, h)
    this.face = card === Card.None ? this.back : art.card(card, w, h, options)
    this.shade = new Sprite({ texture: art.shadow(w, h), anchor: 0.5, alpha: 0.3 })
    this.mesh = new PerspectiveMesh({ texture: this.face, verticesX: 8, verticesY: 8 })
    this.view.addChild(this.shade, this.mesh)
  }

  place(x: number, y: number, turn = 0, size = 1) {
    this.x.set(x)
    this.y.set(y)
    this.turn.set(turn)
    this.size.set(size)
    return this
  }
  moveTo(x: number, y: number, turn = 0, size = 1) {
    this.x.target = x
    this.y.target = y
    this.turn.target = turn
    this.size.target = size
  }

  /** Unplayable cards sit back in the shade. */
  set dim(on: boolean) { this.mesh.tint = on ? 0x8fa3a3 : 0xffffff }

  /** The corner the fire starts from, in screen space. */
  corner(): [number, number] {
    const s = this.size.x, a = this.turn.x, x = this.w * 0.42 * s, y = -this.h * 0.44 * s
    return [this.view.x + x * Math.cos(a) - y * Math.sin(a), this.view.y + x * Math.sin(a) + y * Math.cos(a)]
  }

  tick(dt: number) {
    this.time += dt
    for (const s of [this.x, this.y, this.turn, this.size, this.tiltX, this.tiltY, this.flip, this.lift]) s.step(dt)
    this.view.position.set(this.x.x, this.y.x)
    this.view.rotation = this.turn.x
    this.view.scale.set(Math.max(0.001, this.size.x))
    const lift = this.lift.x
    this.shade.position.set(this.w * (0.02 + lift * 0.06), this.h * (0.025 + lift * 0.11))
    this.shade.scale.set(1 + lift * 0.02)
    this.shade.alpha = this.burn > 0.3 ? Math.max(0, 0.3 * (1 - this.burn * 1.4)) : 0.3 - lift * 0.1

    const yaw = this.flip.x * Math.PI + this.tiltY.x, facing = Math.cos(yaw) >= 0, texture = facing ? this.face : this.back
    if (this.mesh.texture !== texture) this.mesh.texture = texture
    const sy = Math.sin(yaw), cy = Math.cos(yaw) * (facing ? 1 : -1), sx = Math.sin(this.tiltX.x), cx = Math.cos(this.tiltX.x), corner = (u: number, v: number) => {
      const x = (u * this.w) / 2, y = (v * this.h) / 2, z = x * sy + y * sx, k = EYE / (EYE + z)
      return [x * cy * k, y * cx * k] as const
    }
    const [a, b, c, d] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    this.mesh.setCorners(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])

    if (this.burn > 0) {
      if (!this.fx) { this.fx = createBurnFilter(); this.mesh.filters = [this.fx.filter] }
      this.fx.u.uBurn = this.burn
      this.fx.u.uTime = this.time
    } else if (this.fx) { this.mesh.filters = []; this.fx = undefined }
  }

  destroy() { this.view.destroy({ children: true }) }
}
