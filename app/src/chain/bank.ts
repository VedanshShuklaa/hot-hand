/** The bets on Solana: finding duels, offering and accepting them, and getting the money out again. */
import { ComputeBudgetProgram, PublicKey, Transaction, type Keypair, type TransactionInstruction } from '@solana/web3.js'
import { DUEL_MARK, DUEL_SIZE, INVITE_AT, PLAYERS_AT, PROGRAM, STAGE_AT, Stage, bytes, call, deliveryAddresses, duelAddress, pickAddress, readDuel, readTable, tableAddress, type Duel, type TableState } from './program'
import { refusal, fromBase64, toBase64, type Rpc, type Stored, type TxError } from './rpc'
import type { Wallet } from './wallet'

/** How often to ask whether a transaction has been confirmed, and to send it again, in milliseconds. */
const LOOK = 500, RESEND = 2000
/** A transaction that hasn't been confirmed after this long never will be. */
const PATIENCE = 90_000
/** Nobody is likely to sit at a duel any more that was offered this long ago. */
const FRESH = 15 * 60_000
/**
 * Lamports a wallet needs on top of the bet. Offering a duel puts down 0.002 SOL and accepting one
 * 0.014 SOL for storage. It comes back with the result, except for about 0.004 SOL: the two private
 * picks stay on the rollup.
 */
const DEPOSIT = { create: 3_000_000, accept: 15_000_000 }
/** Accepting moves three accounts to the rollup, which takes more compute than Solana's default. */
const ACCEPT_UNITS = 400_000

export const SOL = 1_000_000_000
export const inSol = (lamports: number) => `${+(lamports / SOL).toFixed(3)} SOL`
/** The wallet has too little SOL for this. Devnet SOL is free from a faucet. */
export class Short extends Error {}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const at = (offset: number, value: Uint8Array) => ({ memcmp: { offset, bytes: toBase64(value), encoding: 'base64' } })

export class Bank {
  constructor(private rpc: Rpc) {}

  // --- Looking ---------------------------------------------------------------

  private async search(...filters: object[]): Promise<Duel[]> {
    const found = await this.rpc.ask<{ pubkey: string; account: Stored }[]>('getProgramAccounts', [PROGRAM.toBase58(), { encoding: 'base64', commitment: this.rpc.commitment, filters: [{ dataSize: DUEL_SIZE }, at(0, DUEL_MARK), ...filters] }])
    return found.flatMap(({ pubkey, account }) => readDuel(new PublicKey(pubkey), fromBase64(account.data[0])) ?? []).sort((a, b) => b.made - a.made)
  }
  /** Duels that anyone may accept, newest first. */
  async open() { return (await this.search(at(STAGE_AT, Uint8Array.of(Stage.Open)), at(INVITE_AT, new Uint8Array(32)))).filter(d => Date.now() - d.made < FRESH) }
  /** Duels this wallet has money in. */
  async of(wallet: PublicKey) { return (await Promise.all([0, 32].map(n => this.search(at(PLAYERS_AT + n, wallet.toBytes()))))).flat() }
  async read(address: PublicKey) { const a = await this.rpc.account(address); return a && readDuel(address, a.bytes) }
  /** The finished table, once the rollup has sent it back. Null while it is away, and after the payout. */
  async result({ address }: Pick<Duel, 'address'>): Promise<TableState | null> {
    const table = await this.rpc.account(await tableAddress(address))
    return table?.owner === PROGRAM.toBase58() ? readTable(table.bytes) : null
  }

  // --- Moving money ----------------------------------------------------------

  async create(wallet: Wallet, { made, coin, stake, key, invite }: { made: number; coin: number; stake: number; key: PublicKey; invite: PublicKey }) {
    await this.afford(wallet, stake + DEPOSIT.create)
    const duel = await duelAddress(wallet.address, made)
    return this.send(wallet, call('create', { creator: wallet.address, duel }, [...bytes(made, 8), coin, ...bytes(stake, 8), ...key.toBytes(), ...invite.toBytes()]))
  }
  async accept(wallet: Wallet, { address, coin, stake }: Duel, key: PublicKey, invite?: Keypair) {
    await this.afford(wallet, stake + DEPOSIT.accept)
    const table = await tableAddress(address)
    const [pick0, pick1] = await Promise.all([pickAddress(table, 0), pickAddress(table, 1)])
    const accounts = {
      rival: wallet.address, invite: invite?.publicKey ?? wallet.address, duel: address, table, pick0, pick1,
      ...(await deliveryAddresses(table)), ...(await deliveryAddresses(pick0, 'pick0')), ...(await deliveryAddresses(pick1, 'pick1')),
    }
    const units = ComputeBudgetProgram.setComputeUnitLimit({ units: ACCEPT_UNITS })
    return this.send(wallet, [units, call('accept', accounts, [coin, ...bytes(stake, 8), ...key.toBytes()])], invite)
  }
  /** Takes back a duel that nobody has accepted. */
  cancel(wallet: Wallet, { address }: Duel) { return this.send(wallet, call('cancel', { creator: wallet.address, duel: address })) }
  /** Pays out a match that came back from the rollup but wasn't paid out. */
  async settle(wallet: Wallet, duel: Duel) { return this.send(wallet, call('settle', await this.parties(duel))) }
  /** Gives both bets back when a match has been gone for an hour. */
  async refund(wallet: Wallet, duel: Duel) { return this.send(wallet, call('refund', await this.parties(duel))) }

  private async parties({ address, players }: Duel) {
    return { duel: address, table: await tableAddress(address), creator: new PublicKey(players[0]), rival: new PublicKey(players[1]) }
  }

  private async afford(wallet: Wallet, lamports: number) {
    const { value } = await this.rpc.ask<{ value: number }>('getBalance', [wallet.address.toBase58(), { commitment: this.rpc.commitment }])
    if (value < lamports) throw new Short(`Your wallet has ${inSol(value)} on devnet, and this needs ${inSol(lamports)}.`)
  }

  /** Has the wallet sign one call, sends it and waits until Solana has confirmed it. */
  private async send(wallet: Wallet, instructions: TransactionInstruction | TransactionInstruction[], also?: Keypair): Promise<string> {
    const { rpc } = this, tx = new Transaction({ feePayer: wallet.address, recentBlockhash: (await rpc.recentHash()) as never }).add(...[instructions].flat())
    let signed = await wallet.sign(await tx.serialize({ requireAllSignatures: false }))
    if (also) {
      const both = Transaction.from(signed)
      await both.partialSign(also)
      signed = await both.serialize()
    }
    const signature = await rpc.send(signed)
    for (let waited = 0; waited < PATIENCE; waited += LOOK) {
      const { value: [status] } = await rpc.ask<{ value: ({ confirmationStatus: string; err: TxError } | null)[] }>('getSignatureStatuses', [[signature]])
      if (status?.err) throw refusal(status.err, 'Solana turned the transaction down')
      if (status && status.confirmationStatus !== 'processed') return signature
      await wait(LOOK)
      if (waited % RESEND === 0) void rpc.send(signed).catch(() => {})
    }
    throw new Error('Solana has not confirmed this. Look at your wallet before you try again.')
  }
}
