/** The small price panel in the corner: the coin's real price, not sped up, drawn as a line, candles or bars. */
import type { Box } from '../stage/layout'

export type ChartKind = 'line' | 'candles' | 'bars'
export const CHART_KINDS: readonly ChartKind[] = ['line', 'candles', 'bars']
export const CHART_NAMES: Record<ChartKind, string> = { line: 'Line', candles: 'Candles', bars: 'Bars' }
/** How both charts draw prices, set from the settings. */
export const look: { kind: ChartKind } = { kind: 'line' }
/** Where the price comes from right now. */
export type Source = 'live' | 'recorded' | 'stopped'

export interface Candle { t: number; open: number; high: number; low: number; close: number }

/** Seconds each candle covers, how many fit across the panel, and how often a price is written down. */
export const CANDLE = 3, CANDLES = 24, SAMPLE = 0.2
const WINDOW = CANDLE * CANDLES
const UP = '#169b52', DOWN = '#e23a2c', INK = '#1b0f14'
const TAGS: Record<Source, string> = { live: 'Live', recorded: 'Recorded', stopped: 'Waiting' }

/** Groups prices into candles of `seconds` each. Each opens where the one before closed, so they join up. */
export function candles(samples: readonly (readonly [number, number])[], seconds = CANDLE): Candle[] {
  const out: Candle[] = []
  for (const [t, p] of samples) {
    const at = Math.floor(t / seconds) * seconds, last = out[out.length - 1]
    if (last && last.t === at) {
      last.high = Math.max(last.high, p)
      last.low = Math.min(last.low, p)
      last.close = p
    } else {
      const open = last ? last.close : p
      out.push({ t: at, open, high: Math.max(open, p), low: Math.min(open, p), close: p })
    }
  }
  return out
}

/** A price in hundred-millionths of a dollar, with more places for cheaper coins so small moves still show. */
export function usd(price: number) {
  const d = price / 1e8, places = d >= 1000 ? 2 : d >= 10 ? 3 : 4
  return `$${d.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })}`
}

/** How far the price has moved since the match began. */
export function change(price: number, start: number) {
  const pct = start ? (price / start - 1) * 100 : 0
  const text = Math.abs(pct).toFixed(3)
  return `${Number(text) === 0 ? '' : pct > 0 ? '+' : '−'}${text}%`
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}

export class Ticker {
  readonly root = make('section', 'ticker at')
  private symbol = make('b', 'sym')
  private tag = make('span', 'tag')
  private price = make('b')
  private moved = make('span', 'moved')
  private canvas = make('canvas')
  private samples: [number, number][] = []
  private start = 0
  private source: Source | null = null
  private dirty = false
  private wait = 0

  constructor() {
    const head = make('header')
    head.append(this.symbol, this.price, this.moved, this.tag)
    this.root.append(head, this.canvas)
    this.root.setAttribute('aria-label', 'Live price')
    this.canvas.setAttribute('aria-hidden', 'true')
  }

