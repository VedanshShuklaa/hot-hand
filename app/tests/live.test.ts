import { Keypair } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { LiveTable } from '../src/chain/live'
import { RANDOM_COIN } from '../src/match/coins'
import { Card, End, Ev, Phase, advance, type Match } from '../src/rules'
import { FakeRollup } from './fake-rollup'

// Hashing is real work that the clock of these tests doesn't wait for, so it is waited for here.
let working = 0
const digest = crypto.subtle.digest.bind(crypto.subtle)
crypto.subtle.digest = async (...args) => { working++; try { return await digest(...args) } finally { working-- } }
const settled = async () => { do await new Promise(setImmediate); while (working) }

beforeEach(() => void vi.useFakeTimers({ now: 1_797_000_000_300, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] }))
afterEach(() => void vi.useRealTimers())

const keys: [Keypair, Keypair] = [await Keypair.generate(), await Keypair.generate()]
const pass = async (seconds: number) => { await settled(); await vi.advanceTimersByTimeAsync(seconds * 1000); await settled() }

/** Both players' pages, right after the duel was accepted. */
function duel({ coin = 0, crank = true, pages: who = [0, 1] as (0 | 1)[] } = {}) {
  const rollup = new FakeRollup(keys, coin), open = (me: 0 | 1) => new LiveTable(rollup, rollup.address, me, keys[me], rollup.feed)
  if (!crank) rollup['wound'] = true
  const pages = who.map(open)
  /** Lets time pass, 20 looks a second, until this is so. */
  const run = async (until: (m: Match) => boolean, limit = 250, each?: () => void) => {
    for (let t = 0; t < limit && !until(pages[0].match); t += 1 / 20) { await pass(1 / 20); each?.() }
    return pages[0].match
  }
  const turn = (n: number) => run(m => m.phase === Phase.Turn && m.turn === n)
  return { rollup, pages, run, turn, open, sent: (what: string) => rollup.sent.filter(s => s.move.do === what) }
}

describe('a match on the rollup', () => {
  test('starts by itself once both pages are open', async () => {
    const { pages, run } = duel(), begun = vi.fn()
    void pages[0].begun.then(begun)
    expect(pages[0].match.phase).toBe(Phase.Wait)
    await run(m => m.phase !== Phase.Wait, 5)
    expect(pages[0].match.phase).toBe(Phase.Deal)
    await settled()
    expect(begun).toHaveBeenCalled()
  })
  test('a random coin is drawn first, and both pages learn which', async () => {
    const { pages, run, rollup } = duel({ coin: RANDOM_COIN })
    await run(m => m.phase !== Phase.Wait, 8)
    expect(rollup.table.coin).toBeLessThan(5)
    expect(pages.map(p => p.coin.symbol)).toEqual(Array(2).fill(['SOL', 'BTC', 'ETH', 'XRP', 'BNB'][rollup.table.coin]))
  })
  test('is called off when the rival never comes', async () => {
    const { pages: [mine], run } = duel({ pages: [0], crank: false })
    await run(m => m.phase === Phase.Over, 70)
    expect([mine.match.end, mine.match.winner]).toEqual([End.Void, -1])
  })
  test('plays to the end when nobody touches anything', async () => {
    const { pages, run, rollup } = duel(), start = rollup.now()
    await run(() => pages.every(p => p.match.phase === Phase.Over))
    expect(pages[0].match.end).toBe(End.Points)
    expect(pages[1].match).toEqual(pages[0].match)
    expect(rollup.now() - start).toBeLessThan(215)
  })
  test('goes on and goes home without a crank, because the pages do the work themselves', async () => {
    const { pages, run, rollup } = duel({ crank: false })
    await run(() => pages.every(p => p.match.phase === Phase.Over))
    expect(pages[0].match.end).toBe(End.Points)
    await pass(8)
    expect(rollup.home).toBe(true)
  })
  test('goes on when no news comes through, because the pages look for themselves', async () => {
    const { rollup, pages, run } = duel()
    rollup.mute = true
    await run(() => pages.every(p => p.match.phase === Phase.Over))
    expect(pages.map(p => p.match.phase)).toEqual([Phase.Over, Phase.Over])
  })
  test('does not flood the rollup', async () => {
    const { run, rollup } = duel()
    expect((await run(m => m.phase === Phase.Over)).phase).toBe(Phase.Over)
    expect(rollup.sent.length).toBeLessThan(90)
  })
  test('money moves with the live price in between', async () => {
    const { pages: [mine], turn, rollup } = duel()
    const m = await turn(0), before = m.index
    rollup.price *= 1.0005
    mine.tick()
    expect(mine.match.index).toBeGreaterThan(before * 1.09)
  })
  test('says when prices have stopped coming in', async () => {
    const { pages: [mine], turn, rollup } = duel()
    await turn(0)
    expect(mine.stopped).toBe(false)
    rollup.published = Math.floor(rollup.now())
    await pass(5)
    expect(mine.stopped).toBe(true)
  })
})

