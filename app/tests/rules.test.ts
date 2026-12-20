import { describe, expect, test } from 'vitest'
import { Card, DOLLAR, End, Ev, ONE, Phase, RULES, advance, burnOutPrice, canLock, canPlay, createMatch, deal, lock, needsCards, show, step, worth, type Match, type Rules } from '../src/rules'

const START = 5_000_000_000 // $50.00 as the price feed writes it, eight decimals
const moved = (percent: number) => Math.round(START * (1 + percent / 100))
const $ = (m: Match, who: number) => worth(m, who) / DOLLAR
const NOTHING: Card[] = []

/** A match whose first turn has just begun, at second 0. */
function firstTurn(rules: Rules = RULES) {
  const m = createMatch(-rules.dealSecs, START, rules)
  advance(m, 0, START)
  return m
}
const giveHand = (m: Match, who: number, ...hand: Card[]) => Object.assign(m.players[who], { hand })
const seed = (...words: number[]) => { const s = new Uint8Array(32); words.forEach((w, i) => { s[i * 2] = w & 255; s[i * 2 + 1] = w >> 8 }); return s }

/** What each player does before a bell: a card, a card and what it is aimed at, or nothing. */
type Move = Card | [Card, Card] | null
/** Both lock and show their cards, and the bell rings at this price. */
function ring(m: Match, first: Move, second: Move = null, price = START) {
  const moves = [first, second].map(c => (Array.isArray(c) ? c : [c, Card.None])), at = m.bell - 3
  moves.forEach(([card], who) => { if (card) expect(lock(m, who, at)).toBe(true) })
  moves.forEach(([card, target], who) => { if (card) expect(show(m, who, card, target!, m.bell - 1)).toBe(true) })
  advance(m, m.bell, price)
}
/** Lets the round run out with nobody playing, and stops at the draft. */
function atDraft(rules: Rules = RULES) {
  const m = firstTurn(rules)
  for (let i = 0; i <= rules.turns; i++) advance(m, m.bell, START)
  return m
}

describe('starting a match', () => {
  test('both players start with $100 and Sell, Buy, Short', () => {
    const m = firstTurn()
    for (const p of m.players) expect(p.hand).toEqual([Card.Sell, Card.Buy, Card.Short])
    expect([$(m, 0), $(m, 1)]).toEqual([100, 100])
    expect(m.phase).toBe(Phase.Turn)
  })
  test('no card can be locked while the cards are still landing', () => {
    expect(lock(createMatch(0, START), 0, 1)).toBe(false)
  })
})

describe('the bell', () => {
  test('rings every ten seconds, four times a round', () => {
    const m = firstTurn(), bells: number[] = []
    while (m.phase === Phase.Turn) { bells.push(m.bell); advance(m, m.bell, START) }
    expect(bells).toEqual([10, 20, 30, 40])
  })
  test('both cards take effect together, at the price of the bell and not of the moment you chose', () => {
    const m = firstTurn()
    expect(lock(m, 0, 2)).toBe(true)
    advance(m, 5, moved(0.1))
    expect(m.players[0].sol).toBe(0)
    expect(lock(m, 1, 5)).toBe(true)
    show(m, 0, Card.Buy, Card.None, 6)
    show(m, 1, Card.Buy, Card.None, 6)
    advance(m, m.bell, moved(0.2))
    expect(m.players.map(p => [p.cash, p.sol, p.mark])).toEqual(Array(2).fill([50 * DOLLAR, 50 * DOLLAR, m.index]))
    expect([$(m, 0), $(m, 1)]).toEqual([100, 100])
  })
  test('waits for a price that was published after it', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    show(m, 0, Card.Buy, Card.None, 9)
    advance(m, 10, START, 9)
    expect(m.turn).toBe(0)
    advance(m, 11, START, 10)
    expect(m.turn).toBe(1)
  })
  test('and for its own time, even if a price from the future comes in', () => {
    const m = firstTurn()
    advance(m, 9, START, 10)
    expect(m.turn).toBe(0)
  })
  test('only one bell rings per price, and the next one counts from there', () => {
    const m = firstTurn()
    advance(m, 47, START)
    expect([m.turn, m.bell]).toEqual([1, 57])
  })
  test('a card locked less than a second before the bell is too late', () => {
    const m = firstTurn()
    expect(lock(m, 0, 9)).toBe(false)
    expect(lock(m, 0, 8)).toBe(true)
  })
  test('comes early at the start of a round when both have locked', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    expect(m.bell).toBe(10)
    lock(m, 1, 4)
    expect(m.bell).toBe(6)
    advance(m, 6, START)
    lock(m, 0, 7)
    lock(m, 1, 8)
    expect(m.bell).toBe(16) // later bells end a ride, which is always ten seconds
  })
  test('never comes later because both have locked', () => {
    const m = firstTurn()
    lock(m, 0, 8)
    lock(m, 1, 8)
    expect(m.bell).toBe(10)
  })
  test('if no price comes for a minute the match is off and nobody wins', () => {
    const m = firstTurn()
    m.players[0].cash += DOLLAR
    advance(m, 69, START, 3)
    expect(m.phase).toBe(Phase.Turn)
    advance(m, 70, START, 3)
    expect([m.phase, m.end, m.winner]).toEqual([Phase.Over, End.Void, -1])
  })
})

