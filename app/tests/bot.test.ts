import { describe, expect, test } from 'vitest'
import { chooseCard, choosePick } from '../src/bot'
import { Card, DOLLAR, Phase, RULES, advance, canLock, createMatch, deal, lock, needsCards, show } from '../src/rules'

const START = 5_000_000_000
const turn = () => { const m = createMatch(-RULES.dealSecs, START); advance(m, 0, START); return m }
const noise = (n: number) => () => { n = (n * 16807) % 2147483647; return n / 2147483647 }

describe('the practice rival', () => {
  test('sells when it is ahead and you are sitting in cash', () => {
    const m = turn()
    Object.assign(m.players[1], { cash: 50 * DOLLAR, sol: 80 * DOLLAR, hand: [Card.Buy, Card.CashOut, Card.Short] })
    expect(chooseCard(m, 1, noise(3))?.card).toBe(Card.CashOut)
  })
  test('buys when it is behind and you are sitting in cash', () => {
    const m = turn()
    Object.assign(m.players[1], { cash: 70 * DOLLAR, hand: [Card.Sell, Card.AllIn, Card.Short] })
    expect(chooseCard(m, 1, noise(3))?.card).toBe(Card.AllIn)
  })
  test('turns to the devil when it is far behind', () => {
    const m = turn()
    while (m.phase === Phase.Turn) advance(m, m.bell, START)
    deal(m, new Uint8Array(32), 41)
    m.players[1].cash = 60 * DOLLAR
    expect(choosePick(m, 1, noise(3))).toBe(Card.Devil)
  })
  test('does not count on leverage that ends at the bell', () => {
    const m = turn()
    Object.assign(m.players[1], { cash: 0, sol: 90 * DOLLAR, lev: 2, hand: [Card.Sell, Card.Short] })
    Object.assign(m.players[0], { cash: 0, sol: 100 * DOLLAR })
    // A little behind and fully in already: half the time it wants out, and never thinks it has twice as much in.
    const cards = new Set(Array.from({ length: 40 }, (_, i) => chooseCard(m, 1, noise((i + 1) * 50_000_000))?.card))
    expect(cards).toEqual(new Set([Card.Stay, Card.Sell]))
  })
  test('only ever makes legal plays, through a hundred whole matches', () => {
    const rnd = noise(7)
    for (let game = 0; game < 100; game++) {
      const m = createMatch(0, START)
      let price = START
      for (let t = 0; t < 300 && m.phase !== Phase.Over; t++) {
        price = Math.round(price * (1 + (rnd() - 0.5) * 0.0004))
        advance(m, t, price)
        if (needsCards(m)) deal(m, Uint8Array.from({ length: 32 }, () => rnd() * 256), t)
        for (const who of [0, 1]) {
          if (!canLock(m, who, t) || rnd() < 0.6) continue
          const choice = m.phase === Phase.Draft ? { card: choosePick(m, who, rnd), target: Card.None } : chooseCard(m, who, rnd)
          if (!choice) continue
          expect(lock(m, who, t)).toBe(true)
          const ahead = structuredClone(m)
          expect(show(ahead, who, choice.card, choice.target, m.bell - 1)).toBe(true)
        }
      }
      expect(m.phase).toBe(Phase.Over)
    }
  })
})
