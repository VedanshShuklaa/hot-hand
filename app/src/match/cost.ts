/** Works out what each player's SOL cost them, from the match log, so the chart can show where they break even. */
import { Card, Ev, type LogEntry, type Match } from '../rules'

const BUYS: readonly Card[] = [Card.Buy, Card.AllIn, Card.Devil]
const SELLS: readonly Card[] = [Card.Sell, Card.CashOut]

export class Cost {
  /** Dollars spent on the SOL each player holds now. 0 means none, or that we never saw them buy it. */
  private paid = [0, 0]

  /** Takes in one new log entry, after the match has changed. */
  read(m: Match, { kind, who, card, amount }: LogEntry) {
    const { sol } = m.players[who]
    if (kind === Ev.BurnOut) this.paid[who] = 0
    else if (kind !== Ev.Play) return
    else if (BUYS.includes(card)) this.paid[who] = (this.paid[who] || Math.max(0, sol - amount)) + amount
    else if (SELLS.includes(card)) this.paid[who] *= sol / Math.max(1, sol + amount)
  }

  /** The index at which this player's SOL is worth what it cost, or 0 when they hold none. */
  breakEven(m: Match, who: number): number {
    const { sol, mark, lev } = m.players[who], paid = this.paid[who]
    if (!sol) return 0
    return paid ? mark * (1 + (paid / sol - 1) / lev) : mark
  }
}
