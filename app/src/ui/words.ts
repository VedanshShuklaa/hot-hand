/** Every sentence the game says, in one place. */
import { COINS, type Coin } from '../match/coins'
import { Card, DOLLAR, End, Phase, RULES, canPlay, shortValue, solValue, type Match } from '../rules'

export const dollars = (amount: number) => `${amount < 0 ? '−' : ''}$${Math.abs(Math.round(amount / DOLLAR))}`

export const NAMES: Record<Card, string> = {
  [Card.None]: '', [Card.Buy]: 'Buy', [Card.Sell]: 'Sell', [Card.Stay]: 'Stay', [Card.AllIn]: 'All in', [Card.CashOut]: 'Cash out',
  [Card.Short]: 'Short', [Card.Steal]: 'Steal', [Card.Shield]: 'Shield', [Card.Devil]: 'Devil', [Card.Debt]: 'Debt',
}

/** The lettering on a card, where it says more than the name. */
export const TITLES: Partial<Record<Card, string>> = { [Card.Devil]: `Devil ${RULES.leverage}x` }

export const EFFECTS: Record<Card, string> = {
  [Card.None]: '',
  [Card.Buy]: 'Put $50 in',
  [Card.Sell]: 'Take $50 out',
  [Card.Stay]: 'Play nothing. Your card on fire burns',
  [Card.AllIn]: 'Put all your cash in',
  [Card.CashOut]: 'Take everything out',
  [Card.Short]: 'Bet $50 that it falls',
  [Card.Steal]: 'Take a card from your rival',
  [Card.Shield]: "You can't lose this turn",
  [Card.Devil]: `All in, twice as fast this turn. Costs ${dollars(RULES.fee)}, plus ${RULES.interest}% of what you hold if you play it`,
  [Card.Debt]: "Can't be played. Costs what you owe the devil",
}

/** Where a player's money is right now. */
export function split(m: Match, who: number, { symbol }: Coin): string {
  const p = m.players[who], sol = solValue(p, m.index), short = shortValue(p, m.index), parts: string[] = []
  if (sol >= DOLLAR / 2) parts.push(`${dollars(sol)} in ${symbol}${p.lev > 1 ? ` at ${p.lev}x` : ''}`)
  if (short >= DOLLAR / 2) parts.push(`${dollars(short)} short`)
  if (p.cash >= DOLLAR / 2 || !parts.length) parts.push(`${dollars(p.cash)} cash`)
  if (p.owed + p.bill) parts.push(`owes ${dollars(p.owed + p.bill)}`)
  return parts.join(', ')
}

/** One line of help for this exact moment. `left` is the seconds until no card can be locked any more, `mine` the card you locked. */
export function hint(m: Match, me: number, left: number, { symbol }: Coin, mine?: Card): string {
  const p = m.players[me], rival = m.players[1 - me], burning = p.hand[0]
  if (m.phase === Phase.Over || m.phase === Phase.Wait) return ''
  if (m.phase === Phase.Deal) return m.round ? `${symbol} now moves ${m.rules.boost[m.round]} times faster.` : 'You both get the same three cards and $100.'
  if (m.phase === Phase.Draft) {
    if (!m.offer.length) return 'The devil is picking your cards.'
    if (!p.locked && !mine) return `Pick one card for round ${m.round + 2}.`
    return rival.locked ? 'Both have picked.' : 'Waiting for your rival to pick.'
  }
  const inCoin = solValue(p, m.index) > 0, canSell = p.hand.some(c => c === Card.Sell || c === Card.CashOut)
  if (p.locked || mine) return `${mine ? `${NAMES[mine]} is down.` : 'Your card is down.'} ${rival.locked || left <= 0 ? 'Both turn over at the bell.' : 'Your rival is still choosing.'}`
  if (m.turn < m.rules.turns) {
    if (burning === Card.Debt) return `Debt burns at the bell and costs you ${dollars(p.bill)}.`
    if (left <= 3 && burning) return `Play a card or lose ${NAMES[burning]}.`
    if (!m.round && !m.turn) return `Think ${symbol} goes up? Lock Buy.`
    if (!p.hand.some(c => canPlay(m, me, c))) return burning ? `Nothing to play now. Stay, and ${NAMES[burning]} burns.` : 'No cards left. Stay until the next round.'
  }
  if (inCoin && p.shield) return `Shield up. Your ${symbol} can't drop until the bell.`
  if (inCoin && p.lev > 1) return `Your ${symbol} moves twice as far until the bell.`
  if (m.turn === m.rules.turns) {
    if (inCoin) return 'No more cards this round. Your money rides the line until the bell.'
    return p.short ? 'No more cards this round. You win money while the line falls.' : "You're in cash, so nothing can happen to you before the next bell."
  }
  if (inCoin && !canSell) return `You're in ${symbol} with no Sell card. You're riding this.`
  return `${NAMES[burning]} burns at the bell unless you play a card.`
}

// --- Bets --------------------------------------------------------------------

/** An amount of SOL, from lamports. */
export const sol = (lamports: number) => `${+(lamports / 1e9).toFixed(4)} SOL`

export const aboutDuel = ({ coin, stake }: { coin: number; stake: number }) => `${COINS[coin]?.symbol ?? 'a random coin'} for ${sol(stake)}`

export const ago = (ms: number) => (ms < 90_000 ? 'just now' : ms < 3_600_000 ? `${Math.round(ms / 60_000)} minutes ago` : 'over an hour ago')

export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`

/** Where the bets go after this match. */
export function payout(m: Match, me: number, stake: number): string {
  if (m.end === End.Void) return 'Both bets go back.'
  if (m.winner < 0) return 'A draw, so both bets go back.'
  return m.winner === me ? `You win ${sol(stake * 2)}.` : 'Your rival takes both bets.'
}

