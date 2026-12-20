/** The whole game screen, with time in your hands. Nothing gets drawn, but every actor, animation and button is the real one. */
import { FakeElement } from './fake-browser'
import { vi } from 'vitest'
import { Sound } from '../src/sound'
import { Director } from '../src/stage/director'
import { Stage } from '../src/stage/stage'
import { Hud } from '../src/ui/hud'

export function openScreen(w = 1280, h = 720) {
  const hud = new Hud(new FakeElement() as never), stage = new Stage(), over = vi.fn()
  Object.assign(stage.app, { render() {}, renderer: { resolution: 1, resize() {}, texture: { initSource() {} } } })
  const director = new Director(stage, hud, new Sound(), over)
  const size = (w: number, h: number) => { stage.resize(w, h); director.build() }
  size(w, h)

  const hits = () => (hud.root as unknown as FakeElement).children.filter(e => e.className === 'hit')
  const frame = async () => { director.frame(1 / 60); for (let i = 0; i < 12; i++) await null }
  return {
    hud, stage, director, over, size, frame,
    async pass(seconds: number) { for (let t = 0; t < seconds; t += 1 / 60) await frame() },
    async until(happens: () => boolean, most = 200) {
      for (let t = 0; t < most && !happens(); t += 1 / 60) await frame()
      if (!happens()) throw new Error(`Still waiting after ${most} seconds`)
    },
    /** Everything on the table you could press right now. */
    pressable: () => [...hits(), hud.stay as unknown as FakeElement].filter(e => !e.hidden),
    /** The cards in your hand from left to right, by name, as a screen reader would read them out. */
    hand: () => hits().slice(6).filter(e => !e.hidden).map(e => e.getAttribute('aria-label').split('.')[0]),
  }
}