describe('locking a card', () => {
  test('is final', () => {
    const m = firstTurn()
    expect(lock(m, 0, 1)).toBe(true)
    expect(lock(m, 0, 2)).toBe(false)
  })
  test('tells the rival that you chose, and not what', () => {
    const m = firstTurn()
    lock(m, 0, 1)
    expect([m.players[0].locked, m.players[0].shown]).toEqual([true, Card.None])
    expect(m.players[0].hand).toHaveLength(3)
  })
  test('works again after the bell', () => {
    const m = firstTurn()
    ring(m, Card.Buy, Card.Stay)
    expect(canLock(m, 0, 11)).toBe(true)
  })
  test('is over after the third bell, when all that is left is the ride', () => {
    const m = firstTurn()
    for (const card of [Card.Buy, Card.Sell, Card.Short]) ring(m, card)
    giveHand(m, 0, Card.Buy)
    expect([m.phase, m.turn]).toEqual([Phase.Turn, 3])
    expect(canLock(m, 0, 31)).toBe(false)
  })
  test('can always be used to Stay, even with nothing playable in your hand', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Debt)
    expect(canLock(m, 0, 1)).toBe(true)
    expect(canPlay(m, 0, Card.Stay)).toBe(true)
  })
})

describe('showing a card', () => {
  test('has to wait until the rival cannot choose any more', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    expect(show(m, 0, Card.Buy, Card.None, 8)).toBe(false)
    expect(show(m, 0, Card.Buy, Card.None, 9)).toBe(true)
  })
  test('can be done at once when both have locked', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    lock(m, 1, 4)
    expect(show(m, 0, Card.Buy, Card.None, 4)).toBe(true)
  })
  test('needs a lock, a card you hold, and happens once', () => {
    const m = firstTurn()
    expect(show(m, 0, Card.Buy, Card.None, 9)).toBe(false)
    lock(m, 0, 3)
    expect(show(m, 0, Card.AllIn, Card.None, 9)).toBe(false)
    expect(show(m, 0, Card.Buy, Card.None, 9)).toBe(true)
    expect(show(m, 0, Card.Stay, Card.None, 9)).toBe(false)
  })
  test('a locked card that is never shown costs you the burning card and the next one', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    advance(m, 10, START)
    expect(m.players[0].hand).toEqual([Card.Short])
    expect(m.players[0].sol).toBe(0)
  })
})