  place(b: Box) { Object.assign(this.root.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` }) }

  /** Starts over for a new match. */
  reset(symbol: string) {
    this.samples = []
    this.start = 0
    this.source = null
    this.symbol.textContent = symbol
    this.price.textContent = '…'
    this.moved.textContent = ''
    this.dirty = true
  }

  /** Redraws on the next frame, after the kind of chart changed. */
  redraw() { this.dirty = true; this.wait = 0 }

  push(now: number, price: number, source: Source) {
    if (source !== this.source) {
      this.source = source
      this.tag.textContent = TAGS[source]
      this.tag.className = `tag ${source}`
    }
    if (!(price > 0)) return
    if (!this.start) this.start = price
    // A clock that runs backwards means a new table: start the picture over.
    if (this.samples.length && now < this.samples[this.samples.length - 1][0]) this.samples = []
    const s = this.samples, last = s[s.length - 1]
    if (last && now - last[0] < SAMPLE) {
      if (last[1] === price) return
      last[1] = price
    } else {
      s.push([now, price])
      while (s.length > 2 && s[0][0] < now - WINDOW - CANDLE) s.shift()
    }
    this.price.textContent = usd(price)
    this.moved.textContent = change(price, this.start)
    this.moved.className = `moved ${price >= this.start ? 'up' : 'down'}`
    this.dirty = true
  }

  /** Draws at most twenty times a second, and only when something changed. */
  draw(dt: number) {
    this.wait -= dt
    if (!this.dirty || this.wait > 0) return
    const c = this.canvas, w = c.clientWidth, h = c.clientHeight, pen = c.getContext?.('2d')
    if (!w || !h || !pen) return
    this.wait = 1 / 20
    this.dirty = false
    const dpr = globalThis.devicePixelRatio || 1
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) Object.assign(c, { width: Math.round(w * dpr), height: Math.round(h * dpr) })
    pen.setTransform(dpr, 0, 0, dpr, 0, 0)
    pen.clearRect(0, 0, w, h)

    const s = this.samples
    // Faint lines to read the moves against.
    pen.strokeStyle = 'rgba(27,15,20,0.13)'
    pen.lineWidth = 1
    pen.setLineDash([3, 4])
    for (const f of [0.25, 0.5, 0.75]) { pen.beginPath(); pen.moveTo(0, h * f); pen.lineTo(w, h * f); pen.stroke() }
    pen.setLineDash([])
    if (!s.length) return

    // The window fills from the left, then scrolls.
    const t1 = Math.max(s[0][0] + WINDOW, s[s.length - 1][0]), t0 = t1 - WINDOW
    let lo = Infinity, hi = -Infinity
    for (const [t, p] of s) if (t >= t0 - CANDLE) { lo = Math.min(lo, p); hi = Math.max(hi, p) }
    const least = hi * 1e-5
    if (hi - lo < least) { const mid = (hi + lo) / 2; lo = mid - least / 2; hi = mid + least / 2 }
    const pad = (hi - lo) * 0.14, top = 4, room = h - 8
    const X = (t: number) => 3 + ((t - t0) / WINDOW) * (w - 10)
    const Y = (p: number) => top + ((hi + pad - p) / (hi - lo + pad * 2)) * room
    const last = s[s.length - 1][1], up = last >= this.start, color = up ? UP : DOWN

    // Where the match began, so you can see whether the coin is up or down since.
    const y0 = Y(this.start)
    if (y0 > 0 && y0 < h) {
      pen.strokeStyle = 'rgba(27,15,20,0.45)'
      pen.setLineDash([5, 4])
      pen.beginPath(); pen.moveTo(0, y0); pen.lineTo(w, y0); pen.stroke()
      pen.setLineDash([])
    }

    pen.lineJoin = 'round'
    pen.lineCap = 'round'
    if (look.kind === 'line') {
      const shown = s.filter(([t]) => t >= t0 - 1e-6)
      if (!shown.length) return
      const trace = () => { pen.beginPath(); shown.forEach(([t, p], i) => (i ? pen.lineTo(X(t), Y(p)) : pen.moveTo(X(t), Y(p)))) }
      const xEnd = X(shown[shown.length - 1][0])
      trace()
      pen.lineTo(xEnd, h)
      pen.lineTo(X(shown[0][0]), h)
      pen.closePath()
      pen.globalAlpha = 0.2
      pen.fillStyle = color
      pen.fill()
      pen.globalAlpha = 1
      trace()
      pen.strokeStyle = INK
      pen.lineWidth = 2.2
      pen.stroke()
      pen.beginPath()
      pen.arc(xEnd, Y(last), 4, 0, Math.PI * 2)
      pen.fillStyle = color
      pen.fill()
      pen.lineWidth = 1.5
      pen.stroke()
      return
    }

    const width = Math.max(2, ((w - 10) / CANDLES) * 0.62)
    for (const k of candles(s)) {
      if (k.t + CANDLE < t0) continue
      const x = X(k.t + CANDLE / 2), fill = k.close >= k.open ? UP : DOWN
      if (look.kind === 'candles') {
        pen.strokeStyle = INK
        pen.lineWidth = 1.2
        pen.beginPath(); pen.moveTo(x, Y(k.high)); pen.lineTo(x, Y(k.low)); pen.stroke()
        const yA = Y(Math.max(k.open, k.close)), tall = Math.max(1.5, Y(Math.min(k.open, k.close)) - yA)
        pen.fillStyle = fill
        pen.fillRect(x - width / 2, yA, width, tall)
        pen.strokeRect(x - width / 2, yA, width, tall)
      } else {
        pen.strokeStyle = fill
        pen.lineWidth = 2
        pen.beginPath()
        pen.moveTo(x, Y(k.high)); pen.lineTo(x, Y(k.low))
        pen.moveTo(x - width / 2, Y(k.open)); pen.lineTo(x, Y(k.open))
        pen.moveTo(x, Y(k.close)); pen.lineTo(x + width / 2, Y(k.close))
        pen.stroke()
      }
    }
  }
}
