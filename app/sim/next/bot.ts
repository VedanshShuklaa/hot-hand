/**
 * A copy of src/bot.ts for the rule tests in this folder (the relative bot).
 *
 * The practice rival. While the match is close it guesses up or down each turn, like a person
 * would. Once it is clearly ahead it copies you so the gap holds, and once it is clearly
 * behind it does the opposite of you so the gap can close.
 */
import { Card, Phase, canPlay, solValue, shortValue, worth, type Match } from './rules'

export interface Choice { card: Card; target: Card }

/** Dollars won or lost per 100% move in the coin, from the next bell on. The devil's leverage is over by then. */
function exposure(m: Match, who: number) {
  const p = m.players[who]
  return solValue(p, m.index) - shortValue(p, m.index)
}

/** The exposure this player would have after playing a card. */
function after(m: Match, who: number, card: Card) {
  const p = m.players[who], sol = solValue(p, m.index), now = exposure(m, who), { size, leverage } = m.rules
  switch (card) {
    case Card.Buy: return now + Math.min(size, p.cash)
    case Card.AllIn: return now + p.cash
    case Card.Sell: return now - Math.min(size, sol)
    case Card.CashOut: return now - sol
    case Card.Short: return now - Math.min(size, p.cash)
    case Card.Devil: return now - sol + (sol + p.cash) * leverage
    default: return now
  }
}

const CLEAR = 0.15

function wanted(m: Match, who: number, rnd: () => number) {
  const mine = worth(m, who), lead = (mine - worth(m, 1 - who)) / mine, theirs = exposure(m, 1 - who)
  const most = m.players[who].hand.includes(Card.Devil) ? mine * m.rules.leverage : mine
  if (lead > CLEAR) return theirs
  if (lead < -CLEAR && theirs > mine * 0.5 && most === mine) return 0
  if (lead < -CLEAR) return most
  return rnd() < 0.5 ? mine : 0
}

/** The card most worth taking from a rival's hand right now. */
export function bestSteal(m: Match, who: number): Card {
  const rival = m.players[1 - who], holding = solValue(rival, m.index) > 0
  const order: Card[] = holding
    ? [Card.CashOut, Card.Sell, Card.Devil, Card.Shield, Card.AllIn, Card.Short, Card.Buy, Card.Steal, Card.Hold]
    : [Card.Devil, Card.AllIn, Card.Buy, Card.Short, Card.CashOut, Card.Sell, Card.Shield, Card.Steal, Card.Hold]
  return order.find(c => rival.hand.includes(c) && canPlay(m, who, Card.Steal, c)) ?? Card.None
}

/** Chooses a card for the next bell, or null to let it go by. */
export function chooseCard(m: Match, who: number, rnd: () => number): Choice | null {
  const p = m.players[who]
  if (m.phase !== Phase.Turn) return null
  const goal = wanted(m, who, rnd), mine = worth(m, who), miss = (e: number) => Math.abs(e - goal) / mine
  const burning = p.hand[0], lastTurn = m.turn === m.rules.turns - 1
  // Letting the turn go is free when the burning card is no use, or when the round is ending anyway.
  const useful = burning !== undefined && burning !== Card.Debt && burning !== Card.Hold && !lastTurn
  let best: Choice | null = null
  let cost = miss(exposure(m, who)) + (useful ? 0.25 : 0)
  for (const card of new Set(p.hand)) {
    if (!canPlay(m, who, card)) continue
    let c = miss(after(m, who, card)) + rnd() * 0.02
    if (card === Card.Shield) c -= solValue(p, m.index) > mine * 0.5 ? 0.3 : -0.1
    if (card === Card.Steal) c -= solValue(m.players[1 - who], m.index) > 0 ? 0.25 : 0.1
    if (c < cost) { cost = c; best = { card, target: card === Card.Steal ? bestSteal(m, who) : Card.None } }
  }
  return best
}

/** Picks one of the three cards on offer. */
export function choosePick(m: Match, who: number, rnd: () => number): Card {
  const p = m.players[who], mine = worth(m, who), lead = (mine - worth(m, 1 - who)) / mine, sol = solValue(p, m.index)
  const canSell = p.basics.includes(Card.Sell), canBuy = p.basics.includes(Card.Buy)
  const value = (card: Card) => {
    switch (card) {
      case Card.Devil: return lead < -0.15 ? 5 : lead < -0.05 ? 1.5 : 0
      case Card.AllIn: return sol < mine * 0.3 ? (lead < 0 ? 3 : canBuy ? 1 : 2) : 0.5
      case Card.CashOut: return sol > mine * 0.3 ? (lead > 0 ? 3 : canSell ? 1 : 2) : 0.5
      case Card.Shield: return sol > mine * 0.3 ? 2.2 : 1
      case Card.Steal: return 2
      case Card.Short: return lead < 0 ? 2 : 1.2
      default: return 0
    }
  }
  const scores = m.offer.map(c => (c === Card.Devil && !p.devilOk ? -1 : value(c) + rnd() * 0.8))
  return m.offer[scores.indexOf(Math.max(...scores))]
}
