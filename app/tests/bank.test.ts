import { readFileSync } from 'node:fs'
import { Keypair, PublicKey, Transaction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Bank, Short } from '../src/chain/bank'
import { inviteLink, readInvite } from '../src/chain/invite'
import { DELEGATION, PROGRAM, Stage, duelAddress, tableAddress } from '../src/chain/program'
import { Refused, Rpc, fromBase64, toBase64 } from '../src/chain/rpc'
import { Seats } from '../src/chain/seats'
import { installed, type Wallet } from '../src/chain/wallet'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../programs/hot-hand/tests/fixtures/${name}.json`, import.meta.url), 'utf8'))
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g)!, b => parseInt(b, 16))
const named = (n: number) => new PublicKey(new Uint8Array(32).fill(n))
const [ann, bob, invite] = [await Keypair.generate(), await Keypair.generate(), await Keypair.generate()]
/** Signs whatever it is given, like a person who always presses Approve. */
const wallet = (key: Keypair): Wallet => ({
  name: 'Test', address: key.publicKey,
  async sign(bytes) { const tx = Transaction.from(bytes); await tx.partialSign(key); return tx.serialize({ requireAllSignatures: false }) },
})

interface Filter { dataSize?: number; memcmp?: { offset: number; bytes: string } }
/** Answers the questions the bank asks about Solana. */
function solana() {
  const accounts = new Map<string, { owner: string; bytes: Uint8Array }>(), sent: Transaction[] = []
  const say = { refuse: null as object | null, status: { confirmationStatus: 'confirmed', err: null as object | null } as object | null, balance: 5e9, quiet: 0 }
  vi.stubGlobal('fetch', async (_: string, { body }: { body: string }) => {
    const { id, method, params } = JSON.parse(body)
    const store = ({ owner, bytes }: { owner: string; bytes: Uint8Array }) => ({ owner, lamports: 1, data: [toBase64(bytes), 'base64'] })
    let result: unknown, error: object | undefined
    if (method === 'getAccountInfo') { const a = accounts.get(params[0]); result = { context: { slot: 1 }, value: a ? store(a) : null } }
    else if (method === 'getProgramAccounts') {
      const fits = (b: Uint8Array) => (params[1].filters as Filter[]).every(f => (f.dataSize ? b.length === f.dataSize : fromBase64(f.memcmp!.bytes).every((x, i) => b[f.memcmp!.offset + i] === x)))
      result = [...accounts].filter(([, a]) => a.owner === params[0] && fits(a.bytes)).map(([pubkey, a]) => ({ pubkey, account: store(a) }))
    } else if (method === 'getLatestBlockhash') result = { value: { blockhash: named(9).toBase58() } }
    else if (method === 'getBalance') result = { value: say.balance }
    else if (method === 'sendTransaction') { sent.push(Transaction.from(fromBase64(params[0]))); if (say.refuse) error = say.refuse; else result = 'signature' }
    else if (method === 'getSignatureStatuses') result = { value: [say.quiet-- > 0 ? null : say.status] }
    return { json: async () => ({ id, result, error }) }
  })
  const put = (address: PublicKey, change: (b: Uint8Array) => void = () => {}) => {
    const b = fromHex(fixture('duel'))
    change(b)
    accounts.set(address.toBase58(), { owner: PROGRAM.toBase58(), bytes: b })
  }
  return { accounts, sent, say, put, bank: new Bank(new Rpc('https://solana', 'confirmed')) }
}
const open = (made: number, kept = false) => (b: Uint8Array) => {
  b[8] = Stage.Open
  new DataView(b.buffer).setBigInt64(11, BigInt(made), true)
  b.fill(0, 59, 91)
  if (!kept) b.fill(0, 123, 155)
}
const ours = (tx: Transaction) => tx.instructions.find(i => i.programId.equals(PROGRAM))!

beforeEach(() => void vi.useFakeTimers({ now: 1_797_000_060_000, toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'], shouldAdvanceTime: true, advanceTimeDelta: 5 }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('looking for duels', () => {
  test('lists the ones anyone may accept, newest first', async () => {
    const { put, bank } = solana(), now = Date.now()
    put(named(11), open(now - 50_000))
    put(named(12), open(now - 10_000))
    put(named(13), open(now - 10_000, true)) // for a friend
    put(named(14)) // being played
    put(named(15), open(now - 3_600_000)) // nobody sits at that one any more
    expect((await bank.open()).map(d => d.address.toBase58())).toEqual([named(12), named(11)].map(String))
  })
  test('finds every duel a wallet has money in', async () => {
    const { put, bank } = solana()
    put(named(11))
    put(named(12), b => b.fill(8, 27, 59))
    put(named(13), b => b.fill(8, 27, 91))
    expect((await bank.of(named(2))).map(d => d.address.toBase58()).sort()).toEqual([named(11), named(12)].map(String).sort())
  })
  test('a table counts as back once the program owns it again', async () => {
    const { accounts, put, bank } = solana(), bytes = fromHex(fixture('tables')[0].bytes)
    put(named(11))
    const duel = (await bank.read(named(11)))!, table = (await tableAddress(duel.address)).toBase58()
    expect(await bank.result(duel)).toBeNull()
    accounts.set(table, { owner: DELEGATION.toBase58(), bytes })
    expect(await bank.result(duel)).toBeNull()
    accounts.set(table, { owner: PROGRAM.toBase58(), bytes })
    expect((await bank.result(duel))?.coin).toBe(0)
  })
})

describe('moving money', () => {
  test('offering a duel says what it is about, and nothing is signed but that', async () => {
    const { bank, sent } = solana(), made = 1_797_000_000_123
    await bank.create(wallet(ann), { made, coin: 1, stake: 50_000_000, key: named(3), invite: named(4) })
    const ix = ours(sent[0])
    expect(sent[0].instructions).toHaveLength(1)
    expect(ix.keys.map(k => k.pubkey.toBase58()).slice(0, 2)).toEqual([ann.publicKey, await duelAddress(ann.publicKey, made)].map(String))
    expect([...ix.data.slice(8)]).toEqual([...new Uint8Array(new BigUint64Array([BigInt(made)]).buffer), 1, ...new Uint8Array(new BigUint64Array([50_000_000n]).buffer), ...Array(32).fill(3), ...Array(32).fill(4)])
  })
  test('accepting a duel from a friend is also signed with the key from the link', async () => {
    const { bank, sent, put } = solana()
    put(named(11), open(1, true))
    await bank.accept(wallet(bob), (await bank.read(named(11)))!, named(3), invite)
    const ix = ours(sent[0])
    expect(ix.keys.filter(k => k.isSigner).map(k => k.pubkey.toBase58())).toEqual([bob, invite].map(k => k.publicKey.toBase58()))
    expect(await sent[0].verifySignatures()).toBe(true)
    expect([...ix.data.slice(8)]).toEqual([255, ...new Uint8Array(new BigUint64Array([50_000_000n]).buffer), ...Array(32).fill(3)])
  })
  test('without one, your wallet signs alone', async () => {
    const { bank, sent, put } = solana()
    put(named(11), open(1))
    await bank.accept(wallet(bob), (await bank.read(named(11)))!, named(3))
    expect(ours(sent[0]).keys.slice(0, 2).map(k => k.pubkey.toBase58())).toEqual(Array(2).fill(bob.publicKey.toBase58()))
  })
  test('both wallets of the duel are named when it is paid out or refunded, whoever asks', async () => {
    const { bank, sent, put } = solana()
    put(named(11))
    const duel = (await bank.read(named(11)))!
    await bank.settle(wallet(ann), duel)
    await bank.refund(wallet(ann), duel)
    for (const tx of sent) expect(ours(tx).keys.map(k => k.pubkey.toBase58())).toEqual([named(11), await tableAddress(named(11)), named(1), named(2)].map(String))
  })
  test('a wallet that cannot pay is told so before anything is signed', async () => {
    const { bank, sent, say } = solana()
    say.balance = 20_000_000
    const short = bank.create(wallet(ann), { made: 1, coin: 1, stake: 50_000_000, key: named(3), invite: named(4) })
    await expect(short).rejects.toThrow(/0\.02 SOL/)
    await expect(short).rejects.toBeInstanceOf(Short)
    expect(sent).toHaveLength(0)
  })
  test('it is done when Solana has confirmed it, and is sent again if that takes long', async () => {
    const { bank, sent, say, put } = solana()
    put(named(11), open(1))
    say.quiet = 9
    await bank.cancel(wallet(ann), (await bank.read(named(11)))!)
    expect(sent.length).toBeGreaterThan(1)
    expect(new Set(sent.map(tx => String(tx.signature))).size).toBe(1)
  })
  test('the program saying no comes with its reason, before and after it was sent', async () => {
    const { bank, say, put } = solana(), err = { InstructionError: [0, { Custom: 6002 }] }
    put(named(11), open(1))
    const duel = (await bank.read(named(11)))!
    say.refuse = { code: -32002, message: 'Simulation failed', data: { err } }
    await expect(bank.accept(wallet(bob), duel, named(3))).rejects.toMatchObject({ code: Refused.Taken })
    Object.assign(say, { refuse: null, status: { confirmationStatus: 'confirmed', err } })
    await expect(bank.accept(wallet(bob), duel, named(3))).rejects.toThrow(/accepted this duel already/)
  })
})

describe('a link to a duel', () => {
  const duel = named(11).toBase58(), secret = 'ab'.repeat(32)
  test('brings the duel along, and the key when it is for a friend', () => {
    expect(readInvite(inviteLink('https://hot.hand/play?x=1#old', { duel, secret }))).toEqual({ duel, secret })
    expect(readInvite(inviteLink('https://hot.hand/', { duel, secret: '' }))).toEqual({ duel, secret: '' })
    expect(inviteLink('https://hot.hand/play?x=1#old', { duel, secret })).toMatch(/^https:\/\/hot\.hand\/play\?x=1#/)
  })
  test('anything else is no invite', () => {
    for (const end of ['', '#', '#3-abc', '#hello', `#${duel}.zz`, `#${duel}.abcd`, `#${duel}x0O`]) expect(readInvite(`https://hot.hand/${end}`), end).toBeUndefined()
  })
})

