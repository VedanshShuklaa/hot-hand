/** Card faces and backs, drawn once at the size they're needed and then moved around as pictures. */
import { Card } from '../rules'
import { EFFECTS, NAMES, TITLES } from '../ui/words'
import { GLOVES, POSES, drawHand, type Look } from './hand'
import { C, burst, clamp, coin, flame, halftone, inked, inside, makeCanvas, path, type G, type P } from './ink'

const INKS: Record<Card, { top: string; deep: string }> = {
  [Card.None]: { top: C.teal, deep: C.tealDeep },
  [Card.Buy]: { top: C.green, deep: C.greenDeep },
  [Card.Sell]: { top: C.red, deep: C.redDeep },
  [Card.Stay]: { top: C.mustard, deep: C.mustardDeep },
  [Card.AllIn]: { top: C.green, deep: C.greenDeep },
  [Card.CashOut]: { top: C.red, deep: C.redDeep },
  [Card.Short]: { top: C.blue, deep: C.blueDeep },
  [Card.Steal]: { top: C.orange, deep: '#cf5306' },
  [Card.Shield]: { top: C.sky, deep: C.skyDeep },
  [Card.Devil]: { top: C.redDeep, deep: C.redDark },
  [Card.Debt]: { top: C.plum, deep: '#2c0a0d' },
}

const at = (g: G, x: number, y: number, scale: number, turn: number, draw: () => void) => {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.scale(scale, scale)
  draw()
  g.restore()
}
const glove: Look = GLOVES.rival
const bill = (g: G, x: number, y: number, turn: number) => at(g, x, y, 1, turn, () => {
  const note = path([[-26, -46], [26, -46], [26, 46], [-26, 46]], true)
  inked(g, note, '#bfe8a8', 5)
  inside(g, note, () => { g.strokeStyle = C.green; g.lineWidth = 4; g.strokeRect(-18, -38, 36, 76); g.beginPath(); g.arc(0, 0, 11, 0, 7); g.stroke() })
})

/** The picture panel, in a 300 by 200 space. */
const PICTURES: Partial<Record<Card, (g: G) => void>> = {
  [Card.Buy]: g => at(g, 186, 224, 0.92, 0.1, () => drawHand(g, POSES.pinch, glove, { held: () => coin(g, -92, -156, 42, 0.12, 6) })),
  [Card.Sell]: g => {
    for (const [x, y, t] of [[92, 34, 0.5], [146, 62, 0.2], [66, 88, 0.65]] as const) coin(g, x, y, 24, t, 6)
    at(g, 214, 158, 1.02, -0.06, () => drawHand(g, POSES.cup, glove, { cuff: false }))
  },
  [Card.Stay]: g => at(g, 150, 200, 1.24, 0, () => drawHand(g, POSES.fist, glove)),
  [Card.AllIn]: g => {
    for (const [x, y, t] of [[118, 128, 0], [182, 128, 0.2], [150, 108, 0], [104, 92, 0.3], [196, 90, 0.1], [150, 66, 0.15], [130, 154, 0], [172, 154, 0.1]] as const) coin(g, x, y, 25, t, 6)
    at(g, 262, 166, 0.78, 0.12, () => drawHand(g, POSES.cup, glove, { cuff: false }))
    g.save()
    g.translate(300, 0)
    g.scale(-1, 1)
    at(g, 262, 166, 0.78, 0.12, () => drawHand(g, POSES.cup, glove, { cuff: false }))
    g.restore()
  },
  [Card.CashOut]: g => {
    bill(g, 104, 62, -0.5)
    bill(g, 196, 62, 0.5)
    bill(g, 150, 48, 0)
    at(g, 150, 206, 1.12, 0, () => drawHand(g, POSES.fist, glove))
  },
  [Card.Short]: g => {
    g.lineJoin = g.lineCap = 'round'
    const drop: P[] = [[-10, 74], [34, 98], [66, 70], [122, 150], [146, 138], [176, 188]]
    for (const [colour, w] of [[C.ink, 24], [C.creamLight, 12]] as const) { g.strokeStyle = colour; g.lineWidth = w; g.stroke(path(drop)) }
    at(g, 212, 4, 0.9, Math.PI + 0.1, () => drawHand(g, POSES.point, glove))
  },
  [Card.Steal]: g => {
    at(g, 96, 112, 1, -0.24, () => { const c = path([[-42, -62], [42, -62], [42, 62], [-42, 62]], true); inked(g, c, C.creamLight, 6); g.fillStyle = C.teal; g.fillRect(-32, -52, 64, 52) })
    at(g, 302, 60, 1.02, -1.86, () => drawHand(g, POSES.grab, glove))
  },
  [Card.Shield]: g => {
    g.fillStyle = C.creamLight
    g.globalAlpha = 0.9
    g.fill(burst(150, 92, 118, 104, 13, 4, 0.8))
    g.globalAlpha = 1
    at(g, 162, 190, 0.92, 0.03, () => drawHand(g, POSES.stop, glove))
  },
  [Card.Devil]: g => {
    flame(g, 122, 120, 112, 0.3, 0.1, 6)
    at(g, 206, 172, 1.04, -0.02, () => drawHand(g, POSES.cup, GLOVES.devil, { cuff: false }))
  },
  [Card.Debt]: g => {
    at(g, 116, 102, 1.02, -0.12, () => {
      const note = path([[-60, -62], [60, -62], [60, 62], [36, 54], [12, 64], [-12, 54], [-36, 64], [-60, 54]], true)
      inked(g, note, C.cream, 6)
      g.fillStyle = C.ink
      g.textAlign = 'center'
      g.font = '700 34px "Barlow Condensed", sans-serif'
      g.fillText('You owe', 0, -18)
      g.font = '52px Shrikhand, Georgia'
      g.fillText('$5', 0, 36)
    })
    at(g, 342, 106, 0.92, -1.66, () => drawHand(g, POSES.grab, GLOVES.devil))
  },
}

