/** A rollup in memory. It does what programs/hot-hand does, at the far end of a slow line. */
import { PublicKey, type Keypair } from '@solana/web3.js'
import type { Choice } from '../src/bot'
import type { TableState } from '../src/chain/program'
import { Refused } from '../src/chain/rpc'
import type { Move, Rollup } from '../src/chain/rollup'
import { COINS, RANDOM_COIN } from '../src/match/coins'
import { Card, Phase, advance, createMatch, deal, lock, needsCards, show, step, type Match } from '../src/rules'

/** A match that hasn't begun, as the program first stores it. */
export const waiting = (): Match => ({ ...createMatch(0, 1), phase: Phase.Wait, bell: 0, price: 0, anchor: 0 })
const copy = (t: TableState): TableState => structuredClone(t)

export class FakeRollup implements Rollup {
  price = 5_600_000_000
  /** One way, in milliseconds. */
  delay = 60
  /** Nothing gets through in either direction. */
  cut = false
  /** Changes are not passed on. Reading a table still works. */
  mute = false
  /** How long the randomness takes, in milliseconds. */
  chance = 300
  /** When the oracle last had a price. Follows the clock unless it is set. */
  published: number | null = null
  table: TableState
  readonly address = new PublicKey(new Uint8Array(32).fill(7))
  readonly sent: { who: string; move: Move }[] = []
  /** The finished table has gone back to Solana. */
  home = false
  private ears = new Set<(t: TableState) => void>()
  private random = 1
  private wound = false
  /** Each player's private pick: what they locked last, for which bell and when. */
  private picks: ({ step: number; choice: Choice; at: number } | null)[] = [null, null]

  constructor(keys: [Keypair, Keypair], coin = 0) {
    const names = keys.map(k => String(k.publicKey.toBase58())) as [string, string]
    this.table = { duel: 'duel', coin, wallets: ['A', 'B'], keys: names, ready: [false, false], since: 0, asked: 0, over: 0, match: waiting() }
  }

  /** The price of every coin, as the pages see it. */
  feed = () => { const rollup = this; return { live: true, read: () => rollup.price, get at() { return rollup.publishedAt }, get stopped() { return rollup.published !== null && rollup.now() - rollup.published > 3 } } }
  private get publishedAt() { return this.published ?? Math.floor(this.now()) }
  now() { return Date.now() / 1000 }
  passed(seconds: number) { return this.now() >= seconds + 0.05 }
  watch(_: PublicKey, heard: (t: TableState) => void) {
    this.ears.add(heard)
    void (async () => { await this.line(); const t = copy(this.table); await this.line(); if (this.ears.has(heard)) heard(t) })()
    return () => void this.ears.delete(heard)
  }
  async pick(player: Keypair, _: PublicKey, who: number) {
    await this.line()
    const pick = this.table.keys[who] === player.publicKey.toBase58() ? this.picks[who] : null
    await this.line()
    return pick && { step: pick.step, choice: pick.choice }
  }
  async send(player: Keypair, _: PublicKey, move: Move) {
    const who = player.publicKey.toBase58()
    this.sent.push({ who, move })
    await this.line()
    const refused = await this.run(who, move)
    await this.line()
    if (refused) throw new Refused(refused)
  }

  /** What the program does with a call. Returns why it refuses. */
  async run(who: string, move: Move): Promise<number | null> {
    const t = this.table, m = t.match, now = Math.floor(this.now()), seat = t.keys.indexOf(who), refuse = (name: 'NotNow' | 'WrongTurn' | 'NotInvited') => Refused[name]
    switch (move.do) {
      case 'ready':
        if (m.phase !== Phase.Wait) return refuse('NotNow')
        t.ready[seat] = true
        t.since ||= now
        break
      case 'lock':
        // Only the pick changes. The table hears of it with the next tick.
        if (t.keys[move.who] !== who) return refuse('NotNow')
        this.picks[move.who] = { step: move.step, choice: move.choice, at: now }
        break
      case 'tick': this.tick(); break
      case 'roll': {
        const drawing = m.phase === Phase.Wait && t.ready.every(Boolean) && t.coin === RANDOM_COIN, about = m.round
        if ((!drawing && !needsCards(m)) || now < t.asked + 2) break
        t.asked = now
        setTimeout(() => {
          if (drawing) t.coin = this.seed()[0] % COINS.length
          else if (m.round === about) deal(m, this.seed(), Math.floor(this.now()))
          this.tell()
        }, this.chance)
        break
      }
      case 'wind':
        if (this.wound || t.coin === RANDOM_COIN) return refuse('NotNow')
        this.wound = true
        this.crank()
        break
      case 'finish': if (t.over && now >= t.over + 3) this.home = true
    }
    this.tell()
    return null
  }

  private tick() {
    const t = this.table, now = Math.floor(this.now())
    if (t.match.phase !== Phase.Wait) {
      this.take(now)
      advance(t.match, now, this.price, this.publishedAt)
    }
    else if (t.ready.every(Boolean) && t.coin !== RANDOM_COIN) t.match = createMatch(now, this.price)
    else if (t.since && now >= t.since + 60) Object.assign(t.match, { phase: Phase.Over, end: 3 })
    if (t.match.phase === Phase.Over) t.over ||= now
  }
  /** Takes the cards in both picks, as the program's tick does. */
  private take(now: number) {
    const m = this.table.match, at = step(m)
    this.picks.forEach((p, who) => { if (p && p.step === at && p.at > 0 && !m.players[who].locked) lock(m, who, p.at) })
    this.picks.forEach((p, who) => {
      const player = m.players[who]
      if (p && p.step === at && player.locked && player.shown === Card.None) show(m, who, p.choice.card, p.choice.target, now)
    })
  }
  private crank() {
    const timer = setInterval(() => {
      this.tick()
      this.tell()
      if (this.table.over && Math.floor(this.now()) >= this.table.over + 3) { this.home = true; clearInterval(timer) }
    }, 500)
  }
  private seed() { return Uint8Array.from({ length: 32 }, () => (this.random = (this.random * 16807) % 2147483647) % 256) }
  private line() { return this.cut ? new Promise<void>(() => {}) : new Promise<void>(done => setTimeout(done, this.delay)) }
  private tell() {
    if (this.cut || this.mute) return
    const news = copy(this.table)
    setTimeout(() => this.ears.forEach(heard => heard(copy(news))), this.delay)
  }
}
