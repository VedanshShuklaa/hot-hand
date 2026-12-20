/**
 * Hands. Each one is a small skeleton (a palm, three fingers and a thumb) drawn as fat inked
 * lines, so poses are a few numbers and any pose can melt into any other.
 *
 * Space: the wrist is at 0,0 and fingers point up. A palm is about 100 wide.
 */
import { C, halftone, inked, inside, mixP, path, smooth, type G, type P } from './ink'

export interface Pose {
  palm: readonly P[]
  fingers: readonly (readonly [P, P, P])[]
  thumb: readonly [P, P, P]
  /** Folded over the palm, so the line at the knuckle stays. */
  curled: readonly boolean[]
  thumbCurled?: boolean
  /** Back of the hand: gloves get their three seams. */
  back?: boolean
}

export interface Look { base: string; shade: string; light: string; radius: number; claw?: boolean; cuff: string; cuffShade: string; sleeve?: string }

export const GLOVES = {
  you: { base: C.mustard, shade: C.mustardDeep, light: C.mustardLight, radius: 20, cuff: C.mustard, cuffShade: C.mustardDeep },
  rival: { base: C.cream, shade: C.creamDeep, light: C.creamLight, radius: 20, cuff: C.cream, cuffShade: C.creamDeep },
  devil: { base: C.red, shade: C.redDeep, light: C.redLight, radius: 14, claw: true, cuff: C.creamLight, cuffShade: C.creamDeep, sleeve: '#2a141b' },
} satisfies Record<string, Look>

const PALM: readonly P[] = [[-42, -8], [-52, -48], [-47, -88], [0, -99], [47, -88], [51, -48], [41, -8], [0, 2]]

export const POSES = {
  open: {
    palm: PALM, back: true, curled: [false, false, false],
    fingers: [[[-30, -82], [-42, -130], [-52, -170]], [[2, -88], [3, -140], [4, -186]], [[34, -80], [49, -124], [62, -160]]],
    thumb: [[-38, -38], [-80, -62], [-102, -100]],
  },
  stop: {
    palm: PALM, curled: [false, false, false],
    fingers: [[[-31, -82], [-35, -132], [-38, -172]], [[2, -88], [2, -140], [2, -186]], [[34, -80], [40, -128], [44, -164]]],
    thumb: [[-38, -36], [-78, -56], [-102, -90]],
  },
  fist: {
    palm: [[-44, -8], [-54, -46], [-50, -86], [0, -94], [50, -86], [53, -46], [43, -8], [0, 2]], curled: [true, true, true], thumbCurled: true,
    fingers: [[[-35, -96], [-37, -78], [-36, -58]], [[0, -102], [0, -82], [0, -60]], [[35, -96], [37, -78], [36, -58]]],
    thumb: [[-46, -30], [-18, -42], [22, -40]],
  },
  point: {
    palm: PALM, curled: [false, true, true], thumbCurled: true,
    fingers: [[[-30, -82], [-32, -136], [-33, -190]], [[4, -98], [5, -80], [4, -60]], [[38, -92], [39, -76], [37, -58]]],
    thumb: [[-42, -32], [-18, -48], [16, -46]],
  },
  pinch: {
    palm: PALM, curled: [false, false, false],
    fingers: [[[-28, -82], [-34, -134], [-70, -160]], [[4, -88], [14, -138], [4, -180]], [[34, -80], [54, -124], [56, -162]]],
    thumb: [[-40, -36], [-90, -58], [-100, -108]],
  },
  cup: {
    palm: [[-58, -6], [-36, -32], [20, -34], [58, -22], [66, 12], [36, 34], [-18, 34], [-52, 18]], curled: [false, false, false],
    fingers: [[[-40, -4], [-92, -8], [-124, -42]], [[-38, 10], [-94, 16], [-132, -10]], [[-28, 22], [-76, 36], [-112, 18]]],
    thumb: [[26, -18], [14, -58], [-16, -82]],
  },
  grab: {
    palm: PALM, back: true, curled: [false, false, false],
    fingers: [[[-30, -82], [-48, -124], [-34, -156]], [[2, -88], [2, -138], [4, -168]], [[34, -80], [56, -118], [46, -150]]],
    thumb: [[-38, -36], [-76, -70], [-70, -112]],
  },
  /** Thumb and middle finger pressed together, about to snap. */
  snap: {
    palm: PALM, curled: [false, false, false],
    fingers: [[[-30, -82], [-46, -136], [-42, -184]], [[2, -88], [-10, -130], [-48, -126]], [[34, -80], [54, -120], [58, -158]]],
    thumb: [[-38, -34], [-74, -66], [-62, -112]],
  },
  /** The snap ends in devil horns. */
  snapped: {
    palm: PALM, curled: [false, true, false],
    fingers: [[[-30, -82], [-44, -134], [-48, -184]], [[4, -98], [6, -78], [4, -56]], [[34, -80], [52, -124], [60, -168]]],
    thumb: [[-38, -34], [-78, -56], [-98, -96]],
  },
} as const satisfies Record<string, Pose>

export type PoseName = keyof typeof POSES

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a
  if (t >= 1) return b
  const near = t < 0.5 ? a : b
  const three = (p: readonly [P, P, P], q: readonly [P, P, P]) => [mixP(p[0], q[0], t), mixP(p[1], q[1], t), mixP(p[2], q[2], t)] as const
  return {
    ...near,
    palm: a.palm.map((p, i) => mixP(p, b.palm[i], t)),
    fingers: a.fingers.map((f, i) => three(f, b.fingers[i])),
    thumb: three(a.thumb, b.thumb),
  }
}

type Limb = readonly [P, P, P]
const shift = (l: Limb, x: number, y: number) => l.map(([a, b]) => [a + x, b + y] as P) as unknown as Limb