describe('money', () => {
  test('Buy moves $50 from cash into the coin', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    expect([m.players[0].cash, m.players[0].sol]).toEqual([50 * DOLLAR, 50 * DOLLAR])
    expect($(m, 0)).toBe(100)
  })
  test('in round one the coin moves 300 times as far as the real price', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    advance(m, 12, moved(0.1))
    expect($(m, 0)).toBeCloseTo(115, 4)
    expect($(m, 1)).toBe(100)
  })
  test('a price that comes back leaves your money where it was', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    advance(m, 12, moved(0.3))
    advance(m, 13, moved(-0.2))
    advance(m, 14, START)
    expect($(m, 0)).toBe(100)
  })
  test('Buy spends whatever is left when you have less than $50', () => {
    const m = firstTurn()
    m.players[0].cash = 20 * DOLLAR
    ring(m, Card.Buy)
    expect([m.players[0].cash, m.players[0].sol]).toEqual([0, 20 * DOLLAR])
  })
  test('Sell turns $50 of the coin back into cash', () => {
    const m = firstTurn()
    Object.assign(m.players[0], { cash: 0, sol: 80 * DOLLAR })
    ring(m, Card.Sell)
    expect([m.players[0].cash, m.players[0].sol]).toEqual([50 * DOLLAR, 30 * DOLLAR])
  })
  test('the coin can never lose more than 99% of its value in one round', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    advance(m, 12, moved(-5))
    expect(m.index).toBe(ONE / 100)
    expect($(m, 0)).toBeCloseTo(50.5, 4)
  })
})

describe('what can be played', () => {
  test('you cannot sell without the coin or buy without cash', () => {
    const m = firstTurn()
    expect(canPlay(m, 0, Card.Sell)).toBe(false)
    lock(m, 0, 1)
    expect(show(m, 0, Card.Sell, Card.None, 9)).toBe(false)
    m.players[0].cash = 0
    expect(canPlay(m, 0, Card.Buy)).toBe(false)
  })
  test('you can Stay with no cash left', () => {
    const m = firstTurn()
    Object.assign(m.players[0], { cash: 0, sol: 100 * DOLLAR })
    ring(m, Card.Stay)
    expect(m.players[0].hand).toEqual([Card.Buy, Card.Short])
    expect(m.players[0].sol).toBe(100 * DOLLAR)
  })
})

describe('the burning card', () => {
  test('is the one on the left: play nothing and it is gone at the bell', () => {
    const m = firstTurn()
    advance(m, 10, START)
    expect(m.players[0].hand).toEqual([Card.Buy, Card.Short])
    advance(m, 20, START)
    expect(m.players[0].hand).toEqual([Card.Short])
  })
  test('is safe when you play any card', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    expect(m.players[0].hand).toEqual([Card.Sell, Card.Short])
  })
  test('burns when you Stay: nothing is played, and the Stay lock looks like any other', () => {
    const m = firstTurn()
    lock(m, 0, 3)
    expect([m.players[0].locked, m.players[0].shown]).toEqual([true, Card.None])
    expect(show(m, 0, Card.Stay, Card.None, 9)).toBe(true)
    advance(m, 10, START)
    expect(m.players[0].hand).toEqual([Card.Buy, Card.Short])
    expect([$(m, 0), m.players[0].sol]).toEqual([100, 0])
    expect(m.log.some(e => e.kind === Ev.Play && e.card === Card.Stay)).toBe(true)
  })
  test('cards left after the ride burn too', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Buy, Card.Sell, Card.Short, Card.Debt)
    m.players[0].bill = 3 * DOLLAR
    for (let i = 0; i < 4; i++) advance(m, m.bell, START)
    expect(m.phase).toBe(Phase.Draft)
    expect(m.players[0].hand).toEqual(NOTHING)
    expect($(m, 0)).toBe(97)
  })
})

