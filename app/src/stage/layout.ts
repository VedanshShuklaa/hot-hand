/** Where everything goes for a given screen size. The page and the drawing both read from here. */

export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export type Spot = readonly [number, number]

export interface Layout {
  w: number; h: number; wide: boolean
  /** Size multiplier for lines, lettering and effects. 1 on a 1280 by 720 screen or a 390 wide phone. */
  s: number
  chart: Box
  card: Size; hand: readonly Spot[]
  mini: Size; rival: readonly Spot[]
  draft: Size & { at: readonly Spot[] }
  /** A locked card, waiting on the chart for the bell. */
  down: Size
  /** The burning match that shows how long is left. */
  timer: { x0: number; x1: number; y: number }
  /** Where the table starts. */
  table: number
  devil: { x: number; y: number; scale: number }
  title: Box; rivalMoney: Box; myMoney: Box; hint: Box
  /** The Stay button, beside the help line. */
  stay: Box
  /** The small panel with the coin's real price. */
  ticker: Box
}

const CARD = 1.38, MINI = 1.3
const row = (cx: number, y: number, w: number, gap: number): Spot[] => [-1, 0, 1].map(i => [cx + i * (w + gap), y] as const)

/** Top of the devil's eyes above his base when he leans in, and the tip of his horns, at size 1. */
const EYES = 212 * 1.07, HORNS = 490 * 1.07

export function layout(w: number, h: number): Layout {
  // A page that opens out of sight may say it has no size at all.
  w = Math.max(w, 240)
  h = Math.max(h, 200)
  // Computers, and phones lying on their side.
  return w > h * 1.15 && (w >= 900 || h < 560) ? wide(w, h) : tall(w, h)
}

function wide(w: number, h: number): Layout {
  const s = Math.min(Math.max(Math.min(w / 1280, h / 720), 0.5), 2), cx = w / 2, edge = 28 * s
  const card = { w: 150 * s, h: 150 * CARD * s }, mini = { w: 62 * s, h: 62 * MINI * s }
  // The table stands a little higher than the cards need, to make room for the price panel beside them.
  const table = h - card.h - 58 * s, timer = { x0: cx - 330 * s, x1: cx + 330 * s, y: table - 10 * s }
  const chart = { x: edge, y: 112 * s, w: w - edge * 2, h: timer.y - 22 * s - 112 * s }
  const side = cx + card.w * 1.5 + 34 * s, pick = 172 * s, across = w - side - edge
  // Beside your cards: the hint with Stay on one row, and the price panel filling the rest of the corner.
  const line = { y: table + 10 * s, h: 72 * s }, below = line.y + line.h + 10 * s
  const ticker = { x: side, y: below, w: across, h: h - 12 * s - below }
  return {
    w, h, wide: true, s, chart, card, mini, table, timer,
    down: { w: 84 * s, h: 84 * CARD * s },
    hand: row(cx, h - card.h / 2 - 10 * s, card.w, 12 * s),
    rival: row(cx, 10 * s + mini.h / 2, mini.w, 8 * s),
    // Two plain cards on one side of the devil's face, and his own on the other.
    draft: { w: pick, h: pick * CARD, at: [-468, -282, 336].map(x => [cx + x * s, chart.y + chart.h * 0.45] as const) },
    devil: { x: cx, y: table - 8 * s, scale: s },
    title: { x: w - edge - 250 * s, y: 10 * s, w: 250 * s, h: 92 * s },
    rivalMoney: { x: edge, y: 10 * s, w: 250 * s, h: 92 * s },
    myMoney: { x: edge, y: h - 152 * s, w: 290 * s, h: 140 * s },
    hint: { x: side, y: line.y, w: across - 146 * s, h: line.h },
    stay: { x: w - edge - 132 * s, y: line.y + (line.h - 48 * s) / 2, w: 132 * s, h: 48 * s },
    ticker,
  }
}

function tall(w: number, h: number): Layout {
  const s = Math.min(Math.max(Math.min(w / 390, h / 780), 0.85), 2), cx = w / 2, edge = 14 * s
  const cw = Math.min(118 * s, (w - edge * 2 - 16 * s) / 3), card = { w: cw, h: cw * CARD }, mini = { w: 56 * s, h: 56 * MINI * s }
  // Your help line and money lie on the table above your cards, so the devil never shows behind the words.
  const myMoney = { x: edge, y: h - card.h - 62 * s, w: w - edge * 2, h: 42 * s }
  const hint = { x: edge, y: myMoney.y - 38 * s, w: w - edge * 2 - 96 * s, h: 36 * s }, stay = { x: w - edge - 88 * s, y: hint.y, w: 88 * s, h: 36 * s }
  const table = hint.y - 7 * s, timer = { x0: edge + 26 * s, x1: w - edge, y: table - 10 * s }
  const chart = { x: 8 * s, y: 132 * s, w: w - 16 * s, h: timer.y - 16 * s - 132 * s }
  const devil = { x: cx, y: table - 8 * s, scale: Math.min(0.8 * s, (table - 136 * s) / HORNS) }
  return {
    w, h, wide: false, s, chart, card, mini, table, timer, hint, stay, myMoney,
    down: { w: 62 * s, h: 62 * CARD * s },
    hand: row(cx, h - card.h / 2 - 8 * s, card.w, 8 * s),
    rival: row(w - edge - mini.w * 1.5 - 6 * s, 50 * s + mini.h / 2, mini.w, 6 * s),
    // Above his eyes, so he watches you choose.
    draft: { w: card.w, h: card.h, at: row(cx, devil.y - EYES * devil.scale - card.h / 2 - 5 * s, card.w, 8 * s) },
    devil,
    title: { x: edge, y: 8 * s, w: w - edge * 2, h: 36 * s },
    rivalMoney: { x: edge, y: 50 * s, w: w - edge * 2 - mini.w * 3 - 24 * s, h: 74 * s },
    // In the top corner of the chart, under your rival's cards.
    ticker: { x: w - edge - 124 * s, y: chart.y + 4 * s, w: 124 * s, h: 112 * s },
  }
}

/** Where on the screen a moment of the round is, from 0 to 1. The line keeps a little room on both sides. */
export const chartX = ({ chart }: Layout, at: number) => chart.x + chart.w * (0.012 + 0.976 * at)

/** Where your locked card and your rival's wait: on the bell the line is running towards, below and above it. */
export function waiting(l: Layout, at: number): [Spot, Spot] {
  const { chart, down, s } = l, x = chartX(l, at)
  return [[x, chart.y + chart.h - down.h / 2 - 7 * s], [x, chart.y + down.h / 2 + 7 * s]]
}
