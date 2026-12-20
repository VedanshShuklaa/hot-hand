/** Everything around a match: offering a duel, accepting one, finding your way back, and what becomes of the bets. */
import { Keypair, PublicKey } from '@solana/web3.js'
import type { Coin } from '../match/coins'
import type { Feed } from '../match/prices'
import type { Bank } from './bank'
import type { Invite } from './invite'
import { LiveTable } from './live'
import { Stage, duelAddress, hex, tableAddress, unhex, type Duel } from './program'
import type { Rollup } from './rollup'
import { Failed } from './rpc'
import type { Seat, Seats } from './seats'
import type { Wallet } from './wallet'

/** How often to look at Solana, in milliseconds. */
const LOOK = 1500
/** Servers don't all know the same at once. A duel is gone when it was missing this many times in a row. */
const MISSING = 3
/** A payment that isn't on Solana after this long never will be, in milliseconds. */
const NEVER = 5 * 60_000
/** The program gives the bets back when a match has been away for this long, in seconds. */
const REFUND_AFTER = 3600
/** A finished match pays out by itself. After this long, someone has to ask for it, in milliseconds. */
const PAID_WITHIN = 8000

export interface Offer { address: PublicKey; invite: Invite }

export interface Unfinished {
  duel: Duel
  /**
   * open: nobody has accepted. playing: the match is on the rollup. back: it is over, but wasn't
   * paid out. lost: it has been away for so long that both bets can be taken back.
   */
  now: 'open' | 'playing' | 'back' | 'lost'
  /** Only with this can you play. The browser that locked the bet has it. */
  seat?: Seat
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

export class Lobby {
  constructor(private bank: Pick<Bank, keyof Bank>, private rollup: Rollup, private seats: Seats, private feeds: (coin: Coin) => Feed) {}

  /** Locks your bet until someone matches it. For a friend, nobody can do that without the link. */
  async offer(wallet: Wallet, { coin, stake, friend }: { coin: number; stake: number; friend: boolean }): Promise<Offer> {
    const made = Date.now(), address = await duelAddress(wallet.address, made), duel = address.toBase58()
    const secret = friend ? hex(crypto.getRandomValues(new Uint8Array(32))) : '', invite = friend ? (await Keypair.fromSeed(unhex(secret))).publicKey : PublicKey.default
    await this.pay(wallet, duel, 0, secret, key => this.bank.create(wallet, { made, coin, stake, key, invite }))
    return { address, invite: { duel, secret } }
  }

  /** Locks the same bet and sits down. */
  async accept(wallet: Wallet, duel: Duel, secret = ''): Promise<LiveTable> {
    const invite = secret ? await Keypair.fromSeed(unhex(secret)) : undefined
    return this.sit(duel, await this.pay(wallet, duel.address.toBase58(), 1, secret, key => this.bank.accept(wallet, duel, key, invite)))
  }

  /** The key that plays your cards is stored before the money moves, or a reload at the wrong moment would cost you the match. */
  private async pay(wallet: Wallet, duel: string, me: 0 | 1, secret: string, transfer: (key: PublicKey) => Promise<unknown>) {
    const seat = await this.seats.take(duel, me, wallet.address.toBase58(), secret)
    try { await transfer(seat.key.publicKey) } catch (e) {
      // Any other failure may still turn out to have worked.
      if (e instanceof Failed) this.seats.forget(seat)
      throw e
    }
    return seat
  }

  async sit(duel: Duel, seat: Seat) { return new LiveTable(this.rollup, await tableAddress(duel.address), seat.me, seat.key, this.feeds) }

  /** Waits at your own duel until someone has accepted it. Null when it was taken back, or when `stop` says so. */
  async taken(address: PublicKey, stop: () => boolean): Promise<LiveTable | null> {
    for (let missing = 0; missing < MISSING && !stop(); await wait(LOOK)) {
      const duel = await this.bank.read(address).catch(() => undefined)
      missing = duel === null ? missing + 1 : 0
      if (duel?.stage !== Stage.Playing) continue
      const seat = (await this.seats.all()).find(s => s.duel === address.toBase58() && s.me === 0)
      return seat ? this.sit(duel, seat) : null
    }
    return null
  }

  /** Duels anyone may accept, apart from your own. */
  async open(me?: PublicKey): Promise<Duel[]> { return (await this.bank.open()).filter(d => d.players[0] !== me?.toBase58()) }
  read(address: PublicKey) { return this.bank.read(address) }

  /** Your duels that still have money in them: the ones this browser plays, and with a wallet all of its others. */
  async unfinished(wallet?: PublicKey): Promise<Unfinished[]> {
    const { bank, seats } = this
    const here = (await Promise.all((await seats.all()).map(async seat => {
      const duel = await bank.read(new PublicKey(seat.duel)), mine = duel?.players[seat.me] === seat.wallet
      if (!mine && Date.now() - seat.at > NEVER) seats.forget(seat)
      return mine ? [{ duel: duel!, seat }] : []
    }))).flat()
    const others = (wallet ? await bank.of(wallet) : []).filter(d => !here.some(h => h.duel.address.equals(d.address))).map(duel => ({ duel, seat: undefined }))
    return (await Promise.all([...here, ...others].map(async u => {
      const now = await this.state(u.duel)
      return now ? [{ ...u, now }] : []
    }))).flat()
  }
  private async state(duel: Duel): Promise<Unfinished['now'] | null> {
    if (duel.stage !== Stage.Playing) return duel.stage === Stage.Open ? 'open' : null
    if (await this.bank.result(duel)) return 'back'
    return Date.now() / 1000 > duel.accepted + REFUND_AFTER ? 'lost' : 'playing'
  }

  /** Waits for the bets to be paid out. False when someone has to ask for it, with `collect`. */
  async payout(duel: Duel, stop: () => boolean): Promise<boolean> {
    for (let missing = 0, back = 0; !stop() && back * LOOK < PAID_WITHIN; await wait(LOOK)) {
      const [left, result] = await Promise.all([this.bank.read(duel.address), this.bank.result(duel)]).catch(() => [undefined, null])
      missing = left === null ? missing + 1 : 0
      if (missing >= MISSING) return true
      if (left && result) back++
    }
    return false
  }

  async cancel(wallet: Wallet, duel: Duel) { await this.bank.cancel(wallet, duel); this.forget(duel) }
  async collect(wallet: Wallet, duel: Duel) { await this.bank.settle(wallet, duel); this.forget(duel) }
  async refund(wallet: Wallet, duel: Duel) { await this.bank.refund(wallet, duel); this.forget(duel) }
  private forget({ address }: Duel) { for (const me of [0, 1] as const) this.seats.forget({ duel: address.toBase58(), me }) }
}
