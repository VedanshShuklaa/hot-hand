/**
 * The devil, in pieces. Each piece is a picture drawn once, so he can lean, look around, frown
 * and laugh every frame without redrawing anything.
 *
 * Space: 0,0 is the middle of his collar. His head is about 220 wide and his horns reach -470.
 */
import { C, flame, halftone, inked, inside, path, smooth, type G, type P } from './ink'

export interface Skin {
  face: string; faceShade: string; faceLight: string; horn: string; hornShade: string; hornLight: string
  suit: string; suitShade: string; lapel: string; shirt: string; shirtShade: string; tie: string; tieShade: string
  hair: string; teeth: string; teethShade: string; gold: string; mouth: string; line: string
}

/** In the light, full colour. */
export const LIT: Skin = {
  face: C.red, faceShade: C.redDeep, faceLight: C.redLight, horn: C.cream, hornShade: C.creamDeep, hornLight: C.creamLight,
  suit: '#2f1620', suitShade: '#1f0d14', lapel: '#54202b', shirt: C.creamLight, shirtShade: C.creamDeep, tie: C.mustard, tieShade: C.mustardDeep,
  hair: C.ink, teeth: C.creamLight, teethShade: C.creamDeep, gold: C.mustard, mouth: '#4a0c10', line: C.ink,
}

/** Sitting in the dark behind the chart: shape only. */
export const SHADOW: Skin = {
  face: '#0a5f63', faceShade: '#08535a', faceLight: '#0d6b6f', horn: '#0c676b', hornShade: '#09585d', hornLight: '#10757a',
  suit: '#07474d', suitShade: '#063f45', lapel: '#095359', shirt: '#0c666a', shirtShade: '#095a5f', tie: '#0d6d70', tieShade: '#0a5c60',
  hair: '#053a40', teeth: '#0e7276', teethShade: '#0a5f63', gold: '#0f7a7d', mouth: '#053a40', line: '#05383e',
}

export type Mouth = 'grin' | 'smirk' | 'laugh' | 'grit'
export interface Piece { x: number; y: number; w: number; h: number; draw: (g: G, s: Skin) => void }

const mirror = (pts: readonly P[]): P[] => [...pts, ...[...pts].reverse().filter(([x]) => x !== 0).map(([x, y]) => [-x, y] as P)]
const line = (g: G, colour: string, width: number, draw: (p: Path2D) => void) => {
  const p = new Path2D()
  draw(p)
  g.strokeStyle = colour
  g.lineWidth = width
  g.lineCap = g.lineJoin = 'round'
  g.stroke(p)
}

const HEAD = smooth(mirror([[0, -312], [58, -302], [100, -262], [113, -212], [112, -170], [100, -126], [80, -84], [50, -40], [20, -10], [0, -2]]), 0.62)

function horn(g: G, s: Skin, side: 1 | -1) {
  g.save()
  g.scale(side, 1)
  const shape = new Path2D()
  shape.moveTo(38, -300)
  shape.bezierCurveTo(60, -352, 150, -352, 128, -470)
  shape.bezierCurveTo(196, -398, 178, -300, 104, -254)
  shape.closePath()
  inked(g, shape, s.horn, 7, s.line)
  inside(g, shape, () => {
    g.fillStyle = s.hornShade
    g.fill(path([[128, -470], [196, -398], [178, -300], [104, -254], [130, -300], [152, -352], [150, -410]], true))
    halftone(g, s.hornShade, 40, -400, 130, 150, 0, 9, -0.2, 0.9)
    // Ridges follow the curl.
    for (const [x, y, r, a] of [[84, -302, 48, 0.5], [108, -322, 44, 0.36], [128, -346, 38, 0.2], [142, -374, 31, 0.04], [148, -402, 24, -0.12]] as const) {
      line(g, s.line, 5, p => p.ellipse(x, y, r, r * 0.34, a, 0.35, 2.5))
    }
    line(g, s.hornLight, 6, p => { p.moveTo(58, -306); p.bezierCurveTo(82, -346, 144, -356, 134, -436) })
  })
  g.restore()
}

