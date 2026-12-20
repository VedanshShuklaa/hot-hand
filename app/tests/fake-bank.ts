/** Solana as the lobby sees it, kept in memory, for tests. */
import { PublicKey, type Keypair } from '@solana/web3.js'
import { vi } from 'vitest'
import type { Bank } from '../src/chain/bank'
import { Stage, duelAddress, type Duel, type TableState } from '../src/chain/program'
import { Refused } from '../src/chain/rpc'
import type { Wallet } from '../src/chain/wallet'

export const storage = () => { const all = new Map<string, string>(); return { get length() { return all.size }, key: (i: number) => [...all.keys()][i] ?? null, getItem: (k: string) => all.get(k) ?? null, setItem: (k: string, v: string) => void all.set(k, v), removeItem: (k: string) => void all.delete(k) } as Storage }
export const wallet = (key: Keypair): Wallet => ({ name: 'Test', address: key.publicKey, sign: async bytes => bytes })
export const none = '' // How an account without a key is read.

/** The bets, kept in memory. It does what the program does on Solana, a moment later. */
export class FakeBank implements Pick<Bank, keyof Bank> {
  duels = new Map<string, Duel>()
  /** Finished tables that have come back. */
  back = new Map<string, TableState>()
  fail: Error | null = null
  private async moment() { await new Promise(done => setTimeout(done, 400)); const f = this.fail; this.fail = null; if (f) throw f; return 'signature' }
  async open() { return [...this.duels.values()].filter(d => d.stage === Stage.Open && d.invite === none) }
  async of(who: PublicKey) { return [...this.duels.values()].filter(d => d.players.includes(who.toBase58())) }
  async read(a: PublicKey) { const d = this.duels.get(a.toBase58()); return d ? { ...d } : null }
  async result({ address }: Pick<Duel, 'address'>) { return this.back.get(address.toBase58()) ?? null }
  async create(w: Wallet, { made, coin, stake, key, invite }: Parameters<Bank['create']>[1]) {
    await this.moment()
    const address = await duelAddress(w.address, made)
    this.duels.set(address.toBase58(), { address, stage: Stage.Open, coin, made, stake, players: [w.address.toBase58(), none], key: key.toBase58(), invite: invite.equals(PublicKey.default) ? none : invite.toBase58(), accepted: 0 })
    return 'signature'
  }
  async accept(w: Wallet, d: Duel, _key: PublicKey, invite?: Keypair) {
    await this.moment()
    const duel = this.duels.get(d.address.toBase58())!
    if (duel.stage !== Stage.Open) throw new Refused(Refused.Taken)
    if (duel.invite !== none && duel.invite !== invite?.publicKey.toBase58()) throw new Refused(Refused.NotInvited)
    Object.assign(duel, { stage: Stage.Playing, players: [duel.players[0], w.address.toBase58()], accepted: Math.floor(Date.now() / 1000) })
    return 'signature'
  }
  private gone = async (_: Wallet, d: Duel) => { await this.moment(); this.duels.delete(d.address.toBase58()); this.back.delete(d.address.toBase58()); return 'signature' }
  async cancel(w: Wallet, d: Duel) { await this.moment(); if (this.duels.get(d.address.toBase58())?.stage !== Stage.Open) throw new Refused(Refused.Taken); return this.gone(w, d) }
  settle = this.gone
  refund = this.gone
}

/** The real clock, kept before any test replaces it. */
const realTimeout = globalThis.setTimeout
/**
 * Gives work that runs outside the fake clock, such as making keys, a moment of real time. Without
 * it a busy machine fails tests: fake seconds would run out while a key is still being made.
 */
export const breathe = () => new Promise(done => realTimeout(done, 2))

/** Lets time pass until this has ended, and returns or throws what it ended with. */
export async function finish<T>(work: Promise<T>, seconds = 30): Promise<T> {
  let done = false
  const end = () => void (done = true)
  work.then(end, end)
  for (let t = 0; t < seconds && !done; t += 0.1) { await vi.advanceTimersByTimeAsync(100); await breathe() }
  if (!done) throw new Error(`Still waiting after ${seconds} seconds`)
  return work
}
/** Lets fake time pass. Nothing real is waited for, so long stretches stay quick. */
export async function pass(seconds: number) {
  for (let t = 0; t < seconds; t += 0.1) { await vi.advanceTimersByTimeAsync(100); await new Promise(setImmediate) }
}

