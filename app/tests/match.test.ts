import { describe, expect, test } from 'vitest'
import { Cost } from '../src/match/cost'
import { PracticeTable } from '../src/match/practice'
import { Recording, readPrice } from '../src/match/prices'
import { COINS, RANDOM_COIN } from '../src/match/coins'
import { Card, End, ONE, Phase, RULES, advance, createMatch, lock, show, worth, type Match } from '../src/rules'
import { aboutDuel, ago, hint, payout, shortAddress, split } from '../src/ui/words'

const steady = { live: false, read: () => 5_600_000_000 }
const seeded = (n = 1) => () => { n = (n * 16807) % 2147483647; return n / 2147483647 }
const run = (t: PracticeTable, until: (m: Match) => boolean, each?: () => void) => {
  for (let i = 0; i < 20_000 && !until(t.match); i++) { t.tick(1 / 60); each?.() }
  return t.match
}

describe('price feed', () => {
  test('reads the price and its time from the oracle account', () => {
    const bytes = new Uint8Array(134), view = new DataView(bytes.buffer)
    view.setBigInt64(73, 5_583_826_657n, true)
    view.setBigInt64(93, 1_797_336_541n, true)
    expect(readPrice(bytes)).toEqual({ price: 5_583_826_657, at: 1_797_336_541 })
  })
  test('ignores an account that is empty or has no price', () => {
    expect(readPrice(new Uint8Array(40))).toBeNull()
    expect(readPrice(new Uint8Array(134))).toBeNull()
  })
  test('a recording plays back smoothly and never jumps at its end', () => {
    const r = new Recording([[100, 2, 3, -1]], 10, 1) // 100, 102, 105, 104 at ten a second
    expect(r.read(0)).toBe(100)
    expect(r.read(0.1)).toBe(102)
    expect(Math.abs(r.read(0.15) - 103.5)).toBeLessThan(1)
    expect(r.read(0.3)).toBe(104)
    expect(r.read(0.4)).toBe(105)
    expect(r.read(0.6)).toBe(100)
    expect(r.read(0.7)).toBe(102)
  })
})

describe('practice table', () => {
  test('a match finishes even if you never touch anything', () => {
    const t = new PracticeTable(steady, seeded()), m = run(t, m => m.phase === Phase.Over)
    expect(m.phase).toBe(Phase.Over)
    expect(t.now).toBeGreaterThan(190)
    expect(t.now).toBeLessThan(210)
  })
  test('your card stays yours to know until the bell, and then it is played', () => {
    const t = new PracticeTable(steady, seeded())
    run(t, m => m.phase === Phase.Turn)
    expect(t.lock(Card.Buy)).toBe(true)
    expect(t.mine).toEqual({ card: Card.Buy, target: Card.None })
    expect(t.match.players[0].sol).toBe(0)
    expect(t.lock(Card.Stay)).toBe(false)
    run(t, m => m.turn === 1)
    expect(t.match.players[0].sol).toBe(RULES.size)
    expect(t.mine).toBeNull()
  })
  test('a card that cannot be played is not taken', () => {
    const t = new PracticeTable(steady, seeded())
    expect(t.lock(Card.Buy)).toBe(false)
    run(t, m => m.phase === Phase.Turn)
    expect(t.lock(Card.Sell)).toBe(false)
    expect(t.lock(Card.Debt)).toBe(false)
    expect(t.match.players[0].locked).toBe(false)
  })
  test('the rival locks by itself, and not the moment the turn starts', () => {
    const waits: number[] = [], t = new PracticeTable(steady, seeded(7))
    let turn = '', since = 0, locked = false
    run(t, m => m.phase === Phase.Draft, () => {
      const m = t.match
      if (m.phase !== Phase.Turn) return
      if (turn !== `${m.turn}`) { turn = `${m.turn}`; since = t.now; locked = false }
      if (m.players[1].locked && !locked) { locked = true; waits.push(t.now - since) }
    })
    expect(waits.length).toBeGreaterThan(0)
    for (const s of waits) expect(s).toBeGreaterThan(1)
  })
  test('the rival does not let its card show while you can still choose', () => {
    const t = new PracticeTable(steady, seeded(7))
    run(t, m => m.phase === Phase.Over, () => {
      const [me, rival] = t.match.players
      if (!me.locked && t.now < t.match.bell - RULES.showSecs) expect(rival.shown).toBe(Card.None)
    })
  })
  test('choices arrive soon after a round ends and you can pick one', () => {
    const t = new PracticeTable(steady, seeded())
    run(t, m => m.phase === Phase.Draft)
    const ended = t.now
    run(t, m => m.offer.length > 0)
    expect(t.now - ended).toBeLessThan(2)
    const wanted = t.match.offer[1]
    expect(t.lock(Card.Debt)).toBe(false)
    expect(t.lock(wanted)).toBe(true)
    run(t, m => m.phase === Phase.Turn)
    expect(t.match.players[0].hand).toContain(wanted)
  })
  test('time stands still while the page is hidden', () => {
    const t = new PracticeTable(steady, seeded())
    t.tick(60)
    expect(t.now).toBeLessThan(1)
  })
})

