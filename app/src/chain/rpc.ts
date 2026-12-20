/** Questions and transactions for a server over HTTP: one of Solana's, or a rollup. */
import type { PublicKey } from '@solana/web3.js'
import idl from './hot_hand.json'

/** A question without an answer for this long has failed, in milliseconds. */
const PATIENCE = 5000
/** Servers forget a blockhash after about a minute, so take a new one well before that, in milliseconds. */
const HASH_AGE = 20_000

const code = (name: string) => idl.errors.find(e => e.name === name)!.code

/** The server answered, and the answer is no. Asking the same again won't help. */
export class Failed extends Error {}

/** The program's reason for turning a call down. */
export class Refused extends Failed {
  static readonly Taken = code('Taken')
  static readonly Changed = code('Changed')
  static readonly NotInvited = code('NotInvited')
  static readonly NotNow = code('NotNow')
  static readonly WrongTurn = code('WrongTurn')
  constructor(readonly code: number) { super(idl.errors.find(e => e.code === code)?.msg ?? `The program answered with error ${code}`) }
}

/** What a server says about a transaction that didn't work. */
export type TxError = { InstructionError?: [number, { Custom?: number } | string] } | string | null
export const refusal = (err: TxError | undefined, message: string) => {
  const reason = typeof err === 'object' ? err?.InstructionError?.[1] : undefined
  return typeof reason === 'object' && reason.Custom !== undefined ? new Refused(reason.Custom) : new Failed(message)
}

export interface Stored { owner: string; lamports: number; data: [string, string] }
export interface Account { owner: string; bytes: Uint8Array; slot: number }

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0))
export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))

export class Rpc {
  private hash?: Promise<string>
  private takenAt = -Infinity

  constructor(readonly url: string, readonly commitment: 'processed' | 'confirmed') {}

  async ask<T>(method: string, params: unknown[]): Promise<T> {
    const cut = new AbortController(), timer = setTimeout(() => cut.abort(), PATIENCE)
    try {
      const reply = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: cut.signal })
      const { result, error } = (await reply.json()) as { result: T; error?: { message: string; data?: { err?: TxError } } }
      if (error) throw refusal(error.data?.err, error.message)
      return result
    } finally { clearTimeout(timer) }
  }

  async account(address: PublicKey | string): Promise<Account | null> {
    const { context, value } = await this.ask<{ context: { slot: number }; value: Stored | null }>('getAccountInfo', [String(address), { encoding: 'base64', commitment: this.commitment }])
    return value && { owner: value.owner, bytes: fromBase64(value.data[0]), slot: context.slot }
  }

  /** A blockhash that is new enough for a transaction. Calling this early saves the wait later. */
  recentHash(): Promise<string> {
    if (!this.hash || performance.now() - this.takenAt > HASH_AGE) {
      this.takenAt = performance.now()
      this.hash = this.ask<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: this.commitment }]).then(r => r.value.blockhash)
      this.hash.catch(() => (this.takenAt = -Infinity))
    }
    return this.hash
  }

  /** Sends a signed transaction and returns its signature. The server tries it out first. */
  send(transaction: Uint8Array): Promise<string> {
    return this.ask('sendTransaction', [toBase64(transaction), { encoding: 'base64', preflightCommitment: this.commitment }])
  }
}