/** Small corner marks: arrows say more than words when a card is tiny. */
export function drawMark(g: G, card: Card, x: number, y: number, s: number, colour: string = C.creamLight, line = 3) {
  const arrow = (dir: number, bars = 0) => {
    const p: P[] = [[0, -1], [0.95, 0.05], [0.42, 0.05], [0.42, bars ? 0.42 : 1], [-0.42, bars ? 0.42 : 1], [-0.42, 0.05], [-0.95, 0.05]]
    inked(g, path(p.map(([a, b]) => [x + a * s, y + b * s * dir] as P), true), colour, line)
    if (bars) inked(g, path([[x - 0.42 * s, y + 0.66 * s * dir], [x + 0.42 * s, y + 0.66 * s * dir], [x + 0.42 * s, y + s * dir], [x - 0.42 * s, y + s * dir]], true), colour, line)
  }
  const shape = (pts: P[]) => inked(g, path(pts.map(([a, b]) => [x + a * s, y + b * s] as P), true), colour, line)
  switch (card) {
    case Card.Buy: return arrow(1)
    case Card.Sell: return arrow(-1)
    case Card.AllIn: return arrow(1, 1)
    case Card.CashOut: return arrow(-1, 1)
    case Card.Stay: return [-0.72, 0.18].forEach(a => shape([[a, -0.9], [a + 0.54, -0.9], [a + 0.54, 0.9], [a, 0.9]]))
    case Card.Short: return shape([[-1, -0.95], [-0.42, -0.95], [0.02, -0.2], [0.3, -0.5], [0.62, 0.08], [0.95, -0.16], [0.95, 0.95], [-0.1, 0.72], [0.22, 0.42], [0.02, 0.1], [-0.24, 0.36]])
    case Card.Steal: return shape([[-0.95, -0.9], [-0.4, -0.9], [-0.4, 0.1], [-0.2, 0.4], [0.2, 0.4], [0.4, 0.1], [0.4, -0.9], [0.95, -0.9], [0.95, 0.2], [0.5, 0.95], [-0.5, 0.95], [-0.95, 0.2]])
    case Card.Shield: return shape([[0, -1], [0.85, -0.66], [0.8, 0.2], [0, 1], [-0.8, 0.2], [-0.85, -0.66]])
    case Card.Devil: return flame(g, x, y + s, s * 2, 0.2, 0, line)
    case Card.Debt: return shape([[-0.9, -0.22], [0.9, -0.22], [0.9, 0.22], [-0.9, 0.22]])
  }
}

const rounded = (x: number, y: number, w: number, h: number, r: number) => { const p = new Path2D(); p.roundRect(x, y, w, h, r); return p }

function wrap(g: G, text: string, width: number) {
  const lines: string[] = []
  for (const word of text.split(' ')) {
    const last = lines.at(-1)
    if (last !== undefined && g.measureText(`${last} ${word}`).width <= width) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  // A lone last word looks like a mistake, so even out two-line texts.
  if (lines.length === 2) {
    const words = text.split(' ')
    let best = lines, gap = Infinity
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')], [a, b] = pair.map(t => g.measureText(t).width)
      if (Math.max(a, b) <= width && Math.abs(a - b) < gap) { gap = Math.abs(a - b); best = pair }
    }
    return best
  }
  return lines
}

export interface FaceOptions { mini?: boolean }