describe('picked cards', () => {
  test('All in puts every dollar into the coin and Cash out takes it all back', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.AllIn, Card.CashOut)
    ring(m, Card.AllIn)
    expect(m.players[0].cash).toBe(0)
    ring(m, Card.CashOut, null, moved(0.05))
    expect(m.players[0].sol).toBe(0)
    expect(m.players[0].cash / DOLLAR).toBeCloseTo(115, 4)
  })
  test('Short earns when the coin falls and closes when the round ends', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Short)
    ring(m, Card.Short)
    advance(m, 12, moved(-0.1))
    expect($(m, 0)).toBeCloseTo(115, 4)
    for (let i = 0; i < 3; i++) advance(m, m.bell, moved(-0.1))
    expect(m.phase).toBe(Phase.Draft)
    expect(m.players[0].short).toBe(0)
    expect(m.players[0].cash / DOLLAR).toBeCloseTo(115, 4)
  })
  test('Short can lose its $50 and no more', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Short)
    ring(m, Card.Short)
    advance(m, 12, moved(3))
    expect($(m, 0)).toBe(50)
  })
  test('two Shorts in one round add up', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Short, Card.Short)
    ring(m, Card.Short)
    ring(m, Card.Short)
    advance(m, 22, moved(-0.1))
    expect($(m, 0)).toBeCloseTo(130, 4)
  })
  test('Shield stops your coin dropping until the next bell but lets it rise', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Shield)
    Object.assign(m.players[0], { cash: 0, sol: 100 * DOLLAR })
    ring(m, Card.Shield)
    advance(m, 12, moved(-0.1))
    expect($(m, 0)).toBe(100)
    advance(m, 13, moved(0.1))
    expect($(m, 0)).toBeCloseTo(130, 4)
    advance(m, 20, moved(-0.1))
    expect($(m, 0)).toBe(100)
    advance(m, 21, moved(-0.2))
    expect($(m, 0)).toBeLessThan(100)
  })
})

describe('stealing', () => {
  test('takes the card you point at, to use from the next turn on', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal, Card.Shield)
    giveHand(m, 1, Card.Buy, Card.AllIn, Card.Sell)
    ring(m, [Card.Steal, Card.AllIn], Card.Buy)
    expect(m.players.map(p => p.hand)).toEqual([[Card.Shield, Card.AllIn], [Card.Sell]])
    expect(m.log.find(e => e.card === Card.Steal)!.taken).toBe(Card.AllIn)
  })
  test('misses when the rival plays that card at the same bell', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal, Card.Shield)
    giveHand(m, 1, Card.Buy, Card.AllIn)
    ring(m, [Card.Steal, Card.AllIn], Card.AllIn)
    expect(m.players.map(p => p.hand)).toEqual([[Card.Shield], [Card.Buy]])
    expect(m.players[1].sol).toBe(100 * DOLLAR)
    expect(m.log.find(e => e.card === Card.Steal)!.taken).toBe(Card.None)
  })
  test('can go both ways at once', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal, Card.Buy)
    giveHand(m, 1, Card.Steal, Card.Sell)
    ring(m, [Card.Steal, Card.Sell], [Card.Steal, Card.Buy])
    expect(m.players.map(p => p.hand)).toEqual([[Card.Sell], [Card.Buy]])
  })
  test('two thieves who want the same kind of card swap them', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal, Card.Buy)
    giveHand(m, 1, Card.Steal, Card.Buy)
    ring(m, [Card.Steal, Card.Buy], [Card.Steal, Card.Buy])
    expect(m.players.map(p => p.hand)).toEqual([[Card.Buy], [Card.Buy]])
  })
  test('taking the burning card puts the fire out', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal)
    giveHand(m, 1, Card.Buy, Card.Sell)
    ring(m, [Card.Steal, Card.Buy])
    expect(m.players[1].hand).toEqual([Card.Sell])
  })
  test('a stolen card lies left of your Debt', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal, Card.Debt)
    giveHand(m, 1, Card.Shield)
    ring(m, [Card.Steal, Card.Shield])
    expect(m.players[0].hand).toEqual([Card.Shield, Card.Debt])
  })
  test('needs something to take, and Debt does not count', () => {
    const m = firstTurn()
    giveHand(m, 0, Card.Steal)
    giveHand(m, 1, Card.Debt)
    expect(canPlay(m, 0, Card.Steal)).toBe(false)
    lock(m, 0, 1)
    expect(show(m, 0, Card.Steal, Card.Debt, 9)).toBe(false)
    expect(show(m, 0, Card.Steal, Card.None, 9)).toBe(false)
  })
})

