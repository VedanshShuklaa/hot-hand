import { openScreen } from './fake-screen'
import { Keypair, PublicKey } from '@solana/web3.js'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Choice } from '../src/bot'
import { LiveTable } from '../src/chain/live'
import { COINS } from '../src/match/coins'
import { PracticeTable } from '../src/match/practice'
import { Recording } from '../src/match/prices'
import recorded from '../src/match/recorded.json'
import { Rival } from '../src/match/rival'
import type { Table } from '../src/match/table'
import { Card, DOLLAR, Phase, RULES, canLock, type Rules } from '../src/rules'
import { Sound } from '../src/sound'
import { NAMES } from '../src/ui/words'
import { FakeRollup } from './fake-rollup'

const seeded = (n = 1) => () => { n = (n * 16807) % 2147483647; return n / 2147483647 }
const prices = (n = 0) => new Recording(recorded.windows, recorded.hz, 10_000, n)
const steady = { live: false, read: () => 5_600_000_000 }
/** One round of three short turns. */
const quick: Rules = { ...RULES, rounds: 1, turnSecs: 3 }

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

/** Which cards should lie in your hand: what you hold, without the one you locked. */
const held = ({ match: m, mine }: Table) => {
  const cards = [...m.players[0].hand]
  if (mine && cards.includes(mine.card)) cards.splice(cards.indexOf(mine.card), 1)
  return cards.map(card => NAMES[card])
}
/** A practice match on screen. The rival only does what the test says. */
function start({ rules = quick, rival = [] as (Choice | null)[], feed = steady as ConstructorParameters<typeof PracticeTable>[0], seed = 1, coin = COINS[0] } = {}) {
  const screen = openScreen(), table = new PracticeTable(feed, seeded(seed), coin, rules), plans = [...rival]
  let about = ''
  vi.spyOn(table['rival'], 'decide').mockImplementation(m => {
    const now = [m.round, m.turn, m.phase].join()
    if (now === about || !canLock(m, 1, table.now)) return null
    about = now
    return plans.shift() ?? null
  })
  screen.director.begin(table)
  const { director } = screen, down = (side: 0 | 1) => director['down'][side], hand = (side: 0 | 1) => director['hands'][side].map(v => NAMES[v.card])
  const turn = (n: number) => screen.until(() => table.match.phase === Phase.Turn && table.match.turn === n)
  return { ...screen, table, m: table.match, down, cards: hand, turn }
}
const just = (card: Card): Choice => ({ card, target: Card.None })

