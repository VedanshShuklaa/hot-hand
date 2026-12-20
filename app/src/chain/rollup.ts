/** What a match needs from the rollup. Tests use one that lives in memory. */
import type { Keypair, PublicKey } from '@solana/web3.js'
import type { Choice } from '../bot'
import type { TableState } from './program'

export type Move =
  /** Says you are at the table. */
  | { do: 'ready' }
  /** Locks a card by its fingerprint, for the bell with this number. */
  | { do: 'lock'; step: number; print: string }
  /** Shows what you locked. */
  | { do: 'show'; step: number; choice: Choice; salt: Uint8Array }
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
  /** Signs a move with this key and sends it. Rejects with `Failed` when it was turned down. */
  send(player: Keypair, table: PublicKey, move: Move): Promise<void>
}