/** Gloves bend like noodles, claws bend at the joint. */
function bone([a, b, c]: Limb, claw?: boolean) {
  if (claw) return path([a, b, c])
  const p = new Path2D()
  p.moveTo(...a)
  p.quadraticCurveTo(2 * b[0] - (a[0] + c[0]) / 2, 2 * b[1] - (a[1] + c[1]) / 2, ...c)
  return p
}

function stroke(g: G, shape: Path2D, colour: string, width: number) {
  g.strokeStyle = colour
  g.lineWidth = width
  g.stroke(shape)
}

function nail(g: G, [, b, c]: Limb, r: number) {
  const a = Math.atan2(c[1] - b[1], c[0] - b[0]), at = (along: number, side: number): P => [c[0] + Math.cos(a) * along - Math.sin(a) * side, c[1] + Math.sin(a) * along + Math.cos(a) * side]
  g.fillStyle = C.ink
  g.fill(smooth([at(-r * 0.5, -r * 1.02), at(r * 1.1, -r * 0.72), at(r * 2.7, 0), at(r * 1.1, r * 0.8), at(-r * 0.5, r * 1.02)], 0.9))
  stroke(g, path([at(r * 0.1, -r * 0.42), at(r * 1.2, -r * 0.3)]), '#8d5b62', r * 0.2)
}

/** Everything except the given shape, so lines can stop where a finger grows out of the palm. */
function outside(shape: Path2D) {
  const p = new Path2D()
  p.rect(-2000, -2000, 4000, 4000)
  p.addPath(shape)
  return p
}

function limb(g: G, l: Limb, look: Look, line: number, curled: boolean, palm: Path2D) {
  const r = look.radius, shape = bone(l, look.claw), thin = look.claw ? 0.82 : 1
  const tip: Limb = [mixP(l[0], l[1], 0.5), l[1], l[2]]
  g.lineCap = g.lineJoin = 'round'
  g.save()
  if (!curled) g.clip(outside(palm), 'evenodd')
  for (const [x, y] of [[0, 0], [line * 0.28, line * 0.42]]) stroke(g, bone(shift(l, x, y), look.claw), C.ink, (r * thin + line) * 2)
  if (look.claw) stroke(g, path([l[0], l[1]]), C.ink, (r + line) * 2)
  g.restore()
  if (look.claw) nail(g, l, r * thin)
  stroke(g, shape, look.base, r * thin * 2)
  if (look.claw) stroke(g, path([l[0], l[1]]), look.base, r * 2)
  const shaded = look.claw && curled ? l : tip
  stroke(g, bone(shift(shaded, r * 0.4, r * 0.26), look.claw), look.shade, r * 0.76)
  stroke(g, bone(shift(shaded, -r * 0.4, -r * 0.2), look.claw), look.light, r * 0.3)
  if (curled && look.claw) stroke(g, path([[l[0][0] - r * 0.4, l[0][1] + r * 0.2], [l[0][0] + r * 0.4, l[0][1] + r * 0.2]]), look.shade, r * 0.3)
}

export interface HandOptions {
  line?: number
  /** Drawn after the fingers and before the thumb, so the hand grips it. */
  held?: () => void
  cuff?: boolean
}

export function drawHand(g: G, pose: Pose, look: Look, { line = 6, held, cuff = true }: HandOptions = {}) {
  g.save()
  g.lineJoin = g.lineCap = 'round'
  if (cuff) drawCuff(g, look, line)
  const palm = smooth(pose.palm, 0.62), centre = pose.palm.reduce<P>((a, p) => [a[0] + p[0] / pose.palm.length, a[1] + p[1] / pose.palm.length], [0, 0])
  inked(g, palm, look.base, line)
  inside(g, palm, () => {
    halftone(g, look.shade, centre[0] - 70, centre[1] - 70, 150, 150, Math.PI * 1.22, 8, 1.15, -0.5)
    stroke(g, path([[centre[0] - 34, centre[1] + 20], [centre[0] - 40, centre[1] - 22]]), look.light, 8)
  })
  // Lines run a little way into the palm, like a crease.
  const crease = smooth(pose.palm.map(p => mixP(p, centre, 0.16)), 0.62)
  pose.fingers.forEach((f, i) => limb(g, f, look, line, pose.curled[i], crease))
  if (pose.back && !look.claw) for (const x of [-18, 1, 20]) stroke(g, path([[x, -58], [x * 0.94, -34]]), C.ink, line * 0.75)
  held?.()
  limb(g, pose.thumb, look, line, !!pose.thumbCurled, smooth(pose.palm.map(p => mixP(p, centre, 0.3)), 0.62))
  g.restore()
}

/** A rolled glove cuff, or a shirt cuff with a gold link and a sleeve. */
function drawCuff(g: G, look: Look, line: number) {
  if (look.sleeve) {
    inked(g, smooth([[-54, 30], [-60, 96], [-66, 210], [-72, 560], [72, 560], [66, 210], [60, 96], [54, 30]], 0.4), look.sleeve, line)
    inked(g, smooth([[-46, -6], [-52, 24], [-52, 50], [0, 58], [52, 50], [52, 24], [46, -6], [0, -2]], 0.5), look.cuff, line)
    const link = new Path2D()
    link.arc(26, 30, 9, 0, Math.PI * 2)
    inked(g, link, C.mustard, line * 0.6)
    return
  }
  const roll = smooth([[-50, 0], [-56, 16], [-48, 32], [0, 38], [48, 32], [56, 16], [50, 0], [0, 6]], 0.8)
  inked(g, roll, look.cuff, line)
  inside(g, roll, () => stroke(g, path([[-40, 30], [44, 28]]), look.cuffShade, 12))
}
