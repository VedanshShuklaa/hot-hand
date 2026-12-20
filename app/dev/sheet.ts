/** Every drawing on one page, for judging the art without playing. Open /dev/sheet.html?view=hands|cards|minis */
import { drawBack, drawCard } from '../src/art/cards'
import { GLOVES, POSES, drawHand, type PoseName } from '../src/art/hand'
import { LIT, SHADOW, drawDevil, type Mouth } from '../src/art/devil'
import { C, makeCanvas } from '../src/art/ink'
import { fontsReady } from '../src/fonts'
import { Card } from '../src/rules'

const view = new URLSearchParams(location.search).get('view') ?? 'cards'
await fontsReady()
const all = Object.values(Card).filter((c): c is Card => typeof c === 'number' && c !== Card.None)
const add = (w: number, h: number) => { const [c, g] = makeCanvas(w, h); document.body.append(c); return g }

if (view === 'hands') {
  const names = Object.keys(POSES) as PoseName[], g = add(names.length * 260, 3 * 360)
  g.fillStyle = C.teal
  g.fillRect(0, 0, 9999, 9999)
  Object.values(GLOVES).forEach((look, row) => names.forEach((name, i) => {
    g.save()
    g.translate(i * 260 + 130, row * 360 + 270)
    drawHand(g, POSES[name], look)
    g.restore()
    g.fillStyle = C.cream
    g.font = '600 20px "Barlow Condensed"'
    g.fillText(name, i * 260 + 12, row * 360 + 26)
  }))
}
if (view === 'cards') {
  const w = 270, h = 372, g = add(6 * (w + 24) + 24, 2 * (h + 24) + 24)
  g.fillStyle = C.teal
  g.fillRect(0, 0, 9999, 9999)
  ;[...all.map(c => drawCard(c, w, h)), drawBack(w, h)].forEach((c, i) => g.drawImage(c, 24 + (i % 6) * (w + 24), 24 + Math.floor(i / 6) * (h + 24)))
}
if (view === 'minis') {
  const g = add(1100, 380)
  g.fillStyle = C.teal
  g.fillRect(0, 0, 9999, 9999)
  all.forEach((c, i) => {
    g.drawImage(drawCard(c, 92, 120, { mini: true }), 16 + i * 106, 16)
    g.drawImage(drawCard(c, 104, 143), 16 + (i % 10) * 108, 180)
  })
}
if (view === 'devil') {
  const g = add(4 * 560, 2 * 700)
  ;[SHADOW, LIT].forEach((skin, row) => (['grin', 'smirk', 'laugh', 'grit'] as Mouth[]).forEach((mood, i) => {
    g.save()
    g.beginPath()
    g.rect(i * 560, row * 700, 560, 700)
    g.clip()
    g.fillStyle = row ? '#d3261d' : C.teal
    g.fillRect(i * 560, row * 700, 560, 700)
    g.translate(i * 560 + 280, row * 700 + 500)
    drawDevil(g, skin, mood, row === 1 && i > 1)
    g.restore()
  }))
}
document.title = 'ready'