describe('cards you have locked', () => {
  test('your card turns its back and waits where the bell will ring', async () => {
    const s = start()
    await s.turn(0)
    await s.pass(0.5)
    expect(s.table.lock(Card.Sell)).toBe(false)
    s.pressable().find(e => e.getAttribute('aria-label').startsWith('Buy'))!.press()
    expect(s.table.mine).toEqual(just(Card.Buy))
    await s.pass(0.7)
    const view = s.down(0)!, { chart } = s.stage.l
    expect(s.hand()).toEqual(['Sell', 'Short'])
    expect(view.flip.x).toBeGreaterThan(0.95)
    expect(view.x.x).toBeCloseTo(s.director['chart'].x(1 / 4), 0)
    expect(view.y.x).toBeGreaterThan(chart.y + chart.h / 2)
  })
  test("your rival's card tells you nothing until the bell, even when the match knows it already", async () => {
    const s = start({ rival: [just(Card.Buy)], rules: { ...quick, turnSecs: 6 } })
    await s.turn(0)
    await s.until(() => s.m.players[1].locked)
    await s.pass(0.5)
    const view = s.down(1)!
    expect([view.card, view.y.x < s.stage.l.chart.y + s.stage.l.chart.h / 2]).toEqual([Card.None, true])
    expect(s.cards(1)).toEqual(['Sell', 'Buy', 'Short'])
    await s.until(() => s.m.players[1].shown === Card.Buy)
    await s.pass(0.5)
    expect(s.m.turn).toBe(0)
    expect([s.down(1), view.card]).toEqual([view, Card.None])
    await s.turn(1)
    expect(s.down(1)).toBeNull()
    expect(s.cards(1)).toEqual(['Sell', 'Short'])
  })
  test('at the bell both turn over together and hit the line as one', async () => {
    const landed: number[] = []
    const s = start({ rival: [just(Card.Buy)] })
    vi.spyOn(Sound.prototype, 'slap').mockImplementation(() => void landed.push(s.stage.time))
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.turn(1)
    const rang = s.stage.time
    expect(landed).toEqual([])
    await s.pass(1.2)
    expect(landed).toHaveLength(2)
    expect(landed[1] - landed[0]).toBeLessThan(0.3)
    expect(landed[0] - rang).toBeGreaterThan(0.25)
    expect(landed[1] - rang).toBeLessThan(1)
    expect(s.director['chart']['placed'].map(p => [p.who, p.card, p.at]).sort()).toEqual([])
    await s.pass(1)
    expect(s.director['chart']['placed'].map(p => [p.who, p.card, p.at]).sort()).toEqual([['rival', Card.Buy, 1 / 4], ['you', Card.Buy, 1 / 4]])
  })
  test('a card the rollup turned down comes back to your hand', async () => {
    const s = start()
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.pass(0.4)
    expect(s.hand()).toEqual(['Sell', 'Short'])
    s.table['chosen'][0] = null
    s.m.players[0].locked = false
    await s.pass(0.4)
    expect(s.down(0)).toBeNull()
    expect(s.hand()).toEqual(['Sell', 'Buy', 'Short'])
  })
  test('they stay where they are when the screen turns', async () => {
    const s = start({ rival: [just(Card.Buy)], rules: { ...quick, turnSecs: 8 } })
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.pass(0.2)
    s.m.bell += 5
    s.size(390, 780)
    await s.pass(0.1)
    expect([s.down(0)!.card, s.down(1)!.card]).toEqual([Card.Buy, Card.None])
    expect(s.hand()).toEqual(['Sell', 'Short'])
  })
})

describe('your hand', () => {
  test('moves to the left when the burning card is gone, so fire is always on the left', async () => {
    const s = start()
    await s.turn(1)
    await s.pass(0.2)
    expect(s.hand()).toEqual(['Buy', 'Short'])
    await s.pass(2)
    const [first, second] = s.director['hands'][0], { hand } = s.stage.l
    expect([first.x.x, second.x.x].map(Math.round)).toEqual([hand[0][0], hand[1][0]].map(Math.round))
    expect(first.burn).toBeGreaterThan(0.03)
    expect(second.burn).toBe(0)
  })
  test('nothing burns once you have locked a card', async () => {
    const s = start({ rules: { ...quick, turnSecs: 8 } })
    await s.turn(0)
    await s.pass(1)
    expect(s.director['hands'][0][0].burn).toBeGreaterThan(0.03)
    s.table.lock(Card.Buy)
    await s.pass(1.5)
    expect(s.director['hands'][0][0].burn).toBe(0)
  })
  test('the Stay button locks Stay, and the card on the left keeps burning', async () => {
    const s = start({ rules: { ...quick, turnSecs: 8 } })
    await s.turn(0)
    await s.pass(1)
    s.pressable().find(e => e.textContent === 'Stay')!.press()
    expect(s.table.mine).toEqual(just(Card.Stay))
    await s.pass(1.5)
    expect(s.hand()).toEqual(['Sell', 'Buy', 'Short'])
    expect(s.director['hands'][0][0].burn).toBeGreaterThan(0.03)
    expect(s.pressable().some(e => e.textContent === 'Stay')).toBe(false)
    await s.turn(1)
    await s.pass(2)
    expect(s.hand()).toEqual(['Buy', 'Short'])
  })
  test('a stolen card changes hands', async () => {
    const s = start({ rules: { ...quick, turnSecs: 5 }, rival: [{ card: Card.Steal, target: Card.Sell }] })
    s.m.players[1].hand = [Card.Buy, Card.Steal, Card.Shield]
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.turn(1)
    await s.pass(0.1)
    expect(s.cards(0)).toEqual(['Short'])
    await s.pass(2)
    expect([s.cards(0), s.cards(1)]).toEqual([['Short'], ['Buy', 'Shield', 'Sell']])
    expect(s.cards(1)).toEqual(s.m.players[1].hand.map(c => NAMES[c]))
  })
  test('a thief who comes too late gets nothing', async () => {
    const s = start({ rules: { ...quick, turnSecs: 5 }, rival: [{ card: Card.Steal, target: Card.Buy }] })
    s.m.players[1].hand = [Card.Buy, Card.Steal, Card.Shield]
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.turn(1)
    await s.pass(2.5)
    expect([s.cards(0), s.cards(1)]).toEqual([['Sell', 'Short'], ['Buy', 'Shield']])
  })
})

