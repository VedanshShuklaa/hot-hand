/**
 * The servers the game talks to. The VITE_ settings in .env.localnet point all of it at a chain
 * on your own machine, which local/run.sh starts.
 */
import { PublicKey } from '@solana/web3.js'
import type { Coin } from '../match/coins'
import { LiveFeed } from '../match/prices'
import { Bank } from './bank'
import { connectRollup } from './connect'
import { Lobby } from './lobby'
import { privateSender } from './login'
import { Rpc } from './rpc'
import { Seats } from './seats'
import { Wire } from './wire'

const env = import.meta.env as Record<string, string | undefined>
/** MagicBlock's private rollup on devnet, which runs in a TEE. The live prices always come from here. */
const HOME = 'https://devnet-tee.magicblock.app'
export const ROLLUP = env.VITE_ROLLUP ?? HOME
const ROLLUP_WIRE = env.VITE_ROLLUP_WIRE ?? ROLLUP.replace(/^http/, 'ws')
export const SOLANA = env.VITE_SOLANA ?? 'https://api.devnet.solana.com'
/** True when everything runs on this machine, with play money. */
export const LOCAL = !!env.VITE_SOLANA

/** Where anyone can look at a duel and every payment it made. */
export const explorer = (address: PublicKey) => `https://explorer.solana.com/address/${address.toBase58()}?cluster=${LOCAL ? `custom&customUrl=${encodeURIComponent(SOLANA)}` : 'devnet'}`

let prices: Wire | undefined
const feeds = new Map<string, LiveFeed>()

/** The live price of a coin. One connection carries all of them. */
export function feed(coin: Coin): LiveFeed {
  prices ??= new Wire(HOME.replace(/^http/, 'ws'))
  let found = feeds.get(coin.symbol)
  if (!found) feeds.set(coin.symbol, (found = new LiveFeed(prices, coin)))
  return found
}

/** Connects to Solana and to the rollup. `seats` is where keys are kept: the browser's storage, unless told otherwise. */
export async function openLobby(seats?: Seats): Promise<{ lobby: Lobby; solana: Rpc }> {
  const solana = new Rpc(SOLANA, 'confirmed'), wire = new Wire(ROLLUP_WIRE)
  // A rollup on your own machine has its own queue for randomness and its own fee vault.
  const swap: Record<string, PublicKey> = {}
  if (env.VITE_QUEUE) swap.oracle_queue = new PublicKey(env.VITE_QUEUE)
  if (env.VITE_FEE_VAULT) swap.magic_fee_vault = new PublicKey(env.VITE_FEE_VAULT)
  // The private rollup takes transactions only from a key that has logged in. One on this machine doesn't ask.
  const rollup = await connectRollup(wire, new Rpc(ROLLUP, 'processed'), swap, LOCAL ? undefined : privateSender(ROLLUP))
  return { lobby: new Lobby(new Bank(solana), rollup, seats ?? new Seats(localStorage, sessionStorage), feed), solana }
}