describe('locking a card', () => {
  test('it is yours at once, and the rollup only learns that you chose', async () => {
    const { pages: [mine, theirs], turn, run, rollup } = duel()
    await turn(0)
    expect(mine.lock(Card.Buy)).toBe(true)
    expect(mine.mine).toEqual({ card: Card.Buy, target: Card.None })
    expect(mine.lock(Card.Stay)).toBe(false)
    await run(() => theirs.match.players[0].locked, 1)
    expect(theirs.match.players[0]).toMatchObject({ locked: true, shown: Card.None, hand: [Card.Sell, Card.Buy, Card.Short] })
    expect(theirs.mine).toBeNull()
    expect(rollup.sent.some(s => s.move.do === 'show')).toBe(false)
    expect(mine.lag).toBeGreaterThan(110)
    expect(mine.lag).toBeLessThan(250)
  })
  test('both cards are shown as soon as both are down, and played at the same price', async () => {
    const { pages, turn, run } = duel()
    await turn(0)
    expect(pages[0].lock(Card.Buy)).toBe(true)
    await pass(1)
    expect(pages[1].lock(Card.Stay)).toBe(true)
    const m = await run(m => m.turn === 1, 5), plays = m.log.filter(e => e.kind === Ev.Play)
    expect(plays.map(e => [e.who, e.card])).toEqual([[0, Card.Buy], [1, Card.Stay]])
    expect(plays[0].index).toBe(plays[1].index)
    expect(pages.map(p => p.mine)).toEqual([null, null])
  })
  test('when the rival does not choose, your card is shown in the last second and not before', async () => {
    const { pages: [mine], turn, run, rollup, sent } = duel()
    const { bell } = await turn(1)
    expect(mine.lock(Card.Buy)).toBe(true)
    await run(() => rollup.now() > bell - 1.1)
    expect(sent('show')).toHaveLength(0)
    await run(m => m.turn === 2)
    expect(mine.match.log.some(e => e.kind === Ev.Play && e.card === Card.Buy)).toBe(true)
    expect(mine.match.log.filter(e => e.kind === Ev.Burn && e.who === 0)).toHaveLength(1) // the first turn's
  })
  test('a steal takes its target along', async () => {
    const { pages: [mine], turn, run, rollup } = duel()
    await turn(0)
    rollup.table.match.players[0].hand = [Card.Steal, Card.Shield]
    await run(() => mine.match.players[0].hand[0] === Card.Steal, 2)
    expect(mine.lock(Card.Steal)).toBe(false)
    expect(mine.lock(Card.Steal, Card.Sell)).toBe(true)
    const m = await run(m => m.turn === 1)
    expect(m.log.find(e => e.kind === Ev.Play)).toMatchObject({ card: Card.Steal, taken: Card.Sell })
  })
  test('picking works the same way', async () => {
    const { pages, run } = duel()
    await run(() => pages.every(p => p.match.offer.length > 0))
    await pass(0.1)
    const [, wanted, devil] = pages[0].match.offer
    expect(pages[0].lock(wanted)).toBe(true)
    expect(pages[1].lock(devil)).toBe(true)
    const m = await run(m => m.round === 1)
    expect(m.log.filter(e => e.kind === Ev.Pick).map(e => e.card)).toEqual([wanted, devil])
    expect(m.players[0].hand).toContain(wanted)
  })
  test('a card that came too late is handed back', async () => {
    const { pages: [mine], turn, rollup } = duel({ crank: false })
    const m = await turn(0)
    // The rollup's clock is a little ahead of what the page thinks.
    const real = rollup.now.bind(rollup)
    rollup.run = async () => 6006
    while (real() < m.bell - 1.2) await pass(0.05)
    expect(mine.lock(Card.Buy)).toBe(true)
    await pass(0.3)
    expect(mine.mine).toBeNull()
  })
  test('a card that gets lost on the way is handed back', async () => {
    const { pages: [mine], turn, rollup } = duel()
    await turn(0)
    rollup.cut = true
    mine.lock(Card.Buy)
    await pass(2.5)
    expect(mine.mine).toBeNull()
  })
  test('after a reload the page still knows what you locked, and shows it', async () => {
    const { pages: [mine], turn, run, open, rollup } = duel({ pages: [0] })
    void mine
    rollup.table.ready[1] = true
    await turn(0)
    expect(mine.lock(Card.Sell)).toBe(false)
    expect(mine.lock(Card.Buy)).toBe(true)
    await pass(0.5)
    mine.close()
    const again = open(0)
    await pass(0.5)
    expect(again.mine).toEqual({ card: Card.Buy, target: Card.None })
    for (let i = 0; i < 300 && again.match.turn < 1; i++) await pass(0.05)
    expect(again.match.players[0].sol).toBeGreaterThan(0)
    void run
  })
})

test('a burn-out seen on the page reaches the rollup at once', async () => {
  const { pages: [mine], turn, run, rollup } = duel({ crank: false })
  await turn(0)
  rollup.table.match.players[0].hand = [Card.Devil]
  rollup['tell']()
  await run(() => mine.match.players[0].hand[0] === Card.Devil, 2)
  expect(mine.lock(Card.Devil)).toBe(true)
  await run(m => m.players[0].lev === 2)
  rollup.price *= 0.998
  const from = rollup.now()
  await run(m => m.log.some(e => e.kind === Ev.BurnOut), 2)
  expect(mine.match.log.some(e => e.kind === Ev.BurnOut)).toBe(true)
  expect(rollup.now() - from).toBeLessThan(0.5)
})

test('nothing more is sent after the match has gone home', async () => {
  const { pages, run, rollup } = duel()
  await run(() => pages.every(p => p.match.phase === Phase.Over))
  await pass(10)
  const before = rollup.sent.length
  await pass(20)
  expect(rollup.sent.length).toBe(before)
  expect(rollup.home).toBe(true)
  void advance
})