describe('the line', () => {
  test('gets to the bell exactly when it rings, without a jump, even when the bell rings early', async () => {
    const s = start({ rules: RULES, rival: [just(Card.Stay)] }), seen: number[] = []
    await s.turn(0)
    s.table.lock(Card.Stay)
    for (let i = 0; i < 1000 && s.m.turn < 1; i++) { await s.frame(); seen.push(s.director['at']) }
    const steps = seen.slice(1).map((at, i) => at - seen[i]), [before, after] = seen.slice(-2)
    expect(seen.length).toBeLessThan(60 * 4)
    expect(before).toBeGreaterThan(1 / 4 - 0.006)
    expect(after).toBeCloseTo(1 / 4, 3)
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...steps)).toBeLessThan(0.012)
  })
})

describe('picking a card', () => {
  const drafting = async (rival: (Choice | null)[] = []) => {
    const s = start({ rules: { ...RULES, turnSecs: 2, draftSecs: 8 }, rival: [null, null, null, ...rival] })
    await s.until(() => s.m.offer.length > 0)
    await s.pass(1)
    return s
  }
  const offers = (s: Awaited<ReturnType<typeof drafting>>) => s.pressable().map(e => e.getAttribute('aria-label').split('.')[0]).filter(t => t.startsWith('Pick'))

  test('the card you pick lies face down in your hand, and the others are gone', async () => {
    const s = await drafting()
    expect(offers(s)).toEqual(s.m.offer.map(c => `Pick ${NAMES[c]}`))
    s.pressable().find(e => e.getAttribute('aria-label').startsWith('Pick'))!.press()
    await s.pass(1)
    expect(offers(s)).toEqual([])
    expect([s.down(0)!.card, s.down(0)!.flip.x > 0.95]).toEqual([s.m.offer[0], true])
    expect(s.down(0)!.x.x).toBeCloseTo(s.stage.l.hand[0][0], 0)
  })
  test('the choices come back when the rollup turned your pick down', async () => {
    const s = await drafting()
    s.table.lock(s.m.offer[1])
    await s.pass(0.4)
    expect(offers(s)).toEqual([])
    s.table['chosen'][0] = null
    s.m.players[0].locked = false
    await s.pass(1)
    expect(offers(s)).toHaveLength(3)
  })
  test('a pact with the devil is a secret until both cards turn over', async () => {
    const s = await drafting([just(Card.Devil)]), shouted = vi.spyOn(s.stage.art, 'shout')
    await s.until(() => s.m.players[1].locked)
    await s.pass(0.5)
    expect(s.down(1)!.card).toBe(Card.None)
    expect(shouted).not.toHaveBeenCalled()
    await s.until(() => s.m.round === 1)
    await s.pass(0.7)
    expect(shouted.mock.calls.map(c => c[0])).toContain('Rival signed!')
  })
  test('in the next round everyone has the cards the match says, in that order', async () => {
    const s = await drafting([just(Card.Devil)])
    s.table.lock(s.m.offer[0])
    await s.until(() => s.m.phase === Phase.Turn && s.m.round === 1)
    for (const side of [0, 1] as const) expect(s.cards(side)).toEqual(s.m.players[side].hand.map(c => NAMES[c]))
  })
})

