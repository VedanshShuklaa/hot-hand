/** Shared colours and the few drawing moves all the art is made from. */

export const C = {
  ink: '#1b0f14',
  teal: '#0b7a7d', tealDeep: '#0a6468', tealDark: '#084a50', tealLight: '#2a9d9c',
  red: '#ef3a2c', redDeep: '#b81c16', redDark: '#7d100f', redLight: '#ff6a4d',
  mustard: '#ffc61a', mustardDeep: '#e58f00', mustardLight: '#ffe27a',
  cream: '#fff0cf', creamDeep: '#e6c48d', creamLight: '#fffaf0',
  orange: '#ff7a1a', green: '#12a150', greenDeep: '#0b7a3c', blue: '#2b59d0', blueDeep: '#1b3c99',
  sky: '#2a9bd8', skyDeep: '#1a73a8', plum: '#4a1418',
} as const

export type G = CanvasRenderingContext2D
export type P = readonly [number, number]

export const TAU = Math.PI * 2
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const mixP = (a: P, b: P, t: number): P => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]

/** Repeatable noise in 0..1, so wobbly lines look the same every time they're drawn. */
export function noise(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.ceil(w))
  c.height = Math.max(1, Math.ceil(h))
  return [c, c.getContext('2d')!]
}

export const path = (points: readonly P[], close = false) => {
  const p = new Path2D()
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
  if (close) p.closePath()
  return p
}

/** A smooth closed shape through the given points. */
export function smooth(points: readonly P[], tension = 0.5) {
  const p = new Path2D(), n = points.length, at = (i: number) => points[(i + n) % n]
  p.moveTo(...at(0))
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], k = tension / 3
    p.bezierCurveTo(b[0] + (c[0] - a[0]) * k, b[1] + (c[1] - a[1]) * k, c[0] - (d[0] - b[0]) * k, c[1] - (d[1] - b[1]) * k, c[0], c[1])
  }
  p.closePath()
  return p
}

/** Fills a shape and gives it an ink line that is heavier at the lower right, like a pressed print. */
export function inked(g: G, shape: Path2D, fill: string, line = 6, ink: string = C.ink) {
  g.save()
  g.lineJoin = g.lineCap = 'round'
  g.strokeStyle = ink
  g.lineWidth = line * 2
  g.stroke(shape)
  g.translate(line * 0.28, line * 0.42)
  g.stroke(shape)
  g.restore()
  g.fillStyle = fill
  g.fill(shape)
}

/** Paints only inside a shape. */
export function inside(g: G, shape: Path2D, paint: () => void) {
  g.save()
  g.clip(shape)
  paint()
  g.restore()
}

const dotCache = new Map<string, HTMLCanvasElement>()
/** Halftone: dots that shrink along a direction, used for every soft shadow. */
export function halftone(g: G, colour: string, x: number, y: number, w: number, h: number, angle: number, step = 9, from = 0.75, to = 0) {
  const key = [colour, w | 0, h | 0, angle.toFixed(2), step, from, to].join()
  let c = dotCache.get(key)
  if (!c) {
    const scale = 2
    const [canvas, d] = makeCanvas(w * scale, h * scale)
    d.scale(scale, scale)
    d.fillStyle = colour
    const dx = Math.cos(angle), dy = Math.sin(angle), reach = Math.abs(dx) * w + Math.abs(dy) * h
    for (let row = 0, py = 0; py < h + step; row++, py += step * 0.5) for (let px = row % 2 ? step / 2 : 0; px < w + step; px += step) {
      const along = ((px - w / 2) * dx + (py - h / 2) * dy) / reach + 0.5, r = lerp(from, to, along) * step * 0.5
      if (r < 0.25) continue
      d.beginPath()
      d.arc(px, py, r, 0, TAU)
      d.fill()
    }
    dotCache.set(key, (c = canvas))
  }
  g.drawImage(c, x, y, w, h)
}

/** A comic burst with uneven spikes. */
export function burst(cx: number, cy: number, rx: number, ry: number, spikes: number, seed = 1, depth = 0.74) {
  const pts: P[] = []
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * TAU - Math.PI / 2 + (noise(seed + i) - 0.5) * 0.1
    const r = i % 2 ? depth + noise(seed * 3 + i) * 0.06 : 0.94 + noise(seed * 7 + i) * 0.14
    pts.push([cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r])
  }
  return path(pts, true)
}

/** A drawn flame. `lean` bends the tip, `t` makes it lick. */
export function flame(g: G, x: number, y: number, size: number, t = 0, lean = 0, line = 4) {
  const wob = (k: number) => Math.sin(t * 9 + k) * 0.05
  const shape = (s: number) => {
    const p = new Path2D(), w = size * 0.42 * s, h = size * s, tipX = x + lean * h * 0.5 + wob(1) * size
    p.moveTo(tipX, y - h)
    p.bezierCurveTo(tipX + w * 0.1, y - h * 0.68, x + w * (1.15 + wob(2)), y - h * 0.5, x + w, y - h * 0.26)
    p.bezierCurveTo(x + w * 0.95, y + h * 0.04, x - w * 0.95, y + h * 0.04, x - w, y - h * 0.26)
    p.bezierCurveTo(x - w * (1.05 + wob(3)), y - h * 0.46, x - w * 0.5, y - h * 0.5, x - w * 0.42, y - h * 0.72)
    p.bezierCurveTo(x - w * 0.1, y - h * 0.66, tipX - w * 0.12, y - h * 0.78, tipX, y - h)
    p.closePath()
    return p
  }
  inked(g, shape(1), C.red, line)
  g.fillStyle = C.orange
  g.fill(shape(0.8))
  g.fillStyle = C.mustard
  g.fill(shape(0.55))
  g.fillStyle = C.creamLight
  g.fill(shape(0.28))
}

/** A coin seen at an angle: `turn` 0 is face on, 1 is edge on. */
export function coin(g: G, x: number, y: number, r: number, turn = 0, line = 4, mark = true) {
  const sx = Math.max(0.12, Math.cos(turn * Math.PI * 0.5))
  g.save()
  g.translate(x, y)
  g.scale(sx, 1)
  const disc = new Path2D()
  disc.arc(0, 0, r, 0, TAU)
  g.restore()
  const rim = new Path2D()
  rim.ellipse(x, y, r * sx, r, 0, 0, TAU)
  inked(g, rim, C.mustardDeep, line)
  const face = new Path2D()
  face.ellipse(x - r * 0.06, y - r * 0.07, r * 0.88 * sx, r * 0.88, 0, 0, TAU)
  g.fillStyle = C.mustard
  g.fill(face)
  if (!mark) return
  g.save()
  g.translate(x - r * 0.04, y - r * 0.05)
  g.scale(sx, 1)
  g.strokeStyle = C.mustardDeep
  g.lineWidth = r * 0.16
  g.beginPath()
  g.arc(0, 0, r * 0.62, 0, TAU)
  g.stroke()
  g.fillStyle = C.mustardDeep
  g.beginPath()
  g.moveTo(0, -r * 0.36)
  g.lineTo(r * 0.3, r * 0.02)
  g.lineTo(r * 0.12, r * 0.02)
  g.lineTo(r * 0.12, r * 0.34)
  g.lineTo(-r * 0.12, r * 0.34)
  g.lineTo(-r * 0.12, r * 0.02)
  g.lineTo(-r * 0.3, r * 0.02)
  g.closePath()
  g.fill()
  g.restore()
}