describe('what a browser remembers', () => {
  const storage = () => { const all = new Map<string, string>(); return { get length() { return all.size }, key: (i: number) => [...all.keys()][i] ?? null, getItem: (k: string) => all.get(k) ?? null, setItem: (k: string, v: string) => void all.set(k, v), removeItem: (k: string) => void all.delete(k) } as Storage }
  test('the key of a match survives a reload and a closed tab, until it is forgotten', async () => {
    const kept = storage(), seat = await new Seats(kept, storage()).take('D', 0, 'W', 'ab')
    const [again] = await new Seats(kept, storage()).all()
    expect(again).toMatchObject({ duel: 'D', me: 0, wallet: 'W', secret: 'ab', here: false })
    expect(again.key.publicKey.equals(seat.key.publicKey)).toBe(true)
    new Seats(kept, storage()).forget(again)
    expect(await new Seats(kept, storage()).all()).toEqual([])
  })
  test('two tabs of one browser can play each other, and each knows its own seat', async () => {
    const kept = storage(), [one, two] = [storage(), storage()]
    await new Seats(kept, one).take('D', 0, 'W')
    await new Seats(kept, two).take('D', 1, 'W')
    const mine = async (tab: Storage) => (await new Seats(kept, tab).all()).filter(s => s.here).map(s => s.me)
    expect([await mine(one), await mine(two)]).toEqual([[0], [1]])
  })
  test('a browser that keeps nothing still lets you play', async () => {
    const broken = { get length(): number { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, getItem() { throw new Error('blocked') } } as unknown as Storage
    const seats = new Seats(broken, broken), seat = await seats.take('D', 1, 'W')
    expect(seat.me).toBe(1)
    expect(await seats.all()).toEqual([])
  })
})

describe('finding wallets', () => {
  const standard = (name: string, features: string[]) => ({
    name, icon: '', chains: ['solana:devnet'], accounts: [],
    features: Object.fromEntries(features.map(f => [f, f === 'standard:connect' ? { connect: async () => ({ accounts: [{ address: ann.publicKey.toBase58(), chains: ['solana:devnet'] }] }) } : { signTransaction: async (input: { transaction: Uint8Array; chain: string }) => [{ signedTransaction: Uint8Array.from([...input.transaction, input.chain.length]) }] }])),
  })
  const both = ['standard:connect', 'solana:signTransaction']
  test('wallets that were there first and wallets that come later are both found, once', () => {
    const page = new EventTarget(), early = standard('Early', both), late = standard('Late', both)
    type Api = { register: (...w: object[]) => void }
    page.addEventListener('wallet-standard:app-ready', e => (e as CustomEvent<Api>).detail.register(early))
    expect(installed(page).map(w => w.name)).toEqual(['Early'])
    const announce = () => page.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: (api: Api) => api.register(late) }))
    announce()
    announce()
    expect(installed(page).map(w => w.name)).toEqual(['Early', 'Late'])
  })
  test('wallets that cannot sign for Solana are left out', () => {
    const page = new EventTarget()
    page.addEventListener('wallet-standard:app-ready', e => (e as CustomEvent).detail.register(standard('Other', ['standard:connect']), standard('Ours', both)))
    expect(installed(page).map(w => w.name)).toEqual(['Ours'])
  })
  test('connecting asks for an account, and signing names the network', async () => {
    const page = new EventTarget()
    page.addEventListener('wallet-standard:app-ready', e => (e as CustomEvent).detail.register(standard('Ours', both)))
    const wallet = await installed(page)[0].connect()
    expect(wallet.address.equals(ann.publicKey)).toBe(true)
    expect([...(await wallet.sign(Uint8Array.from([1, 2])))]).toEqual([1, 2, 'solana:devnet'.length])
  })
})