describe('break-even', () => {
  /** A first round under way at a real price of 1000, where the coin moves 300 times faster in the match. */
  const round = (hand: Card[] = [Card.Buy, Card.Buy, Card.Sell]) => {
    const m = createMatch(0, 1_000_000), cost = new Cost()
    advance(m, m.bell, 1_000_000)
    m.players[0].hand = [...hand]
    let seen = m.seq
    const read = () => { for (const e of m.log.slice(m.log.length - (m.seq - seen))) cost.read(m, e); seen = m.seq }
    return {
      m, cost,
      act(card: Card, price: number) {
        expect(lock(m, 0, m.bell - 2)).toBe(true)
        expect(show(m, 0, card, Card.None, m.bell - 1)).toBe(true)
        advance(m, m.bell, price)
        read()
      },
      at(price: number) { advance(m, m.bell - 5, price); read() },
    }
  }
  test('is where you bought, and stays there while the price moves', () => {
    const { m, cost, act, at } = round()
    act(Card.Buy, 1_000_000)
    expect(cost.breakEven(m, 0)).toBeCloseTo(ONE, -2)
    at(1_000_500)
    expect(m.index).toBe(1.15 * ONE)
    expect(cost.breakEven(m, 0)).toBeCloseTo(ONE, -2)
  })
  test('sits between two purchases made at different prices', () => {
    const { m, cost, act } = round()
    act(Card.Buy, 1_000_000)
    act(Card.Buy, 1_001_000) // the coin is up 30%
    expect(cost.breakEven(m, 0)).toBeGreaterThan(ONE)
    expect(cost.breakEven(m, 0)).toBeLessThan(1.3 * ONE)
  })
  test('does not move when you sell part of it', () => {
    const { m, cost, act } = round()
    act(Card.Buy, 1_000_000)
    act(Card.Buy, 1_000_000)
    act(Card.Sell, 1_001_000)
    expect(m.players[0].sol).toBeGreaterThan(0)
    expect(cost.breakEven(m, 0) / ONE).toBeCloseTo(1, 4)
  })
  test('with leverage, a smaller rise wins back an old loss', () => {
    const { m, cost, act } = round([Card.Buy, Card.Devil])
    act(Card.Buy, 1_000_000)
    act(Card.Devil, 999_500) // the coin is down 15%, so $50 became $42.50
    const needed = cost.breakEven(m, 0) / m.index - 1
    expect(needed).toBeGreaterThan(0)
    expect(needed).toBeCloseTo((100 / 92.5 - 1) / 2, 3)
  })
  test('starts again after a burn-out', () => {
    const { m, cost, act, at } = round([Card.Devil, Card.Shield])
    act(Card.Devil, 1_000_000)
    at(998_000) // down 60%, which 2x leverage can't survive
    expect(m.players[0].sol).toBe(0)
    expect(cost.breakEven(m, 0)).toBe(0)
  })
  test('uses the latest price when the purchase was never seen, such as after joining late', () => {
    const { m, act } = round()
    act(Card.Buy, 1_000_000)
    expect(new Cost().breakEven(m, 0)).toBe(m.players[0].mark)
  })
})

