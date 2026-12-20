import { PublicKey, type Keypair } from '@solana/web3.js'
import type { Choice } from '../bot'
import { COINS, RANDOM_COIN, type Coin } from '../match/coins'
import { canChoose } from '../match/practice'
import type { Feed } from '../match/prices'
import type { Table } from '../match/table'
import { Card, Phase, advance, canLock, createMatch, indexAt, needsCards, step, type Match } from '../rules'
import { fingerprint, type TableState } from './program'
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
 * rings bells, asks for cards and shows what you locked. The other page does the same, and so does
 * the crank; whoever is late changes nothing.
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
  private showAt = 0
  private sentAt = 0
  private wound = false
  /** What you could lock before the next bell, by fingerprint, and the salt that goes with it. */
  private prints = new Map<string, Choice>()
  private salt: Uint8Array = new Uint8Array(32)
  private about = ''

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
    this.price = this.feed?.read(this.now) || m.price
    if (m.phase !== Phase.Over) m.index = indexAt(m, this.price)
    this.showMine()
    this.doWhatIsDue()
  }

  lock(card: Card, target: Card = Card.None) {
    const { match: m, me } = this, choice = [...this.prints].find(([, c]) => c.card === card && c.target === target)
    if (this.mine || !choice || !canChoose(m, me, card, target) || !canLock(m, me, this.now)) return false
    const [print, mine] = choice, back = () => { if (this.mine === mine && !this.match.players[me].locked) this.mine = null }
    this.mine = mine
    this.sentAt = performance.now()
    setTimeout(back, LOST)
    void this.send({ do: 'lock', step: step(m), print }).catch(back)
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
      this.mine ??= this.prints.get(t.locks[this.me]) ?? null
      if (this.sentAt) this.lag = Math.round(performance.now() - this.sentAt)
      this.sentAt = 0
    }
    const about = [m.phase, step(m), m.offer, mine.hand, m.players[1 - this.me].hand].join(';')
    if (about !== this.about) void this.prepare((this.about = about))
    if (m.phase !== Phase.Wait) this.begin()
    if (m.phase === Phase.Over) this.unwatch()
    this.tick()
  }

  /**
   * Works out the fingerprint of everything you could lock before the next bell. The salt comes from
   * your key, so after a reload the page can still tell which card is the locked one.
   */
  private async prepare(about: string) {
    const { match: m, me, key, address } = this, at = step(m), drafting = m.phase === Phase.Draft
    const targets = (card: Card): Card[] => (card === Card.Steal && !drafting ? m.players[1 - me].hand : [Card.None])
    // Stay is never in a hand, and can be locked in every turn.
    const choices = (drafting ? m.offer : [...m.players[me].hand, Card.Stay]).flatMap(card => targets(card).map(target => ({ card, target })))
    const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from([...key.secretKey.slice(0, 32), ...address.toBytes(), at])))
    const prints = new Map(await Promise.all(choices.map(async c => [await fingerprint(address, at, me, c, salt), c] as const)))
    if (this.about !== about) return
    Object.assign(this, { salt, prints })
    if (this.match.players[me].locked) this.mine ??= prints.get(this.state!.locks[me]) ?? null
  }

  // --- Work ------------------------------------------------------------------

  /** Shows your locked card as soon as your rival can't answer to it any more. */
  private showMine() {
    const { match: m, me, mine, now } = this, { locked, shown } = m.players[me]
    if (!mine || !locked || shown || now < this.showAt) return
    if (!m.players[1 - me].locked && !this.rollup.passed(m.bell - m.rules.showSecs)) return
    this.showAt = now + ASK_AGAIN
    void this.send({ do: 'show', step: step(m), choice: mine, salt: this.salt }).catch(() => {})
  }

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
      if (!ready[me]) return { do: 'ready' }
      if (!ready[1 - me]) return patient >= since + START_SECS ? tick : null
      return coin === RANDOM_COIN ? { do: 'roll' } : tick
    }
    const ahead = structuredClone(m)
    advance(ahead, patient, price, feed?.at ?? patient)
    if (ahead.seq !== m.seq || ahead.phase !== m.phase) return tick
    return needsCards(m) ? { do: 'roll' } : null
  }
}
