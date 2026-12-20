/** Turns drawings into textures once and hands out the same one every time it's asked for. */
import { CanvasSource, Texture } from 'pixi.js'
import type { Card } from '../rules'
import { drawBack, drawCard, drawMark, type FaceOptions } from '../art/cards'
import { PIECES, type PieceName, type Skin } from '../art/devil'
import { GLOVES, POSES, drawHand, mixPose, type PoseName } from '../art/hand'
import { C, burst, coin, flame, halftone, inked, inside, makeCanvas, noise, smooth, type G } from '../art/ink'

export type Who = keyof typeof GLOVES
export const COLOURS: Record<Who, string> = { you: C.mustard, rival: C.cream, devil: C.red }

/** Poses change in a few steps, like drawings on film. */
export const STEPS = 4
const HAND = { x: -150, y: -240, w: 300, h: 290 }, ARM = { ...HAND, h: 760 }
const handBox = (who: Who) => (who === 'devil' ? ARM : HAND)

export class Art {
  private made = new Map<string, Texture>()
  /** s: layout scale. ratio: device pixels per CSS pixel. */
  constructor(public s: number, public ratio: number) {}

  /** Draws in CSS pixels; the canvas itself is as sharp as the screen. */
  picture(key: string, w: number, h: number, draw: (g: G) => void): Texture {
    let t = this.made.get(key)
    if (!t) {
      const [canvas, g] = makeCanvas(w * this.ratio, h * this.ratio)
      g.scale(this.ratio, this.ratio)
      draw(g)
      t = this.wrap(canvas)
      this.made.set(key, t)
    }
    return t
  }

  private wrap(canvas: HTMLCanvasElement) {
    return new Texture({ source: new CanvasSource({ resource: canvas, resolution: this.ratio, autoGenerateMipmaps: true, scaleMode: 'linear' }) })
  }

  card(card: Card, w: number, h: number, options: FaceOptions = {}) {
    const key = `card ${card} ${w.toFixed(1)} ${options.mini ? 'mini' : 'full'}`
    let t = this.made.get(key)
    if (!t) this.made.set(key, (t = this.wrap(drawCard(card, w * this.ratio, h * this.ratio, options))))
    return t
  }
  back(w: number, h: number) {
    const key = `back ${w.toFixed(1)}`
    let t = this.made.get(key)
    if (!t) this.made.set(key, (t = this.wrap(drawBack(w * this.ratio, h * this.ratio))))
    return t
  }

  /** A hand partway between two poses. The wrist is at `wrist(who)` of the picture. */
  hand(who: Who, from: PoseName, to: PoseName, step: number, size: number) {
    const key = step <= 0 || from === to ? `hand ${who} ${from} ${size}` : step >= STEPS ? `hand ${who} ${to} ${size}` : `hand ${who} ${from} ${to} ${step} ${size}`
    const pose = mixPose(POSES[from], POSES[to], step / STEPS)
    const box = handBox(who)
    return this.picture(key, box.w * size, box.h * size, g => { g.scale(size, size); g.translate(-box.x, -box.y); drawHand(g, pose, GLOVES[who]) })
  }

  piece(name: PieceName, skin: Skin, skinName: string, size: number) {
    const p = PIECES[name]
    return this.picture(`devil ${name} ${skinName} ${size.toFixed(3)}`, p.w * size, p.h * size, g => { g.scale(size, size); g.translate(-p.x, -p.y); p.draw(g, skin) })
  }

  /** A shout: lettering in a comic burst. */
  shout(text: string, colour: string, size: number) {
    const key = `shout ${text} ${colour} ${size.toFixed(1)}`
    const g = makeCanvas(4, 4)[1]
    g.font = `${size}px Shrikhand`
    const tw = g.measureText(text).width, w = tw * 1.5 + size * 2.4, h = size * 3.4
    return this.picture(key, w, h, g => {
      const line = size * 0.12, shape = burst(w / 2, h / 2, w * 0.47, h * 0.45, 17, text.length + size, 0.76)
      g.translate(size * 0.1, size * 0.14)
      g.fillStyle = C.ink
      g.fill(shape)
      g.translate(-size * 0.1, -size * 0.14)
      inked(g, shape, colour, line)
      inside(g, shape, () => halftone(g, '#1b0f1422', 0, 0, w, h, -Math.PI * 0.35, size * 0.2, -0.4, 1.15))
      g.font = `${size}px Shrikhand`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.translate(w / 2, h / 2 + size * 0.04)
      g.rotate(-0.05)
      g.fillStyle = C.ink
      g.fillText(text, 0, 0)
    })
  }

