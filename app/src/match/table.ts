import type { Card, Match } from '../rules'
import type { Choice } from '../bot'
import type { Coin } from './coins'

/** A seat at a match. The screen plays through this and doesn't know whether the rules run here or on the rollup. */
export interface Table {
  /** Which player you are, 0 or 1. */
  readonly me: number
  readonly match: Match
  /** The coin whose price the line follows. */
  readonly coin: Coin
  /** Seconds, on the same clock as match.bell. */
  readonly now: number
  readonly price: number
  /** True while real prices are coming in, false for a recording. */
  readonly live: boolean
  /** True while live prices aren't coming in. No bell rings until they are back. */
  readonly stopped?: boolean
  /** The card you locked for the next bell. Only this page knows it. */
  readonly mine: Choice | null
  /** On the rollup: how long your last lock took to come back, in milliseconds. 0 before the first one. */
  readonly lag?: number
  tick(seconds: number): void
  /** Chooses a card from your hand, or during the draft from the offer. False when that isn't allowed right now. */
  lock(card: Card, target?: Card): boolean
}
