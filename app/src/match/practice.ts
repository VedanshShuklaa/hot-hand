import type { Choice } from '../bot'
import { Card, Phase, RULES, advance, canPlay, createMatch, deal, lock, needsCards, show, type Match, type Rules } from '../rules'
import { COINS, type Coin } from './coins'
import type { Feed } from './prices'
import { Rival } from './rival'
import type { Table } from './table'

/** Seconds until the next cards arrive. On the rollup that is how long the randomness takes. */
const CARDS_AFTER = 0.9

/** Whether this card is yours to choose right now. Whether it is too late for that is up to the rules. */
export const canChoose = (m: Match, who: number, card: Card, target: Card) =>
  m.phase === Phase.Draft ? m.offer.includes(card) : canPlay(m, who, card, target) && (card !== Card.Steal || !!target)

/** A match against the practice rival, with the rules running in the page. */
export class PracticeTable implements Table {
  readonly me = 0
  readonly match: Match
  now = 0
  price: number
  /** What both players chose for the next bell. */
  private chosen: (Choice | null)[] = [null, null]
  private rival: Rival

  constructor(private feed: Feed, private rnd: () => number = Math.random, readonly coin: Coin = COINS[0], rules: Rules = RULES) {
    this.price = feed.read(0)
    this.match = createMatch(0, this.price, rules)
    this.rival = new Rival(1, rnd)
  }

  get live() { return this.feed.live }
  get mine() { return this.chosen[0] }

  tick(seconds: number) {
    // A hidden page stops drawing, so a long gap means nobody was looking: pause instead of skipping ahead.
    this.now += Math.min(seconds, 0.1)
    this.price = this.feed.read(this.now)
    const { match: m, now, price, chosen } = this, about = [m.round, m.turn, m.phase].join()
    chosen.forEach((c, who) => { if (c) show(m, who, c.card, c.target, now) })
    advance(m, now, price)
    if ([m.round, m.turn, m.phase].join() !== about) this.chosen = [null, null]
    if (needsCards(m) && now >= m.bell - m.rules.seedSecs + CARDS_AFTER) deal(m, Uint8Array.from({ length: 32 }, () => Math.floor(this.rnd() * 256)), now)
    const choice = this.rival.decide(m, now)
    if (choice && lock(m, 1, now)) this.chosen[1] = choice
  }

  lock(card: Card, target: Card = Card.None) {
    if (!canChoose(this.match, this.me, card, target) || !lock(this.match, this.me, this.now)) return false
    this.chosen[0] = { card, target }
    return true
  }
}
