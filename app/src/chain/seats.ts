/** What this browser has to remember about a duel with your money in it. Without the key you couldn't play. */
import { Keypair } from '@solana/web3.js'

export interface Seat {
  duel: string
  me: 0 | 1
  /** Plays your cards and can do nothing else. It never holds any money. */
  key: Keypair
  /** The wallet that paid for it. */
  wallet: string
  /** For the link to a friend, so you can copy it again. */
  secret: string
  /** When it was taken, in milliseconds. */
  at: number
  /** Whether it was taken in this tab. */
  here: boolean
}

const PREFIX = 'hot-hand seat ', HERE = 'hot-hand here'
const name = ({ duel, me }: Pick<Seat, 'duel' | 'me'>) => `${PREFIX}${duel} ${me}`

/** Browsers can be told to keep nothing. Then a reload loses the match, but you can still play. */
const attempt = <T>(work: () => T): T | null => { try { return work() } catch { return null } }

export class Seats {
  constructor(private kept: Storage, private tab: Storage) {}

  /** Makes a key for a duel and remembers it. Do this before any money moves. */
  async take(duel: string, me: 0 | 1, wallet: string, secret = ''): Promise<Seat> {
    const seat = { duel, me, key: await Keypair.generate(), wallet, secret, at: Date.now(), here: true }
    attempt(() => this.kept.setItem(name(seat), JSON.stringify({ key: [...seat.key.secretKey], wallet, secret, at: seat.at })))
    attempt(() => this.tab.setItem(HERE, name(seat)))
    return seat
  }

  /** Every seat this browser knows about. */
  async all(): Promise<Seat[]> {
    const here = attempt(() => this.tab.getItem(HERE))
    const names = attempt(() => Array.from({ length: this.kept.length }, (_, i) => this.kept.key(i) ?? '').filter(n => n.startsWith(PREFIX))) ?? []
    const seats = await Promise.all(names.map(async n => {
      const [duel, me] = n.slice(PREFIX.length).split(' '), { key, ...rest } = JSON.parse(this.kept.getItem(n)!) as Pick<Seat, 'wallet' | 'secret' | 'at'> & { key: number[] }
      return { ...rest, duel, me: +me as 0 | 1, key: await Keypair.fromSecretKey(Uint8Array.from(key)), here: n === here }
    }))
    return seats.sort((a, b) => +b.here - +a.here)
  }

  forget(seat: Pick<Seat, 'duel' | 'me'>) { attempt(() => this.kept.removeItem(name(seat))) }
}