describe('the draft', () => {
  const picks = (m: Match, first: Card | null, second: Card | null = null) => ring(m, first, second)

  test('opens after the ride and waits for randomness', () => {
    const m = atDraft()
    expect([m.phase, m.offer]).toEqual([Phase.Draft, NOTHING])
    expect(lock(m, 0, 41)).toBe(false)
  })
  test('randomness shuffles each Buy and Sell and offers both the same three, the last always the devil', () => {
    const m = atDraft()
    expect(deal(m, seed(0, 0, 0, 1, 0, 0, 1, 0), 41)).toBe(true)
    expect(m.players.map(p => p.basics)).toEqual([[Card.Sell, Card.Buy], [Card.Buy, Card.Sell]])
    expect(m.offer).toEqual([Card.CashOut, Card.AllIn, Card.Devil])
    expect(m.bell).toBe(41 + RULES.draftSecs)
  })
  test('every round deals both Buy and Sell', () => {
    for (let a = 0; a < 4; a++) {
      const m = atDraft()
      deal(m, seed(a), 41)
      expect([...m.players[0].basics].sort()).toEqual([Card.Buy, Card.Sell])
    }
  })
  test('so are the two specials', () => {
    for (let a = 0; a < 5; a++) for (let b = 0; b < 4; b++) {
      const m = atDraft()
      deal(m, seed(0, 0, 0, 0, 0, 0, a, b), 41)
      expect(new Set(m.offer).size).toBe(3)
    }
  })
  test('randomness is accepted once', () => {
    const m = atDraft()
    deal(m, seed(1), 41)
    expect(deal(m, seed(2), 42)).toBe(false)
  })
  test('picks stay hidden until both are made, and then the next round starts with them in hand', () => {
    const m = atDraft()
    deal(m, seed(0, 0, 0, 0, 0, 2, 1, 0), 41)
    lock(m, 0, 42)
    expect(show(m, 0, Card.CashOut, Card.None, 43)).toBe(false)
    lock(m, 1, 43)
    expect(m.bell).toBe(45)
    show(m, 0, Card.CashOut, Card.None, 43)
    show(m, 1, Card.AllIn, Card.None, 43)
    expect(m.phase).toBe(Phase.Draft)
    advance(m, 45, START)
    expect([m.phase, m.round, m.bell]).toEqual([Phase.Deal, 1, 45 + RULES.dealSecs])
    expect(m.players.map(p => p.hand)).toEqual([[Card.CashOut, Card.Sell, Card.Buy], [Card.Sell, Card.Buy, Card.AllIn]])
    expect(m.log.filter(e => e.kind === Ev.Pick).map(e => [e.who, e.card])).toEqual([[0, Card.CashOut], [1, Card.AllIn]])
  })
  test('only an offered card can be picked', () => {
    const m = atDraft()
    deal(m, seed(0, 0, 0, 0, 0, 0, 1, 0), 41)
    lock(m, 0, 42)
    expect(show(m, 0, Card.Shield, Card.None, 51)).toBe(false)
    expect(show(m, 0, Card.AllIn, Card.None, 51)).toBe(true)
  })
  test('a player who does not pick gets the first choice', () => {
    const m = atDraft()
    deal(m, seed(0, 1, 0, 0, 1, 0, 1, 0), 41)
    advance(m, m.bell, START)
    expect(m.phase).toBe(Phase.Deal)
    for (const p of m.players) expect(p.hand[0]).toBe(Card.CashOut)
  })
  test('if randomness never arrives both get the starting hand and play goes on', () => {
    const m = atDraft()
    advance(m, 40 + RULES.seedSecs, START)
    expect(m.phase).toBe(Phase.Deal)
    for (const p of m.players) expect(p.hand).toEqual([Card.Sell, Card.Buy, Card.Short])
  })
  test('price moves between rounds do not touch your money', () => {
    const m = firstTurn()
    ring(m, Card.Buy)
    for (let i = 0; i < 3; i++) advance(m, m.bell, START)
    deal(m, seed(0), 41)
    advance(m, m.bell, moved(1))
    advance(m, m.bell, moved(1))
    expect([m.phase, m.round]).toEqual([Phase.Turn, 1])
    expect($(m, 0)).toBe(100)
    advance(m, m.bell - 5, moved(1) + Math.round(moved(1) * 0.001))
    expect($(m, 0)).toBeCloseTo(120, 2) // $50 at 400 times a 0.1% rise
  })

  describe('and the devil', () => {
    /** Round two, first turn, with player 0 holding the devil's card and player 1 a Cash out. */
    function signed(rules: Rules = RULES) {
      const m = atDraft(rules)
      deal(m, seed(0, 1, 0, 0, 1, 0, 1, 0), 41)
      picks(m, Card.Devil, Card.CashOut)
      advance(m, m.bell, START)
      return m
    }
    test('his card puts everything into the coin and makes it move twice as far', () => {
      const m = signed()
      ring(m, Card.Devil)
      expect(m.players[0].cash).toBe(0)
      advance(m, m.bell - 5, moved(0.05)) // 0.05% x 400 = 20%, x 2 = 40%
      expect($(m, 0)).toBeCloseTo(140, 3)
    })
    test('his card only counts until the next bell, and you keep the coin', () => {
      const m = signed()
      ring(m, Card.Devil)
      advance(m, m.bell, moved(0.05))
      expect(m.players[0].lev).toBe(1)
      expect($(m, 0)).toBeCloseTo(140, 3)
      advance(m, m.bell - 5, moved(0.1)) // the coin goes from 120% to 140% of where it began, one sixth more
      expect($(m, 0)).toBeCloseTo(140 * 7 / 6, 3)
    })
    test('a big enough drop burns you out and ends the match', () => {
      const m = signed()
      ring(m, Card.Devil)
      advance(m, m.bell - 5, moved(-0.13))
      expect($(m, 0)).toBe(0)
      expect([m.phase, m.winner, m.end]).toEqual([Phase.Over, 1, End.Knockout])
    })
    test('the burn-out price is exactly where the money runs out', () => {
      const m = signed()
      expect(burnOutPrice(m, 0)).toBe(0) // no leverage, no burn-out price
      ring(m, Card.Devil)
      const line = burnOutPrice(m, 0)
      expect(line / START).toBeCloseTo(1 - 1 / 2 / 400, 6)
      advance(m, m.bell - 6, line + 2000)
      expect(m.phase).toBe(Phase.Turn)
      advance(m, m.bell - 5, line - 2000)
      expect(m.phase).toBe(Phase.Over)
    })
    test('a stolen devil card leverages the thief, who pays the interest, and the signer still owes the fee', () => {
      const m = signed()
      giveHand(m, 1, Card.Steal)
      ring(m, null, [Card.Steal, Card.Devil])
      ring(m, null, Card.Devil)
      expect(m.players[1].lev).toBe(2)
      expect([m.players[0].owed, m.players[1].owed]).toEqual([DOLLAR, 3 * DOLLAR])
    })
    test('the deal costs $1 to sign and 3% of what you hold when you play it, billed on the next Debt card', () => {
      const m = signed()
      expect(m.players[0].owed).toBe(DOLLAR)
      ring(m, Card.Devil)
      expect(m.players[0].owed).toBe(4 * DOLLAR)
      while (m.phase === Phase.Turn) advance(m, m.bell, START)
      deal(m, seed(0, 1, 0, 0, 1, 0, 1, 0), m.bell - 5)
      expect(m.players[0].basics).toContain(Card.Debt)
      expect([m.players[0].bill, m.players[0].owed]).toEqual([4 * DOLLAR, 0])
    })
    test('if both burn out together nobody wins', () => {
      const m = signed()
      giveHand(m, 1, Card.Devil)
      ring(m, Card.Devil, Card.Devil)
      advance(m, m.bell - 5, moved(-0.13))
      expect([m.winner, m.end]).toEqual([-1, End.Knockout])
    })
    test('the round after a deal, Debt takes the place of Buy, and it lies on the right', () => {
      for (const place of [0, 1, 2]) {
        const m = signed()
        while (m.phase === Phase.Turn) advance(m, m.bell, START)
        deal(m, seed(0, 1, place, 0, 1, 0, 1, 0), m.bell - 5)
        expect(m.players[0].basics).toEqual([Card.Sell, Card.Debt])
        expect(m.players[1].basics).not.toContain(Card.Debt)
        picks(m, Card.AllIn, Card.AllIn)
        expect(m.players[0].hand).toEqual(place % 2 ? [Card.Sell, Card.AllIn, Card.Debt] : [Card.AllIn, Card.Sell, Card.Debt])
      }
    })
    test('Debt cannot be played, burns last and costs its bill', () => {
      const m = firstTurn()
      giveHand(m, 0, Card.Shield, Card.Shield, Card.Debt)
      m.players[0].bill = 3 * DOLLAR
      expect(canPlay(m, 0, Card.Debt)).toBe(false)
      ring(m, Card.Shield)
      ring(m, Card.Shield)
      expect($(m, 0)).toBe(100)
      advance(m, m.bell, START)
      expect($(m, 0)).toBe(97)
    })
    test('a debt signed for the last round is collected at the end', () => {
      const m = signed({ ...RULES, rounds: 2 })
      while (m.phase !== Phase.Over) advance(m, m.bell, START)
      expect($(m, 0)).toBe(99)
      expect(m.winner).toBe(1)
    })
  })
})

