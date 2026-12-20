/**
 * The wallets in your browser. They announce themselves with two events that every Solana wallet
 * follows, called the Wallet Standard, so none of them needs code of its own here.
 */
import { Keypair, PublicKey, Transaction } from '@solana/web3.js'
import type { Rpc } from './rpc'

export interface Wallet {
  name: string
  address: PublicKey
  /** Asks the person to sign this transaction. Rejects when they say no. */
  sign(transaction: Uint8Array): Promise<Uint8Array>
}
export interface Installed { name: string; connect(): Promise<Wallet> }

/** Everything happens on Solana's test network. */
const CHAIN = 'solana:devnet'
const CONNECT = 'standard:connect', SIGN = 'solana:signTransaction'

interface Account { address: string; chains: readonly string[] }
interface Standard {
  name: string
  features: {
    [CONNECT]?: { connect(): Promise<{ accounts: readonly Account[] }> }
    [SIGN]?: { signTransaction(input: { account: Account; transaction: Uint8Array; chain: string }): Promise<readonly { signedTransaction: Uint8Array }[]> }
  }
}

const known = new WeakMap<EventTarget, Set<Standard>>()

/** Every wallet that has announced itself so far. */
export function installed(page: EventTarget = window): Installed[] {
  let wallets = known.get(page)
  if (!wallets) {
    const all = (wallets = new Set<Standard>()), api = { register: (...more: Standard[]) => { for (const w of more) all.add(w); return () => { for (const w of more) all.delete(w) } } }
    known.set(page, all)
    page.addEventListener('wallet-standard:register-wallet', e => (e as CustomEvent<(a: typeof api) => void>).detail(api))
    page.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }))
  }
  return [...wallets].flatMap(({ name, features }) => {
    const connect = features?.[CONNECT], signer = features?.[SIGN]
    return connect && signer ? [{
      name,
      async connect() {
        const { accounts } = await connect.connect(), account = accounts.find(a => a.chains.includes(CHAIN)) ?? accounts[0]
        if (!account) throw new Error(`${name} did not share an account`)
        return { name, address: new PublicKey(account.address), sign: async (transaction: Uint8Array) => (await signer.signTransaction({ account, transaction, chain: CHAIN }))[0].signedTransaction }
      },
    }] : []
  })
}

/** A wallet with play money for a chain on your own machine. It lasts as long as the tab. */
export async function throwaway(rpc: Rpc, tab?: Storage): Promise<Wallet> {
  const saved = tab?.getItem('hot-hand wallet'), key = saved ? await Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved))) : await Keypair.generate(), address = key.publicKey
  tab?.setItem('hot-hand wallet', JSON.stringify([...key.secretKey]))
  const balance = async () => (await rpc.ask<{ value: number }>('getBalance', [address.toBase58(), { commitment: rpc.commitment }])).value
  if (await balance() < 2e9) {
    await rpc.ask('requestAirdrop', [address.toBase58(), 5e9])
    while (await balance() < 2e9) await new Promise(done => setTimeout(done, 300))
  }
  return {
    name: 'Test wallet', address,
    async sign(bytes) { const tx = Transaction.from(bytes); await tx.partialSign(key); return tx.serialize({ requireAllSignatures: false }) },
  }
}