describe('words on the table', () => {
  test('everything names the coin you play for', async () => {
    const s = start({ coin: COINS[1] }), boxes = vi.spyOn(s.stage.art, 'matchbox')
    await s.turn(0)
    s.table.lock(Card.Buy)
    await s.turn(1)
    await s.pass(0.2)
    expect(boxes.mock.calls.map(c => c[1])).toContain('BTC moves 300 times faster')
    expect(s.hud['text'].get(s.hud['round'] as never)).toContain('BTC at 300x')
    expect(s.hud['text'].get(s.hud['purses'][0].split as never)).toBe('$50 in BTC, $50 cash')
  })
  test('a match that was called off has no winner and says so', async () => {
    const s = start()
    await s.turn(0)
    Object.assign(s.m, { phase: Phase.Over, end: 3, seq: s.m.seq + 1 })
    s.m.log.push({ kind: 9, who: 0, card: 0, amount: 0, taken: 0, index: s.m.index })
    await s.until(() => s.over.mock.calls.length > 0)
    expect(s.over).toHaveBeenCalledWith({ big: 'Called off', small: 'The price stopped coming in, so nobody wins.' })
  })
})

describe('changing the scene while things are still moving', () => {
  const play = (rules = quick) => start({ rules, feed: prices() })

  test('you can play again while the last match is still celebrating', async () => {
    const s = play()
    await s.until(() => s.over.mock.calls.length > 0)
    const next = new PracticeTable(prices(), seeded(2), COINS[0], quick)
    s.director.begin(next)
    await s.until(() => next.match.phase === Phase.Turn)
    await s.pass(1)
    expect(s.hand()).toEqual(held(next))
  })
  test('the result comes up even when the screen turns right after the end', async () => {
    const s = play()
    await s.until(() => s.m.phase === Phase.Over)
    await s.pass(0.3)
    s.size(390, 780)
    await s.pass(5)
    expect(s.over).toHaveBeenCalledTimes(1)
  })
  test('after the end, the big words come back however often the screen turns, and the result is told once', async () => {
    const s = play()
    await s.until(() => s.over.mock.calls.length > 0)
    await s.pass(3)
    for (const [w, h] of [[390, 780], [844, 390]]) {
      s.size(w, h)
      await s.pass(2)
      expect(s.stage.layer.shouts.children).toHaveLength(1)
    }
    expect(s.over).toHaveBeenCalledTimes(1)
  })
  test('the light comes back when the screen turns under the matchbox', async () => {
    const s = play()
    await s.until(() => s.stage.dark.target > 0)
    s.size(390, 780)
    await s.pass(2)
    expect(s.stage.dark.target).toBe(0)
  })
  test('whoever leads keeps the flame when the screen turns while it flies over', async () => {
    const s = play({ ...RULES, rounds: 1 })
    await s.turn(0)
    s.m.players[1].cash += 10 * DOLLAR
    await s.pass(1)
    s.m.players[0].cash += 90 * DOLLAR
    await s.pass(0.1)
    s.size(390, 780)
    await s.pass(1)
    expect(s.director['burningIcon']).toBe(0)
  })
  test('a page that was away for a while shows the match as it stands', async () => {
    const s = start({ feed: prices() })
    await s.turn(0)
    for (let i = 0; i < 100 && s.m.turn < 2; i++) s.table.tick(0.1)
    expect(s.m.turn).toBe(2)
    await s.pass(1)
    expect(s.hand()).toEqual(held(s.table))
    expect(s.director['at']).toBeGreaterThan(0.5)
  })
})