  /** Big outlined lettering with a hard shadow. */
  title(text: string, size: number, fill: string = C.creamLight, shadow: string = C.ink) {
    const key = `title ${text} ${size.toFixed(1)} ${fill} ${shadow}`
    const g = makeCanvas(4, 4)[1]
    g.font = `${size}px Shrikhand`
    const w = g.measureText(text).width + size * 0.7, h = size * 1.75
    return this.picture(key, w, h, g => {
      g.font = `${size}px Shrikhand`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.lineJoin = 'round'
      g.translate(w / 2, h / 2)
      g.fillStyle = g.strokeStyle = shadow
      g.lineWidth = size * 0.2
      for (let i = 0; i <= 6; i++) { g.strokeText(text, i * size * 0.012, i * size * 0.016) }
      g.fillStyle = fill
      g.fillText(text, 0, 0)
    })
  }

  label(text: string, size: number, colour: string = C.creamLight, weight = 700, outline = '') {
    const key = `label ${text} ${size.toFixed(1)} ${colour} ${weight} ${outline}`, font = `${weight} ${size}px "Barlow Condensed"`
    const g = makeCanvas(4, 4)[1]
    g.font = font
    const w = g.measureText(text).width + size * 0.7, h = size * 1.5
    return this.picture(key, w, h, g => {
      g.font = font
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      if (outline) { g.lineJoin = 'round'; g.strokeStyle = outline; g.lineWidth = size * 0.26; g.strokeText(text, w / 2, h / 2 + size * 0.04) }
      g.fillStyle = colour
      g.fillText(text, w / 2, h / 2 + size * 0.04)
    })
  }

  /** A small printed tag, such as the price change next to the flame. */
  tag(text: string, size: number, fill: string, colour: string = C.ink) {
    const key = `tag ${text} ${size.toFixed(1)} ${fill}`, font = `800 ${size}px "Barlow Condensed"`
    const g = makeCanvas(4, 4)[1]
    g.font = font
    const w = g.measureText(text).width + size * 1.1, h = size * 1.75
    return this.picture(key, w, h, g => {
      const box = new Path2D()
      box.roundRect(size * 0.14, size * 0.14, w - size * 0.36, h - size * 0.38, size * 0.34)
      inked(g, box, fill, size * 0.12)
      g.font = font
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = colour
      g.fillText(text, w / 2 - size * 0.04, h / 2 - size * 0.01)
    })
  }

  private passing: string[] = []
  /** A tag whose words keep changing. Only the last few are kept, so a long match doesn't fill the memory. */
  passingTag(text: string, size: number, fill: string) {
    const t = this.tag(text, size, fill), key = `tag ${text} ${size.toFixed(1)} ${fill}`, at = this.passing.indexOf(key)
    if (at >= 0) this.passing.splice(at, 1)
    this.passing.push(key)
    if (this.passing.length > 40) this.drop(this.passing.shift()!)
    return t
  }
  private drop(key: string) { this.made.get(key)?.destroy(true); this.made.delete(key) }
  /** Drops lettering made for one match. Call it when nothing on screen uses any. */
  forget() { for (const key of [...this.made.keys()]) if (/^(shout|title) /.test(key)) this.drop(key) }

  /** The round stamp a played card leaves on the price line. */
  stamp(card: Card, who: Who, r: number) {
    return this.picture(`stamp ${card} ${who} ${r}`, r * 2.5, r * 2.5, g => {
      const disc = new Path2D()
      disc.arc(r * 1.2, r * 1.2, r * 0.94, 0, 7)
      inked(g, disc, COLOURS[who], r * 0.16)
      drawMark(g, card, r * 1.2, r * 1.2, r * 0.5, C.ink, 0.1)
    })
  }

