import { PublicKey, type Keypair } from '@solana/web3.js'
import type { Choice } from '../bot'
import { COINS, RANDOM_COIN, type Coin } from '../match/coins'
import { canChoose } from '../match/practice'
import type { Feed } from '../match/prices'
import type { Table } from '../match/table'
import { Card, Phase, advance, canLock, createMatch, indexAt, needsCards, step, type Match } from '../rules'
import type { TableState } from './program'
import { Failed } from './rpc'
import type { Move, Rollup } from './rollup'

/** A move that hasn't been heard of for this long isn't coming back, in milliseconds. */
const LOST = 2000
/** How often this page works by itself, in milliseconds, and how long it waits before it repeats a request, in seconds. */
const EVERY = 50, ASK_AGAIN = 0.25, READY_AGAIN = 1, HOME_AGAIN = 2
/** After asking this often without any news, the news isn't coming through. */
const UNHEARD = 4
/** The program's own times: how long it waits for the second player, and how long a finished match stays. */
const START_SECS = 60, LINGER_SECS = 3

const NOTHING_YET: Match = { ...createMatch(0, 1), phase: Phase.Wait }

/**
 * A match on the rollup. Everything you see is what the rollup said last, except that money follows
 * the live price in between. The page also does what is due there: it says you are at the table,
 * rings bells and asks for cards. The other page does the same, and so does the crank; whoever is
 * late changes nothing. A locked card goes into your private pick, and the next tick after both
 * have locked turns both over.
 */
export class LiveTable implements Table {
  readonly live = true
  match: Match = structuredClone(NOTHING_YET)
  now: number
  price = 0
  coin: Coin = COINS[0]
  mine: Choice | null = null
  lag = 0
  /** Resolves when the first cards are dealt, or when the match was called off before that. */
  readonly begun: Promise<void>

  private state: TableState | null = null
  private feed: Feed | null = null
  private begin!: () => void
  private timer: ReturnType<typeof setInterval>
  private unwatch = () => {}
  private unheard = 0
  private askAt = 0
  private sentAt = 0
  private wound = false
  /** The bell for which this page last read its own pick, after a reload. */
  private recalled = -1

  constructor(private rollup: Rollup, readonly address: PublicKey, readonly me: 0 | 1, private key: Keypair, private feeds: (coin: Coin) => Feed) {
    this.begun = new Promise(done => (this.begin = done))
    this.now = rollup.now()
    this.follow()
    this.timer = setInterval(() => this.tick(), EVERY)
  }

  /** Lets go of the table. */
  close() {
    clearInterval(this.timer)
    this.unwatch()
  }

  get stopped() { return !!this.feed?.stopped && this.match.phase !== Phase.Over }

  /** Starts to follow the table, which begins with reading it. */
  private follow() {
    this.unwatch()
    this.unheard = 0
    this.unwatch = this.rollup.watch(this.address, t => this.hear(t))
  }

  tick() {
    const m = this.match
    this.now = this.rollup.now()
    // Before the first live price, a table that hasn't begun has no price of its own: its 1 is a placeholder.
    this.price = this.feed?.read(this.now) || (m.phase === Phase.Wait ? 0 : m.price)
    if (m.phase !== Phase.Over) m.index = indexAt(m, this.price)
    this.doWhatIsDue()
  }

  lock(card: Card, target: Card = Card.None) {
    const { match: m, me } = this
    if (this.mine || !canChoose(m, me, card, target) || !canLock(m, me, this.now)) return false
    const mine: Choice = { card, target }, back = () => { if (this.mine === mine && !this.match.players[me].locked) this.mine = null }
    this.mine = mine
    this.sentAt = performance.now()
    setTimeout(back, LOST)
    // The table hears of the lock with the next tick, so this page asks for one straight away.
    void this.send({ do: 'lock', who: me, step: step(m), choice: mine })
      .then(() => this.send({ do: 'tick', feed: new PublicKey(this.coin.feed) }).catch(() => {}), back)
    return true
  }

  private send(move: Move) { return this.rollup.send(this.key, this.address, move) }

  // --- News ------------------------------------------------------------------

  private hear(t: TableState) {
    const before = this.match, m = t.match, mine = m.players[this.me]
    this.unheard = 0
    // The result stays as it was, whatever becomes of the table.
    if (before.phase === Phase.Over) return
    this.state = t
    this.match = m
    if (t.coin !== RANDOM_COIN) {
      this.coin = COINS[t.coin]
      this.feed ??= this.feeds(this.coin)
    }
    if (m.phase !== before.phase || step(m) !== step(before)) this.mine = null
    if (mine.locked) {
      if (this.sentAt) this.lag = Math.round(performance.now() - this.sentAt)
      this.sentAt = 0
      if (!this.mine) this.recall(step(m))
    }
    if (m.phase !== Phase.Wait) this.begin()
    if (m.phase === Phase.Over) this.unwatch()
    this.tick()
  }

  /** After a reload this page doesn't know what it locked, but its private pick does. */
  private recall(at: number) {
    if (this.recalled === at) return
    this.recalled = at
    void this.rollup.pick(this.key, this.address, this.me).then(pick => {
      if (pick && pick.step === at && step(this.match) === at && !this.mine) this.mine = pick.choice
    }, () => { this.recalled = -1 })
  }

  // --- Work ------------------------------------------------------------------

  private doWhatIsDue() {
    const { now, state, match: m } = this
    if (!state || now < this.askAt) return
    if (!this.wound && state.coin !== RANDOM_COIN && m.phase !== Phase.Over) {
      this.wound = true
      // When the other page was first, the answer is no, and that is fine.
      void this.send({ do: 'wind' }).catch(e => { if (!(e instanceof Failed)) this.wound = false })
    }
    const move = this.due(state)
    if (!move) return
    this.askAt = now + (move.do === 'ready' ? READY_AGAIN : move.do === 'finish' ? HOME_AGAIN : ASK_AGAIN)
    if (m.phase !== Phase.Over && ++this.unheard > UNHEARD) this.follow()
    const gone = () => { if (move.do === 'finish') this.close() }
    void this.send(move).then(gone, e => { if (e instanceof Failed) gone() })
  }

  /** What the rollup has to be told now, if anything. */
  private due({ ready, since, over, coin }: TableState): Move | null {
    const { now, me, match: m, price, feed } = this, tick: Move = { do: 'tick', feed: new PublicKey(this.coin.feed) }
    // One page holds back a little, so both don't keep sending the same thing.
    const patient = now - me * ASK_AGAIN
    if (m.phase === Phase.Over) return patient >= over + LINGER_SECS + 1 ? { do: 'finish' } : null
    if (m.phase === Phase.Wait) {
      if (!ready[me]) return { do: 'ready', who: me }
      if (!ready[1 - me]) return patient >= since + START_SECS ? tick : null
      return coin === RANDOM_COIN ? { do: 'roll' } : tick
    }
    const ahead = structuredClone(m)
    advance(ahead, patient, price, feed?.at ?? patient)
    if (ahead.seq !== m.seq || ahead.phase !== m.phase) return tick
    return needsCards(m) ? { do: 'roll' } : null
  }
}