function ear(g: G, s: Skin, side: 1 | -1) {
  g.save()
  g.scale(side, 1)
  const shape = new Path2D()
  shape.moveTo(96, -216)
  shape.bezierCurveTo(128, -250, 166, -262, 204, -278)
  shape.bezierCurveTo(196, -216, 168, -160, 100, -146)
  shape.closePath()
  inked(g, shape, side > 0 ? s.faceShade : s.face, 7, s.line)
  const inner = new Path2D()
  inner.moveTo(110, -206)
  inner.bezierCurveTo(136, -230, 160, -240, 184, -254)
  inner.bezierCurveTo(172, -212, 152, -180, 112, -168)
  inner.bezierCurveTo(130, -188, 128, -198, 110, -206)
  g.fillStyle = side > 0 ? s.mouth : s.faceShade
  g.fill(inner)
  g.restore()
  if (side < 0) {
    const ring = new Path2D()
    ring.ellipse(-122, -134, 10, 14, 0.2, 0, Math.PI * 2)
    for (const [c, w] of [[s.line, 13], [s.gold, 6]] as const) { g.strokeStyle = c; g.lineWidth = w; g.stroke(ring) }
  }
}

function head(g: G, s: Skin) {
  ear(g, s, -1)
  ear(g, s, 1)
  inked(g, HEAD, s.face, 7, s.line)
  inside(g, HEAD, () => {
    // Light comes from low on the left, where the fire is.
    g.fillStyle = s.faceShade
    g.fill(smooth([[40, -330], [140, -320], [150, -120], [60, -20], [6, 10], [34, -40], [62, -96], [70, -150], [84, -200], [74, -262]], 0.6))
    halftone(g, s.faceShade, -20, -320, 130, 320, 0, 10, -0.25, 1.25)
    halftone(g, s.faceShade, -120, -330, 240, 110, Math.PI * 0.5, 10, 1, -0.4)
    g.fillStyle = s.faceLight
    g.fill(smooth([[-66, -276], [-34, -294], [-22, -286], [-58, -262], [-74, -240]], 0.6))
    // Cheekbones and eye sockets.
    g.fill(smooth([[-98, -160], [-74, -150], [-58, -134], [-74, -138], [-94, -146]], 0.6))
    g.fillStyle = s.faceShade
    g.fill(smooth([[-100, -220], [-50, -206], [-14, -168], [-30, -146], [-70, -152], [-98, -176]], 0.6))
    g.fill(smooth([[-84, -122], [-66, -96], [-50, -70], [-56, -52], [-76, -84]], 0.6))
    g.globalAlpha = 0.55
    g.fillStyle = s.mouth
    g.fill(smooth([[100, -220], [50, -206], [14, -168], [30, -146], [70, -152], [98, -176]], 0.6))
    g.globalAlpha = 1
  })
  // Forehead creases.
  line(g, s.line, 5, p => { p.moveTo(-30, -252); p.quadraticCurveTo(0, -243, 32, -253) })
  line(g, s.line, 4, p => { p.moveTo(-18, -234); p.quadraticCurveTo(2, -227, 20, -235) })
}

function nose(g: G, s: Skin) {
  const shape = new Path2D()
  shape.moveTo(-15, -186)
  shape.bezierCurveTo(-14, -152, -30, -132, -31, -116)
  shape.bezierCurveTo(-31, -104, -18, -104, -12, -101)
  shape.bezierCurveTo(-6, -90, 8, -90, 13, -101)
  shape.bezierCurveTo(22, -104, 33, -105, 31, -117)
  shape.bezierCurveTo(28, -132, 14, -152, 15, -186)
  g.fillStyle = s.face
  g.fill(shape)
  inside(g, shape, () => {
    g.fillStyle = s.faceShade
    g.fill(path([[4, -190], [40, -190], [40, -80], [4, -86], [10, -112]], true))
    g.fillStyle = s.faceLight
    g.fill(smooth([[-6, -176], [0, -176], [-4, -140], [-12, -118], [-18, -120], [-9, -144]], 0.6))
  })
  line(g, s.line, 6, p => {
    p.moveTo(-16, -170)
    p.bezierCurveTo(-16, -148, -31, -132, -31, -116)
    p.bezierCurveTo(-31, -104, -18, -104, -12, -101)
    p.bezierCurveTo(-6, -90, 8, -90, 13, -101)
    p.bezierCurveTo(22, -104, 33, -105, 31, -117)
    p.bezierCurveTo(29, -126, 24, -134, 20, -142)
  })
}