test('an animation that breaks is dropped and reported, and the match goes on', async () => {
  const s = start({ feed: prices() }), reported = vi.fn()
  vi.stubGlobal('reportError', reported)
  let drawn = 0
  void s.stage.run(1, () => { if (++drawn > 1) throw new Error('broken') })
  await s.until(() => s.over.mock.calls.length > 0)
  expect(reported).toHaveBeenCalledTimes(1)
  expect(reported).toHaveBeenCalledWith(new Error('broken'))
})

describe('playing carelessly', () => {
  const sizes = [[1280, 720], [390, 780], [844, 390], [820, 1180], [1920, 1080]] as const
  /** Once nothing has happened for a moment, the cards on the table are the cards you hold, in order. */
  const watch = (s: ReturnType<typeof openScreen>, table: () => Table) => {
    let seen = '', quiet = 0
    return () => {
      const { match: m, mine } = table(), now = [m.seq, mine?.card, m.players[0].locked].join()
      quiet = now === seen ? quiet + 1 / 60 : 0
      seen = now
      if (quiet > 2 && m.phase === Phase.Turn) expect(s.hand()).toEqual(held(table()))
    }
  }

  test.each([1, 2, 3, 4])('random presses, turns of the screen and new matches never break anything (%i)', async seed => {
    const rnd = seeded(seed * 7919), any = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]
    vi.spyOn(Math, 'random').mockImplementation(rnd)
    const s = openScreen()
    let table!: PracticeTable
    const sit = () => { table = new PracticeTable(prices(seed), rnd, any(COINS), { ...RULES, turnSecs: 4, draftSecs: 4 }); s.director.begin(table) }
    const check = watch(s, () => table)
    sit()
    for (let t = 0; t < 120; t += 1 / 60) {
      const dice = rnd()
      if (dice < 0.03) any(s.pressable())?.press()
      else if (dice < 0.033) { const [w, h] = any(sizes); s.size(w, h) }
      else if (dice < (table.match.phase === Phase.Over ? 0.045 : 0.0333)) sit()
      await s.frame()
      check()
    }
  }, 30_000)

  test.each([1, 2])('nor do they on the rollup, where every move takes a while and the line can drop (%i)', async seed => {
    let working = 0
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args) => { working++; try { return await digest(...args) } finally { working-- } })
    const settled = async () => { do await new Promise(setImmediate); while (working) }
    vi.useFakeTimers({ now: 1_797_000_000_300, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
    const rnd = seeded(seed * 104729), any = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)], market = prices(seed)
    vi.spyOn(Math, 'random').mockImplementation(rnd)
    const keys: [Keypair, Keypair] = [await Keypair.generate(), await Keypair.generate()], rollup = new FakeRollup(keys)
    const [page, theirs] = keys.map((key, me) => new LiveTable(rollup, new PublicKey(rollup.address), me as 0 | 1, key, rollup.feed)), mind = new Rival(1, rnd), s = openScreen(), check = watch(s, () => page)
    let begun = false
    void page.begun.then(() => { begun = true; s.director.begin(page) })
    for (let t = 0; t < 260 && !s.over.mock.calls.length; t += 1 / 60) {
      const dice = rnd(), choice = mind.decide(theirs.match, theirs.now)
      if (choice) theirs.lock(choice.card, choice.target)
      if (dice < 0.03) any(s.pressable())?.press()
      else if (dice < 0.032 && begun) { const [w, h] = any(sizes); s.size(w, h) }
      else if (dice < 0.0325) { rollup.cut = true; setTimeout(() => (rollup.cut = false), 3000 * rnd()) }
      rollup.price = market.read(t)
      await vi.advanceTimersByTimeAsync(1000 / 60)
      if (working) await settled()
      await s.frame()
      if (begun) check()
    }
    expect(s.over).toHaveBeenCalledTimes(1)
  }, 90_000)
})