  coin(turn: number, r: number) {
    return this.picture(`coin ${turn} ${r}`, r * 2.5, r * 2.5, g => coin(g, r * 1.2, r * 1.2, r, turn, r * 0.16))
  }

  /** A scorched handprint, left when you sign. */
  print(size: number) {
    return this.picture(`print ${size}`, 250 * size, 250 * size, g => {
      g.scale(size, size)
      g.translate(128, 226)
      const pose = POSES.stop, dark = '#1b0f14d0'
      g.lineCap = g.lineJoin = 'round'
      g.fillStyle = g.strokeStyle = dark
      g.globalCompositeOperation = 'source-over'
      g.fill(smooth(pose.palm, 0.62))
      for (const [from, bend, tip] of [...pose.fingers, pose.thumb]) { g.lineWidth = 34; g.beginPath(); g.moveTo(from[0], from[1]); g.quadraticCurveTo(bend[0], bend[1], tip[0], tip[1]); g.stroke() }
      g.globalCompositeOperation = 'destination-out'
      for (let i = 0; i < 90; i++) { g.beginPath(); g.arc(-110 + noise(i) * 180, -200 + noise(i + 0.3) * 200, 1 + noise(i * 2) * 4.5, 0, 7); g.fill() }
    })
  }

  ash(seed: number, size: number) {
    return this.picture(`ash ${seed} ${size}`, size * 2, size, g => {
      const pile = smooth(Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2, r = 0.62 + noise(seed * 9 + i) * 0.34
        return [size + Math.cos(a) * size * 0.8 * r, size * 0.62 + Math.sin(a) * size * 0.26 * r] as const
      }), 0.8)
      g.fillStyle = C.ink
      g.fill(pile)
      inside(g, pile, () => halftone(g, '#5c4c50', 0, 0, size * 2, size, Math.PI * 0.6, size * 0.12, 0.9, -0.3))
      g.fillStyle = C.ink
      for (let i = 0; i < 9; i++) g.fillRect(size * (0.1 + noise(seed + i) * 1.8), size * (0.45 + noise(seed * 3 + i) * 0.5), size * 0.07, size * 0.05)
    })
  }

  flame(size: number) {
    return this.picture(`flame ${size}`, size * 1.1, size * 1.2, g => flame(g, size * 0.55, size * 1.1, size, 0.3, 0, size * 0.06))
  }

  /** The fuzzy blob that fire is made of. */
  blob() {
    return this.picture('blob', 64, 64, g => {
      const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32)
      fill.addColorStop(0, '#fffffff0')
      fill.addColorStop(0.35, '#ffffffa0')
      fill.addColorStop(0.7, '#ffffff30')
      fill.addColorStop(1, '#ffffff00')
      g.fillStyle = fill
      g.fillRect(0, 0, 64, 64)
    })
  }

  /** A flat square for sparks and ash. */
  chip() { return this.picture('chip', 8, 8, g => { g.fillStyle = '#fff'; g.fillRect(0, 0, 8, 8) }) }

  /** The table your cards lie on, with a place marked for each one. */
  table(w: number, h: number, slots: readonly { x: number; y: number; w: number; h: number }[], shade: string) {
    return this.picture(`table ${w} ${h}`, w, h, g => {
      const s = this.s, edge = new Path2D()
      edge.rect(-9, 4 * s, w + 18, h + 20)
      g.fillStyle = shade
      g.fill(edge)
      halftone(g, '#1b0f1455', 0, 4 * s, w, h, -Math.PI / 2, 10 * s, 0.9, -0.5)
      g.fillStyle = C.ink
      g.fillRect(0, 2 * s, w, 5 * s)
      g.fillStyle = '#fff0cf33'
      g.fillRect(0, 8.5 * s, w, 2 * s)
      for (const b of slots) {
        const box = new Path2D()
        box.roundRect(b.x - b.w / 2 + 2 * s, b.y - b.h / 2 + 2 * s, b.w - 4 * s, b.h - 4 * s, 12 * s)
        g.fillStyle = '#1b0f143d'
        g.fill(box)
        g.setLineDash([7 * s, 6 * s])
        g.lineWidth = 2 * s
        g.strokeStyle = '#fff0cf38'
        g.stroke(box)
        g.setLineDash([])
      }
    })
  }

  /** The matchbox that slides across between rounds. */
  matchbox(title: string, line: string, w: number) {
    const h = w * 0.5
    return this.picture(`box ${title} ${line} ${w.toFixed(0)}`, w, h, g => {
      const u = w / 600, box = new Path2D()
      box.roundRect(6 * u, 6 * u, w - 20 * u, h - 22 * u, 14 * u)
      g.fillStyle = C.ink
      g.save()
      g.translate(9 * u, 11 * u)
      g.fill(box)
      g.restore()
      inked(g, box, C.red, 6 * u)
      inside(g, box, () => {
        const cx = w / 2, cy = h * 0.46
        g.fillStyle = C.redDeep
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * Math.PI * 2 + 0.05
          g.beginPath()
          g.moveTo(cx, cy)
          g.lineTo(cx + Math.cos(a) * w, cy + Math.sin(a) * w)
          g.lineTo(cx + Math.cos(a + 0.16) * w, cy + Math.sin(a + 0.16) * w)
          g.fill()
        }
        halftone(g, C.redDark, 0, 0, w, h, Math.PI / 2, 12 * u, -0.5, 0.85)
        // The strip you strike the match on.
        g.fillStyle = '#3a1d1a'
        g.fillRect(0, h * 0.78, w, h * 0.3)
        halftone(g, '#6d3a30', 0, h * 0.78, w, h * 0.2, 0, 7 * u, 0.8, 0.8)
        g.fillStyle = C.ink
        g.fillRect(0, h * 0.77, w, 5 * u)
        g.strokeStyle = C.mustard
        g.lineWidth = 5 * u
        g.beginPath()
        g.roundRect(22 * u, 22 * u, w - 52 * u, h * 0.77 - 36 * u, 8 * u)
        g.stroke()
      })
      for (const x of [0.155, 0.83]) flame(g, w * x, h * 0.62, 92 * u, 0.4, x < 0.5 ? -0.15 : 0.15, 5 * u)
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.lineJoin = 'round'
      g.font = `${96 * u}px Shrikhand`
      g.strokeStyle = g.fillStyle = C.ink
      g.lineWidth = 20 * u
      for (let i = 0; i < 5; i++) g.strokeText(title, w * 0.492 + i * 1.3 * u, h * 0.36 + i * 1.7 * u)
      g.fillStyle = C.creamLight
      g.fillText(title, w * 0.492, h * 0.36)
      g.font = `700 ${31 * u}px "Barlow Condensed"`
      g.fillStyle = C.mustard
      g.fillText(line, w * 0.492, h * 0.64)
    })
  }

  /** A soft dark card shape for shadows. */
  shadow(w: number, h: number) {
    return this.picture(`shadow ${w.toFixed(1)}`, w, h, g => { const box = new Path2D(); box.roundRect(0, 0, w, h, w * 0.09); g.fillStyle = C.ink; g.fill(box) })
  }

  paper() {
    return this.picture('paper', 220, 220, g => {
      for (let i = 0; i < 5200; i++) {
        const v = noise(i * 1.7)
        g.fillStyle = v > 0.5 ? `rgba(255,244,214,${0.05 + v * 0.09})` : `rgba(27,15,20,${0.05 + v * 0.16})`
        g.fillRect(noise(i) * 220, noise(i + 0.5) * 220, 0.6 + noise(i * 2.3) * 1.5, 0.6 + noise(i * 3.1) * 1.2)
      }
    })
  }

  destroy() {
    for (const t of this.made.values()) t.destroy(true)
    this.made.clear()
    this.passing = []
  }
}

/** Where the wrist sits inside a hand picture, as a fraction of it. */
export const wrist = (who: Who) => { const box = handBox(who); return { x: -box.x / box.w, y: -box.y / box.h } }
