/** What a match needs from the rollup. Tests use one that lives in memory. */
import type { Keypair, PublicKey } from '@solana/web3.js'
import type { Choice } from '../bot'
import type { TableState } from './program'

export type Move =
  /** Says you are at seat `who`, and makes your pick private. */
  | { do: 'ready'; who: number }
  /** Locks a card for the bell with this number. It goes into your pick, which only you can read. */
  | { do: 'lock'; who: number; step: number; choice: Choice }
  /** Brings the match up to date with the price of its coin. */
  | { do: 'tick'; feed: PublicKey }
  /** Asks for randomness if the match needs some. */
  | { do: 'roll' }
  /** Schedules ticks, so the match ends and pays out when both pages are gone. */
  | { do: 'wind' }
  /** Sends a finished match back to Solana. */
  | { do: 'finish' }

export interface Rollup {
  /** The time there, in seconds. */
  now(): number
  /** True once its clock has reached this second for certain. */
  passed(seconds: number): boolean
  /** Calls back with the table and with every change, until the returned function is called. */
  watch(table: PublicKey, heard: (t: TableState) => void): () => void
  /** What this key locked last at seat `who`, read from its private pick. Only that key may read it. */
  pick(player: Keypair, table: PublicKey, who: number): Promise<{ step: number; choice: Choice } | null>
  /** Signs a move with this key and sends it. Rejects with `Failed` when it was turned down. */
  send(player: Keypair, table: PublicKey, move: Move): Promise<void>
}
