import { chooseCard, choosePick, type Choice } from '../bot'
import { Card, Phase, canLock, type Match } from '../rules'

/** The practice rival's mind. Like a person, it takes a moment before it locks its one card. */
export class Rival {
  /** Which bell it is thinking about, and when it will act. */
  private about = ''
  private acts = 0

  constructor(private who: number, private rnd: () => number = Math.random) {}

  /** The card it locks now, if any. */
  decide(m: Match, now: number): Choice | null {
    const { who, rnd } = this, picking = m.phase === Phase.Draft
    if (!canLock(m, who, now)) return null
    const about = [m.phase, m.round, m.turn].join()
    if (about !== this.about) {
      this.about = about
      this.acts = now + (picking ? 2 + rnd() * 3.5 : 1.6 + rnd() * 5.2)
    }
    if (now < this.acts) return null
    this.acts = Infinity
    return picking ? { card: choosePick(m, who, rnd), target: Card.None } : chooseCard(m, who, rnd)
  }
}