describe('the log', () => {
  test('lists what happened in order, so a screen can replay it', () => {
    const m = firstTurn()
    giveHand(m, 1, Card.Sell, Card.Buy)
    ring(m, Card.Buy)
    expect(m.log.map(e => [e.kind, e.who, e.card, e.amount / DOLLAR])).toEqual([
      [Ev.Round, 0, Card.None, 0],
      [Ev.Play, 0, Card.Buy, 50],
      [Ev.Burn, 1, Card.Sell, 0],
      [Ev.Bell, 0, Card.None, 0],
    ])
    expect(m.seq).toBe(4)
  })
})

describe('finishing', () => {
  const short = { ...RULES, rounds: 1 }
  const runOut = (m: Match, price = START) => { while (m.phase !== Phase.Over) advance(m, m.bell, price); return m }

  test('whoever has more money wins, even if both lost', () => {
    const m = firstTurn(short)
    giveHand(m, 1, Card.AllIn)
    ring(m, Card.Buy, Card.AllIn)
    runOut(m, moved(-0.1))
    expect($(m, 0)).toBeCloseTo(85, 4)
    expect($(m, 1)).toBeCloseTo(70, 4)
    expect([m.winner, m.end]).toEqual([0, End.Points])
  })
  test('the same money is a draw', () => {
    expect(runOut(firstTurn(short)).winner).toBe(-1)
  })
  test('nothing changes after the match is over', () => {
    const m = runOut(firstTurn(short)), before = JSON.stringify(m)
    advance(m, 999, moved(9))
    lock(m, 0, 999)
    expect(JSON.stringify(m)).toBe(before)
  })
  test('a whole match runs itself if both players walk away', () => {
    const m = createMatch(0, START)
    let dealt = 0, t = 0
    for (; t < 400 && m.phase !== Phase.Over; t++) {
      advance(m, t, START)
      if (m.phase === Phase.Draft && !m.offer.length && deal(m, seed(t), t)) dealt++
    }
    expect(m.phase).toBe(Phase.Over)
    expect(dealt).toBe(3)
    expect([$(m, 0), $(m, 1)]).toEqual([100, 100])
    expect(t).toBeLessThan(210)
  })
})

test('every bell that takes a card has a number of its own, in order', () => {
  const m = createMatch(0, START), seen: number[] = []
  for (let now = 0; m.phase !== Phase.Over; now++) {
    if (needsCards(m)) deal(m, seed(1, 2, 3, 4, 5, 6, 7, 8), now)
    if (canLock(m, 0, now) && seen.at(-1) !== step(m)) seen.push(step(m))
    advance(m, now, START)
  }
  expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
})