/** The almond of the left eye. The right one is its mirror. */
export const EYE: readonly P[] = [[-92, -192], [-70, -196], [-38, -178], [-20, -158], [-42, -146], [-72, -152]]
const eyeShape = () => smooth(EYE, 0.7)

function eyes(g: G, s: Skin) {
  for (const side of [1, -1]) {
    g.save()
    g.scale(side, 1)
    const shape = eyeShape()
    inked(g, shape, C.mustard, 5, s.line)
    inside(g, shape, () => { g.fillStyle = C.mustardDeep; g.fill(path([[-100, -210], [-10, -190], [-10, -166], [-40, -182], [-70, -190], [-100, -186]], true)) })
    g.restore()
  }
}

function pupil(g: G) {
  g.fillStyle = C.ink
  g.beginPath()
  g.ellipse(0, 0, 8.5, 13, 0, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = C.creamLight
  g.beginPath()
  g.arc(-3, -5, 3, 0, Math.PI * 2)
  g.fill()
}

function lid(g: G, s: Skin) {
  const shape = eyeShape()
  inked(g, shape, s.faceShade, 5, s.line)
  line(g, s.line, 6, p => { p.moveTo(-92, -186); p.quadraticCurveTo(-52, -140, -20, -158) })
}

function brow(g: G, s: Skin) {
  const shape = new Path2D()
  shape.moveTo(-108, -226)
  shape.bezierCurveTo(-96, -232, -46, -224, -8, -186)
  shape.bezierCurveTo(-4, -176, -12, -170, -20, -174)
  shape.bezierCurveTo(-46, -194, -78, -206, -104, -208)
  shape.bezierCurveTo(-114, -208, -116, -222, -108, -226)
  g.fillStyle = s.hair
  g.fill(shape)
}

const teeth = (g: G, s: Skin, shape: Path2D, cut: (x: number) => readonly [P, P], gold = -26) => inside(g, shape, () => {
  g.fillStyle = s.teeth
  g.fillRect(-120, -140, 240, 160)
  g.fillStyle = s.gold
  g.fill(path([...cut(gold), ...([...cut(gold + 19)].reverse())], true))
  halftone(g, s.teethShade, 0, -120, 96, 100, 0, 8, -0.2, 1)
  for (let x = -83; x <= 90; x += 19) line(g, s.line, 4, p => { const [a, b] = cut(x); p.moveTo(...a); p.lineTo(...b) })
})

function mouth(kind: Mouth) {
  return (g: G, s: Skin) => {
    const shape = new Path2D()
    if (kind === 'grin') {
      shape.moveTo(-80, -100)
      shape.bezierCurveTo(-46, -80, 46, -80, 80, -100)
      shape.bezierCurveTo(70, -56, 34, -40, 0, -40)
      shape.bezierCurveTo(-34, -40, -70, -56, -80, -100)
      inked(g, shape, s.teeth, 6, s.line)
      teeth(g, s, shape, x => [[x, -110], [x * 0.82, -30]])
      line(g, s.line, 4, p => { p.moveTo(-74, -82); p.bezierCurveTo(-40, -60, 40, -60, 74, -82) })
    } else if (kind === 'smirk') {
      line(g, s.line, 7, p => { p.moveTo(-56, -72); p.bezierCurveTo(-20, -62, 34, -60, 72, -94) })
      line(g, s.line, 5, p => { p.moveTo(64, -102); p.quadraticCurveTo(80, -98, 82, -84) })
    } else if (kind === 'laugh') {
      // The jaw hangs below the head, so only its lower part is drawn.
      const jaw = smooth([[-92, -130], [92, -130], [86, -84], [58, -18], [24, 28], [0, 36], [-24, 28], [-58, -18], [-86, -84]], 0.6)
      g.save()
      g.beginPath()
      g.rect(-200, -96, 400, 300)
      g.clip()
      inked(g, jaw, s.face, 7, s.line)
      inside(g, jaw, () => { g.fillStyle = s.faceShade; g.fill(path([[50, -130], [110, -120], [70, 10], [0, 50], [26, 0]], true)) })
      g.restore()
      shape.moveTo(-84, -104)
      shape.bezierCurveTo(-44, -88, 44, -88, 84, -104)
      shape.bezierCurveTo(82, -40, 40, -14, 0, -14)
      shape.bezierCurveTo(-40, -14, -82, -40, -84, -104)
      inked(g, shape, s.mouth, 6, s.line)
      inside(g, shape, () => {
        g.fillStyle = s.faceLight
        g.beginPath()
        g.ellipse(4, -14, 42, 22, 0, 0, Math.PI * 2)
        g.fill()
      })
      const upper = new Path2D()
      upper.moveTo(-90, -116)
      upper.lineTo(90, -116)
      upper.lineTo(78, -80)
      upper.bezierCurveTo(40, -66, -40, -66, -78, -80)
      upper.closePath()
      inside(g, shape, () => { teeth(g, s, upper, x => [[x, -120], [x * 0.9, -60]]); line(g, s.line, 4, p => { p.moveTo(-80, -80); p.bezierCurveTo(-40, -66, 40, -66, 80, -80) }) })
    } else {
      shape.moveTo(-66, -82)
      shape.bezierCurveTo(-40, -100, 40, -100, 66, -82)
      shape.bezierCurveTo(72, -70, 66, -54, 56, -54)
      shape.bezierCurveTo(30, -64, -30, -64, -56, -54)
      shape.bezierCurveTo(-66, -54, -72, -70, -66, -82)
      inked(g, shape, s.teeth, 6, s.line)
      teeth(g, s, shape, x => [[x * 0.8, -110], [x * 0.8, -40]])
      line(g, s.line, 4, p => { p.moveTo(-68, -70); p.bezierCurveTo(-34, -82, 34, -82, 68, -70) })
    }
    if (kind !== 'grit') {
      // Smile creases.
      line(g, s.line, 5, p => { p.moveTo(-40, -118); p.bezierCurveTo(-64, -114, -88, -112, -92, -92) })
      line(g, s.line, 5, p => { p.moveTo(40, -118); p.bezierCurveTo(64, -114, 88, -112, 92, -92) })
    }
  }
}

function moustache(g: G, s: Skin) {
  g.fillStyle = s.hair
  for (const side of [1, -1]) {
    const shape = new Path2D()
    shape.moveTo(side * 3, -91)
    shape.bezierCurveTo(side * 26, -98, side * 52, -84, side * 84, -118)
    shape.bezierCurveTo(side * 70, -82, side * 34, -78, side * 3, -84)
    shape.closePath()
    g.fill(shape)
  }
}

function beard(g: G, s: Skin) {
  const shape = new Path2D()
  shape.moveTo(-26, -34)
  shape.bezierCurveTo(-12, -42, 12, -42, 26, -34)
  shape.bezierCurveTo(24, -8, 12, 22, -8, 52)
  shape.bezierCurveTo(-10, 24, -24, -4, -26, -34)
  inked(g, shape, s.hair, 3, s.line)
  line(g, s.faceShade, 3, p => { p.moveTo(-10, -28); p.quadraticCurveTo(-6, 0, -4, 26); p.moveTo(6, -28); p.quadraticCurveTo(6, -6, 0, 16) })
}

/** The match he chews on. It lights when someone signs. */
function chew(g: G, s: Skin) {
  line(g, s.line, 17, p => { p.moveTo(48, -62); p.lineTo(150, -84) })
  line(g, s.horn, 8, p => { p.moveTo(48, -62); p.lineTo(146, -83) })
  const tip = new Path2D()
  tip.ellipse(152, -85, 13, 9, -0.2, 0, Math.PI * 2)
  inked(g, tip, s.face, 4.5, s.line)
}

function body(g: G, s: Skin) {
  const coat = smooth([[-70, -22], [-132, 20], [-236, 62], [-286, 150], [-312, 330], [0, 350], [312, 330], [286, 150], [236, 62], [132, 20], [70, -22], [0, 10]], 0.55)
  inked(g, coat, s.suit, 8, s.line)
  inside(g, coat, () => {
    g.fillStyle = s.suitShade
    g.fill(smooth([[150, 0], [330, 60], [330, 360], [90, 360], [170, 200]], 0.5))
    halftone(g, s.suitShade, -10, 30, 230, 320, 0, 12, -0.3, 1.15)
    line(g, s.lapel, 4, p => { p.moveTo(-224, 90); p.quadraticCurveTo(-254, 190, -262, 330) })
  })
  const neck = path([[-48, -60], [48, -60], [60, 10], [0, 84], [-60, 10]], true)
  inked(g, neck, s.faceShade, 6, s.line)
  const shirt = path([[-62, 2], [0, 70], [62, 2], [78, 60], [40, 330], [-40, 330], [-78, 60]], true)
  inked(g, shirt, s.shirt, 5, s.line)
  // Tie with a pin.
  inked(g, path([[-17, 66], [17, 66], [12, 98], [-12, 98]], true), s.tie, 5, s.line)
  inked(g, path([[-12, 98], [12, 98], [30, 250], [0, 300], [-30, 250]], true), s.tie, 5, s.line)
  g.fillStyle = s.tieShade
  g.fill(path([[4, 100], [12, 98], [30, 250], [0, 300], [6, 200]], true))
  line(g, s.line, 9, p => { p.moveTo(-15, 150); p.lineTo(17, 146) })
  line(g, s.shirt, 4, p => { p.moveTo(-15, 150); p.lineTo(17, 146) })
  for (const side of [1, -1]) {
    g.save()
    g.scale(side, 1)
    inked(g, path([[0, 70], [62, -6], [84, 18], [36, 92]], true), s.shirt, 5, s.line)
    const lapel = path([[76, 4], [128, 30], [152, 92], [120, 100], [132, 122], [44, 330], [30, 330], [62, 110]], true)
    inked(g, lapel, s.lapel, 6, s.line)
    inside(g, lapel, () => halftone(g, s.suitShade, 20, 20, 140, 300, Math.PI * 0.35, 11, -0.2, 0.9))
    g.restore()
  }
  inked(g, path([[-206, 130], [-188, 108], [-174, 128], [-158, 112], [-150, 138]], true), s.tie, 5, s.line)
  line(g, s.line, 6, p => { p.moveTo(-214, 142); p.lineTo(-144, 138) })
}

/** How far his beard drops when he laughs. */
export const JAW_DROP = 36

const piece = (x: number, y: number, w: number, h: number, draw: Piece['draw']): Piece => ({ x, y, w, h, draw })

/** Where each piece sits, and how to draw it. Order is back to front. */
export const PIECES = {
  body: piece(-330, -80, 660, 450, body),
  horns: piece(-200, -490, 400, 260, (g, s) => { horn(g, s, -1); horn(g, s, 1) }),
  head: piece(-220, -330, 440, 350, head),
  eyes: piece(-110, -212, 220, 80, eyes),
  pupil: piece(-12, -16, 24, 32, pupil),
  lid: piece(-104, -210, 96, 74, lid),
  nose: piece(-44, -196, 88, 112, nose),
  brow: piece(-122, -238, 124, 72, brow),
  grin: piece(-104, -128, 208, 100, mouth('grin')),
  smirk: piece(-104, -128, 208, 100, mouth('smirk')),
  laugh: piece(-110, -134, 220, 184, mouth('laugh')),
  grit: piece(-104, -128, 208, 100, mouth('grit')),
  moustache: piece(-94, -126, 188, 56, moustache),
  beard: piece(-36, -52, 72, 112, beard),
  chew: piece(34, -108, 142, 64, chew),
} satisfies Record<string, Piece>
export type PieceName = keyof typeof PIECES

/** A still picture of him, for the art sheet and anywhere he doesn't move. */
export function drawDevil(g: G, s: Skin, mood: Mouth = 'grin', lit = false) {
  const order: PieceName[] = ['body', 'horns', 'head', 'eyes']
  for (const name of order) PIECES[name].draw(g, s)
  for (const x of [-52, 52]) { g.save(); g.translate(x, -168); pupil(g); g.restore() }
  nose(g, s)
  for (const side of [1, -1]) { g.save(); g.scale(side, 1); brow(g, s); g.restore() }
  PIECES[mood].draw(g, s)
  moustache(g, s)
  chew(g, s)
  if (lit) flame(g, 154, -84, 70, 0.2, 0, 5)
  g.translate(0, mood === 'laugh' ? JAW_DROP : 0)
  beard(g, s)
}