describe('words on screen', () => {
  const BTC = COINS[1]
  const started = (turn = 0) => { const m = createMatch(0, 1000); return Object.assign(m, { phase: Phase.Turn, bell: 10, turn }) }
  const say = (m: Match, left: number) => hint(m, 0, left, BTC)
  test('your money is described in plain parts, with the coin by name', () => {
    const m = started()
    expect(split(m, 0, BTC)).toBe('$100 cash')
    Object.assign(m.players[0], { cash: 500_000, sol: 500_000 })
    expect(split(m, 0, BTC)).toBe('$50 in BTC, $50 cash')
    Object.assign(m.players[0], { lev: 2, owed: 10_000, bill: 30_000, cash: 0 })
    expect(split(m, 0, BTC)).toBe('$50 in BTC at 2x, owes $4')
    Object.assign(m.players[0], { sol: 0, lev: 1, owed: 0, bill: 0, short: 50 * 10_000, cash: 500_000 })
    expect(split(m, 0, BTC)).toBe('$50 short, $50 cash')
    expect(worth(m, 0)).toBe(1_000_000)
  })
  test('the first turn tells you what Buy is for', () => {
    expect(say(started(), 8)).toBe('Think BTC goes up? Lock Buy.')
  })
  test('the last seconds name the card you are about to lose', () => {
    expect(say(started(1), 2.5)).toBe('Play a card or lose Sell.')
  })
  test('a locked card says what happens next, and names your card, which lies face down', () => {
    const m = started(1)
    m.players[0].locked = true
    expect(say(m, 5)).toBe('Your card is down. Your rival is still choosing.')
    expect(hint(m, 0, 5, BTC, Card.Sell)).toBe('Sell is down. Your rival is still choosing.')
    m.players[1].locked = true
    expect(hint(m, 0, 5, BTC, Card.Sell)).toBe('Sell is down. Both turn over at the bell.')
  })
  test('your card counts as down from the moment you press it', () => {
    expect(hint(started(1), 0, 5, BTC, Card.Stay)).toBe('Stay is down. Your rival is still choosing.')
  })
  test('after the third bell there is only the ride', () => {
    const m = started(3)
    m.players[0].hand = []
    expect(say(m, 5)).toBe("You're in cash, so nothing can happen to you before the next bell.")
    m.players[0].sol = 500_000
    expect(say(m, 5)).toBe('No more cards this round. Your money rides the line until the bell.')
  })
  test('holding the coin with no way to sell is pointed out', () => {
    const m = started(1)
    Object.assign(m.players[0], { sol: 500_000, hand: [Card.Short] })
    expect(say(m, 8)).toMatch(/no Sell card/)
  })
  test('a shield says what it is doing', () => {
    const m = started(1)
    Object.assign(m.players[0], { sol: 500_000, hand: [Card.Short], shield: true })
    expect(say(m, 8)).toBe("Shield up. Your BTC can't drop until the bell.")
  })
  test('a draft asks for a pick, then waits for the rival', () => {
    const m = started()
    Object.assign(m, { phase: Phase.Draft, offer: [Card.AllIn, Card.Steal, Card.Devil] })
    expect(say(m, 8)).toBe('Pick one card for round 2.')
    expect(hint(m, 0, 8, BTC, Card.Steal)).toBe('Waiting for your rival to pick.')
    m.players[0].locked = true
    expect(say(m, 8)).toBe('Waiting for your rival to pick.')
  })
})

describe('words about bets', () => {
  const duel = { coin: 1, stake: 50_000_000, made: 1_797_000_000_000 }
  test('a duel is named by its coin and its bet', () => {
    expect(aboutDuel(duel)).toBe('BTC for 0.05 SOL')
    expect(aboutDuel({ ...duel, coin: RANDOM_COIN, stake: 1_000_000_000 })).toBe('a random coin for 1 SOL')
  })
  test('time is told the way people say it', () => {
    expect([10_000, 80_000, 150_000, 3_000_000, 5_000_000].map(ago)).toEqual(['just now', 'just now', '3 minutes ago', '50 minutes ago', 'over an hour ago'])
  })
  test('a wallet is known by the start and the end of its address', () => {
    expect(shortAddress('4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T')).toBe('4Nd1…DB4T')
  })
  test('the result says where the money goes', () => {
    const m = createMatch(0, 1000)
    Object.assign(m, { phase: Phase.Over, end: End.Points, winner: 0 })
    expect(payout(m, 0, 50_000_000)).toBe('You win 0.1 SOL.')
    expect(payout(m, 1, 50_000_000)).toBe('Your rival takes both bets.')
    Object.assign(m, { winner: -1 })
    expect(payout(m, 1, 50_000_000)).toBe('A draw, so both bets go back.')
    Object.assign(m, { end: End.Void })
    expect(payout(m, 1, 50_000_000)).toBe('Both bets go back.')
  })
})
