/** Where the price of a coin comes from: MagicBlock's oracle on devnet, or a recording of it. */
import type { Wire } from '../chain/wire'
import type { Coin } from './coins'

export interface Feed {
  readonly live: boolean
  /** True when live prices haven't been coming in for a few seconds. */
  readonly stopped?: boolean
  /** When the price was published, in seconds. Recordings don't say. */
  readonly at?: number
  /** Price in hundred-millionths of a dollar. Recordings play from the given second. */
  read(seconds: number): number
}

const PRICE_AT = 73
/** Where the publish time is stored in it. */
export const TIME_AT = 93

/** Reads a price and its publish time, in seconds, out of the oracle account. */
export function readPrice(bytes: Uint8Array): { price: number; at: number } | null {
  if (bytes.length < TIME_AT + 8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset), price = Number(view.getBigInt64(PRICE_AT, true))
  return price > 0 ? { price, at: Number(view.getBigInt64(TIME_AT, true)) } : null
}

/** Plays recorded prices forwards, then backwards, so it never runs out or jumps. */
export class Recording implements Feed {
  readonly live = false
  private readonly prices: number[]
  constructor(windows: readonly (readonly number[])[], private hz: number, scale: number, pick = 0) {
    let sum = 0
    this.prices = windows[pick % windows.length].map(step => (sum += step) * scale)
  }
  read(seconds: number) {
    const last = this.prices.length - 1, t = (seconds * this.hz) % (last * 2), at = t <= last ? t : last * 2 - t
    const i = Math.min(last - 1, Math.floor(at + 1e-9)), part = at - i
    return Math.round(this.prices[i] + (this.prices[i + 1] - this.prices[i]) * part)
  }
}

/** Follows the live price of one coin. */
export class LiveFeed implements Feed {
  readonly live = true
  at = 0
  private price = 0
  private heardAt = -Infinity
  private heard = Promise.withResolvers<true>()

  constructor(wire: Wire, coin: Coin) {
    wire.watch(coin.feed, bytes => {
      const update = readPrice(bytes)
      if (!update) return
      Object.assign(this, update)
      this.heardAt = performance.now()
      this.heard.resolve(true)
    })
  }

  /** 0 until the first price has come. */
  read() { return this.price }
  get stopped() { return performance.now() - this.heardAt > 3000 }
  /** Waits for the first price. False when it takes longer than this, in milliseconds. */
  first(patience: number): Promise<boolean> {
    return Promise.race([this.heard.promise, new Promise<false>(done => setTimeout(() => done(false), patience))])
  }
}
