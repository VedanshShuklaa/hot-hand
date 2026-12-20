/** The screen: layers, camera, time, and the helpers every animation uses. */
import { Application, ColorMatrixFilter, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js'
import { clamp } from '../art/ink'
import { Art } from './art'
import { Fire, Sparks } from './fire'
import { layout, type Layout } from './layout'
import { createBackdrop } from './shaders'
import { Spring } from './spring'

interface Run { age: number; seconds: number; draw: (k: number) => void; done: () => void }

export const ease = {
  in: (k: number) => k * k * k,
  out: (k: number) => 1 - (1 - k) ** 3,
  both: (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
  back: (k: number) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2,
  line: (k: number) => k,
}

const LAYERS = ['devil', 'chart', 'low', 'arm', 'table', 'cards', 'hands', 'high', 'shouts', 'cover'] as const
type Layer = (typeof LAYERS)[number]

export class Stage {
  readonly app = new Application()
  readonly root = new Container()
  readonly layer = Object.fromEntries(LAYERS.map(name => [name, new Container()])) as Record<Layer, Container>
  readonly backdrop = createBackdrop()
  l: Layout = layout(1280, 720)
  art = new Art(1, 1)
  /** Fire behind the cards, and fire in front of everything. */
  low!: Fire
  high!: Fire
  sparks!: Sparks
  /** Seconds of game time, which stops while the picture is frozen. */
  time = 0
  /** True for people who asked their device for less motion. */
  calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  heat = 0
  heatTarget = 0
  readonly dark = new Spring(0, 60, 15)
  private grain = new TilingSprite({ texture: Texture.WHITE, alpha: 0.5 })
  private runs = new Set<Run>()
  private frozen = 0
  private shakeX = new Spring(0, 900, 26)
  private shakeY = new Spring(0, 900, 26)
  private turn = 0
  private spin = new Spring(0, 30, 7)
  private pulse = 0

  async start(parent: HTMLElement) {
    await this.app.init({ preference: 'webgl', antialias: true, autoDensity: true, autoStart: false, resolution: Math.min(window.devicePixelRatio || 1, 2), background: '#0b7a7d', powerPreference: 'high-performance' })
    parent.prepend(this.app.canvas)
    this.app.canvas.setAttribute('aria-hidden', 'true')
    this.root.addChild(...LAYERS.map(name => this.layer[name]))
    // One hidden dot of vector drawing, so the shader for lines is ready before the first chart appears.
    const dot = new Graphics().rect(0, 0, 1, 1).fill('#0b7a7d')
    dot.context.batchMode = 'no-batch'
    this.app.stage.addChild(dot, this.backdrop.mesh, this.root, this.grain)
    this.app.stage.eventMode = 'none'
  }

  /** Takes every actor off the stage. Whatever was still moving stops for good, because the things it moved are gone. */
  clear() {
    this.runs.clear()
    this.ahead = []
    this.dark.target = 0
    this.app.stage.filters = []
    for (const name of LAYERS) if (name !== 'low' && name !== 'high') this.layer[name].removeChildren().forEach(c => c.destroy({ children: true }))
  }

  /** Lays everything out again. Whoever owns the actors has to rebuild them afterwards. */
  resize(w: number, h: number) {
    this.clear()
    this.app.renderer.resize(w, h)
    this.l = layout(w, h)
    for (const name of ['low', 'high'] as const) this.layer[name].removeChildren().forEach(c => c.destroy({ children: true }))
    this.retired?.destroy()
    this.retired = this.art
    this.art = new Art(this.l.s, this.app.renderer.resolution)
    const blob = this.art.blob()
    this.low = new Fire(blob)
    this.high = new Fire(blob)
    this.sparks = new Sparks(this.art.chip(), w, h)
    this.layer.low.addChild(this.low.view)
    this.layer.high.addChild(this.high.view, this.sparks.view)
    this.backdrop.mesh.scale.set(w, h)
    this.backdrop.u.uSize.set([w, h])
    this.backdrop.u.uCentre.set([this.l.devil.x, this.l.devil.y - 190 * this.l.devil.scale])
    this.grain.texture = this.art.paper()
    this.grain.width = w
    this.grain.height = h
  }

  /** Pictures for the last screen size. They go once the new ones have been drawn, because shared shaders still point at them. */
  private retired: Art | null = null

  /** Pictures waiting to be drawn ahead of time, one per frame. */
  private ahead: (() => Texture)[] = []
  /** Draws pictures before they are needed, so the first deal doesn't stutter. */
  prepare(pictures: (() => Texture)[]) { this.ahead = pictures }

  /** Calls draw with 0 to 1 over some seconds of game time. */
  run(seconds: number, draw: (k: number) => void, curve: (k: number) => number = ease.line): Promise<void> {
    draw(curve(0))
    return new Promise(done => this.runs.add({ age: 0, seconds, draw: k => draw(curve(k)), done }))
  }
  wait(seconds: number) { return this.run(seconds, () => {}) }

  /** Holds the picture still for a beat so a hit lands. */
  freeze(seconds: number) { if (!this.calm) this.frozen = Math.max(this.frozen, seconds) }
  /** Holds the picture still as a two-colour print, ink on mustard, for the one moment that can end a match. */
  impact(seconds: number) {
    if (this.calm) return
    this.freeze(seconds)
    const filter = new ColorMatrixFilter(), row = (gain: number, offset: number) => [0.2126 * gain, 0.7152 * gain, 0.0722 * gain, offset, 0]
    filter.matrix = [...row(7.15, -1.52), ...row(5.74, -1.25), ...row(0.8, -0.12), 0, 0, 0, 1, 0] as unknown as typeof filter.matrix
    this.app.stage.filters = [filter]
    void this.wait(0.001).then(() => { this.app.stage.filters = []; filter.destroy() })
  }
  /** Knocks the camera. Amounts are in pixels at normal size. */
  punch(x: number, y: number) {
    if (this.calm) return
    this.shakeX.v += clamp(x, -10, 10) * 55 * this.l.s
    this.shakeY.v += clamp(y, -10, 10) * 55 * this.l.s
  }
  /** Pushes the rays round and brightens the middle. */
  kick(amount: number) {
    if (this.calm) return
    this.spin.v += amount
    this.pulse = Math.min(1, this.pulse + Math.abs(amount) * 0.5)
  }
  sprite(texture: Texture, layer: Layer, x = 0, y = 0) {
    const s = new Sprite({ texture, anchor: 0.5, x, y })
    this.layer[layer].addChild(s)
    return s
  }

  /** Advances time and returns how much of it the game should feel. */
  step(real: number): number {
    if (this.frozen > 0) {
      this.frozen -= real
      return 0
    }
    this.time += real
    for (const run of this.runs) {
      run.age += real
      const k = Math.min(1, run.age / run.seconds)
      // One broken animation must not take the match down with it.
      try { run.draw(k) } catch (e) { this.runs.delete(run); reportError(e); continue }
      if (k >= 1) { this.runs.delete(run); run.done() }
    }
    return real
  }

  draw(dt: number) {
    const { u } = this.backdrop
    this.turn += dt * (this.calm ? 0 : 0.035)
    this.heat += clamp(this.heatTarget - this.heat, -dt * 1.5, dt * 1.5)
    this.pulse *= Math.exp(-dt * 3.4)
    u.uTime = this.time
    u.uHeat = this.calm ? Math.round(this.heat) : this.heat
    u.uTurn = this.turn + this.spin.step(dt) * 0.12
    u.uPulse = this.pulse
    u.uDark = this.dark.step(dt)
    this.low.tick(dt)
    this.high.tick(dt)
    this.sparks.tick(dt)
    this.root.position.set(this.shakeX.step(dt), this.shakeY.step(dt))
    // Paper grain jumps about eight times a second, like frames of film.
    const frame = Math.floor(this.time * 8)
    this.grain.tilePosition.set((frame * 71) % 220, (frame * 113) % 220)
    const next = this.ahead.shift()
    if (next) this.app.renderer.texture.initSource(next().source)
    this.app.render()
    this.retired?.destroy()
    this.retired = null
  }
}
