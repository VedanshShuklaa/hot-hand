import { fontsReady } from './fonts'
import { COINS, RANDOM_COIN } from './match/coins'
import { PracticeTable } from './match/practice'
import { Recording, type Feed } from './match/prices'
import recorded from './match/recorded.json'
import type { Table } from './match/table'
import { Sound } from './sound'
import { Director } from './stage/director'
import { Stage } from './stage/stage'
import { Flow, type Net, type Page } from './ui/flow'
import { Hud, type Sheet } from './ui/hud'

const recording = (): Feed => new Recording(recorded.windows, recorded.hz, 10_000, Math.floor(Math.random() * recorded.windows.length))

/** True in the single-file build, which has to work where the network and code generation are blocked. */
const ALONE = import.meta.env.MODE === 'page'
/** How long practice waits for a live price before it plays a recorded one, in milliseconds. */
const PRICE_PATIENCE = 3000

/** Solana, the rollup and the wallets. Loaded only when needed, so the single-file build leaves them out. */
async function reach(): Promise<Net | null> {
  const [net, wallets] = await Promise.all([import('./chain/net'), import('./chain/wallet')])
  const { lobby, solana } = await net.openLobby()
  // On your own machine a wallet with play money stands in for a real one.
  const test = net.LOCAL ? [{ name: 'Test wallet', connect: () => wallets.throwaway(solana, sessionStorage) }] : null
  return { lobby, wallets: () => test ?? wallets.installed(), explorer: net.explorer }
}

async function main() {
  if (ALONE) await import('pixi.js/unsafe-eval')
  const hud = new Hud(document.body), stage = new Stage(), sound = new Sound()
  hud.showPlaying(false)
  hud.showSheet(null)
  // Adding ?recorded to the address plays recorded prices, for a demo without a network.
  const offline = ALONE || new URLSearchParams(location.search).has('recorded')
  // Wallets announce themselves when asked, and the sooner they are asked the sooner they are there.
  if (!offline) void import('./chain/wallet').then(w => w.installed())

  /** Practice on the live price of a coin, or on recorded SOL prices when there is none. */
  const practiceTable = async (coin: number): Promise<Table> => {
    const pick = coin === RANDOM_COIN ? Math.floor(Math.random() * COINS.length) : coin
    if (!offline) {
      const live = (await import('./chain/net')).feed(COINS[pick])
      if (await live.first(PRICE_PATIENCE)) return new PracticeTable(live, Math.random, COINS[pick])
    }
    return new PracticeTable(recording(), Math.random, COINS[0])
  }

  /** Sound may only start after a press, so every press wakes it. */
  const waking = (sheet: Sheet): Sheet => {
    const wrap = <T extends { press: () => void }>(b: T): T => ({ ...b, press: () => { sound.wake(); b.press() } })
    return {
      ...sheet,
      buttons: sheet.buttons?.map(wrap),
      lists: sheet.lists?.map(l => ({ ...l, rows: l.rows.map(r => ({ ...r, button: wrap(r.button) })) })),
      slip: sheet.slip?.map(c => ({ ...c, choose: (i: number) => { sound.wake(); c.choose(i) } })),
    }
  }
  const page: Page = {
    show: sheet => hud.showSheet(sheet && waking(sheet)),
    play: table => { sound.play(); director.begin(table) },
    tuck: on => director.tuck(on),
    copy: text => navigator.clipboard.writeText(text).then(() => true, () => false),
    get address() { return location.href },
    goTo: address => history.replaceState(null, '', address),
  }
  const flow = new Flow(page, offline ? null : reach, practiceTable)
  const director = new Director(stage, hud, sound, result => flow.over(result))
  hud.sound.textContent = sound.muted ? 'Sound off' : 'Sound on'
  hud.sound.addEventListener('click', () => { sound.wake(); hud.sound.textContent = sound.toggle() ? 'Sound on' : 'Sound off' })

  await Promise.all([fontsReady(), stage.start(hud.root)])
  const fit = () => { stage.resize(innerWidth, innerHeight); director.build() }
  fit()
  let late = 0
  addEventListener('resize', () => { clearTimeout(late); late = window.setTimeout(fit, 120) })
  void flow.start()

  let before = performance.now(), paused = false
  const loop = (now: number) => {
    // Asked for first, so the next frame comes even if something in this one breaks.
    requestAnimationFrame(loop)
    const real = Math.min(0.25, (now - before) / 1000)
    before = now
    if (!paused) director.frame(real)
  }
  requestAnimationFrame(loop)

  if (import.meta.env.DEV) {
    // Lets the screenshot script move time by hand.
    const start = () => director.begin(new PracticeTable(recording()))
    Object.assign(window, { __ready: true, __hh: { stage, director, hud, sound, flow, start, pause: (on: boolean) => (paused = on), run: async (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) { director.frame(1 / 60); for (let i = 0; i < 12; i++) await null } } } })
  }
}

void main()