/** Draws a card face. Width and height are in real pixels. */
export function drawCard(card: Card, w: number, h: number, options: FaceOptions = {}): HTMLCanvasElement {
  const [canvas, g] = makeCanvas(w, h), t = INKS[card], dark = card === Card.Devil || card === Card.Debt
  const u = w / 150, line = 3.4 * u, r = 13 * u, body = rounded(line, line, w - line * 2.3, h - line * 2.6, r)
  inked(g, body, dark ? '#24121a' : C.cream, line * 0.75)
  inside(g, body, () => {
    const split = options.mini ? h * 0.64 : h * 0.56
    g.fillStyle = t.top
    g.fillRect(0, 0, w, split)
    // Rays behind the picture, like the big sunburst behind the table.
    const cx = w / 2, cy = split * 0.72, rays = new Path2D()
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.13
      rays.addPath(path([[cx, cy], [cx + Math.cos(a) * w * 1.4, cy + Math.sin(a) * w * 1.4], [cx + Math.cos(a + 0.26) * w * 1.4, cy + Math.sin(a + 0.26) * w * 1.4]], true))
    }
    const panel = new Path2D(), label = new Path2D()
    panel.rect(0, 0, w, split)
    label.rect(0, split, w, h)
    for (const [area, strength] of [[panel, 0.5], [label, dark ? 0.3 : 0.1]] as const) inside(g, area, () => {
      g.fillStyle = t.deep
      g.globalAlpha = strength
      g.fill(rays)
    })
    halftone(g, t.deep, 0, split * 0.35, w, split * 0.65, Math.PI * 1.5, 7 * u, 0.95, -0.35)
    if (options.mini) drawMark(g, card, w / 2, split * 0.53, w * 0.2, C.creamLight, 2.6 * u)
    else {
      g.save()
      g.beginPath()
      g.rect(0, 0, w, split)
      g.clip()
      const s = Math.max(w / 300, split / 200)
      g.translate((w - 300 * s) / 2, split - 200 * s)
      g.scale(s, s)
      PICTURES[card]?.(g)
      g.restore()
    }
    g.fillStyle = C.ink
    g.fillRect(0, split, w, 3.2 * u)
    // Paper: a faint worn edge and grain.
    g.fillStyle = dark ? '#ffffff10' : '#c98f3a22'
    for (let i = 0; i < 130; i++) g.fillRect(((i * 73) % 151) * u, split + 6 * u + ((i * 37) % 97) * u, 1.3 * u, 1.3 * u)
    const name = TITLES[card] ?? NAMES[card], text = dark ? C.cream : C.ink, room = h - split
    g.textAlign = 'center'
    g.textBaseline = 'alphabetic'
    g.fillStyle = card === Card.Devil ? C.mustard : text
    if (options.mini) {
      g.font = `800 ${clamp(w * 0.28, 8, 60)}px "Barlow Condensed", sans-serif`
      while (g.measureText(name).width > w * 0.86) g.font = g.font.replace(/([\d.]+)px/, (_, n) => `${n * 0.94}px`)
      g.fillText(name, w / 2, split + room * 0.62)
      return
    }
    let size = 33 * u
    do g.font = `${size}px Shrikhand, Georgia`; while (g.measureText(name).width > w * 0.84 && (size *= 0.95))
    g.fillText(name, w / 2, split + 33 * u)
    g.fillStyle = text
    // Long effects get smaller type, so they never run into the name or off the bottom.
    let small = 15.5 * u, lines: string[]
    for (;;) {
      g.font = `600 ${small}px "Barlow Condensed", sans-serif`
      lines = wrap(g, EFFECTS[card], w * 0.84)
      if (lines.length * small * 1.08 <= room - 42 * u || small < 9 * u) break
      small *= 0.93
    }
    const top = split + 33 * u + (room - 40 * u - lines.length * small * 1.08) / 2 + small
    lines.forEach((l, i) => g.fillText(l, w / 2, top + i * small * 1.08))
  })
  if (!options.mini) {
    const badge = new Path2D()
    badge.arc(21 * u, 21 * u, 13.5 * u, 0, Math.PI * 2)
    inked(g, badge, C.ink, 0.5 * u)
    drawMark(g, card, 21 * u, 21 * u, 7.2 * u, C.creamLight, 1.2 * u)
  }
  return canvas
}

export function drawBack(w: number, h: number): HTMLCanvasElement {
  const [canvas, g] = makeCanvas(w, h), u = w / 150, line = 3.4 * u, body = rounded(line, line, w - line * 2.3, h - line * 2.6, 13 * u)
  inked(g, body, C.cream, line * 0.75)
  const panel = rounded(12 * u, 12 * u, w - 26 * u, h - 27 * u, 7 * u)
  g.fillStyle = C.red
  g.fill(panel)
  inside(g, panel, () => {
    g.fillStyle = C.redDeep
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      g.fill(path([[w / 2, h / 2], [w / 2 + Math.cos(a) * h, h / 2 + Math.sin(a) * h], [w / 2 + Math.cos(a + 0.2) * h, h / 2 + Math.sin(a + 0.2) * h]], true))
    }
    halftone(g, C.redDark, 0, 0, w, h, Math.PI * 0.75, 8 * u, 0.7, -0.3)
    const seal = new Path2D()
    seal.arc(w / 2, h / 2, 44 * u, 0, Math.PI * 2)
    inked(g, seal, C.mustard, 3 * u)
    flame(g, w / 2, h / 2 + 30 * u, 66 * u, 0.4, 0, 3 * u)
  })
  g.strokeStyle = C.ink
  g.lineWidth = 2.4 * u
  g.stroke(panel)
  return canvas
}
