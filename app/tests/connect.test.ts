import { readFileSync } from 'node:fs'
import { Keypair, PublicKey, Transaction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { connectRollup } from '../src/chain/connect'
import { PROGRAM, crankAddress, permissionAddress, pickAddress } from '../src/chain/program'
import { Failed, Refused, Rpc, toBase64 } from '../src/chain/rpc'
import type { Rollup } from '../src/chain/rollup'
import type { Wire } from '../src/chain/wire'
import { Card } from '../src/rules'

const START = 1_797_000_000_400
// `setImmediate` stays real, because `settled` waits on it.
beforeEach(() => void vi.useFakeTimers({ now: START, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

// Signing and hashing take real time. The clock of these tests stands still meanwhile, so a busy machine changes nothing.
let working = 0
for (const name of ['digest', 'generateKey', 'importKey', 'exportKey', 'sign', 'verify'] as const) {
  const real = crypto.subtle[name].bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>
  Object.assign(crypto.subtle, { [name]: async (...args: unknown[]) => { working++; try { return await real(...args) } finally { working-- } } })
}
const settled = async () => { do await new Promise(setImmediate); while (working) }

const ann = await Keypair.generate(), table = new PublicKey(new Uint8Array(32).fill(7)), feed = new PublicKey(new Uint8Array(32).fill(6))
const stored = JSON.parse(readFileSync(new URL('../../programs/hot-hand/tests/fixtures/tables.json', import.meta.url), 'utf8'))
const bytes = Uint8Array.from((stored[0].bytes as string).match(/../g)!, b => parseInt(b, 16))
const CLOCK = 'SysvarC1ock11111111111111111111111111111111'
const pass = async (ms: number) => {
  const step = Math.max(10, ms / 50)
  for (let t = 0; t < ms; t += step) { await settled(); await vi.advanceTimersByTimeAsync(step) }
  await settled()
}

/** Answers JSON-RPC requests the way the rollup does. Its clock is 7.25 seconds ahead of ours. */
function server() {
  const asked: { method: string; params: unknown[] }[] = [], sent: Transaction[] = []
  let hashes = 0
  const say = { refuse: null as object | null, slot: 1, there: true, owner: PROGRAM.toBase58() }
  vi.stubGlobal('fetch', async (_: string, { body }: { body: string }) => {
    const { id, method, params } = JSON.parse(body)
    asked.push({ method, params })
    await new Promise(done => setTimeout(done, 50))
    let result: unknown, error: object | undefined
    if (method === 'getAccountInfo' && params[0] !== CLOCK) result = { context: { slot: say.slot }, value: say.there ? { owner: say.owner, lamports: 1, data: [toBase64(bytes), 'base64'] } : null }
    else if (method === 'getAccountInfo') {
      const clock = new Uint8Array(40)
      new DataView(clock.buffer).setBigInt64(32, BigInt(Math.floor(Date.now() / 1000 + 7.25)), true)
      result = { context: { slot: 1 }, value: { owner: 'Sysvar', lamports: 1, data: [toBase64(clock), 'base64'] } }
    } else if (method === 'getLatestBlockhash') result = { context: { slot: 1 }, value: { blockhash: new PublicKey(new Uint8Array(32).fill(++hashes)).toBase58(), lastValidBlockHeight: 9 } }
    else if (method === 'sendTransaction') {
      sent.push(Transaction.from(Uint8Array.from(atob(params[0]), c => c.charCodeAt(0))))
      if (say.refuse) error = say.refuse
      else result = 'signature'
    }
    await new Promise(done => setTimeout(done, 50))
    return { json: async () => ({ jsonrpc: '2.0', id, result, error }) }
  })
  return { asked, sent, say }
}
/** Lets time pass until this has ended, and returns how. */
async function finish<T>(work: Promise<T>, steps = 400) {
  let end: { value?: T; error?: unknown } | undefined
  void work.then(value => (end = { value }), error => (end = { error }))
  for (let i = 0; i < steps && !end; i++) await pass(10)
  return end!
}
/** A line that the test speaks on: `news` brings an update, `begin` says that updates come from now on. */
const line = {
  news: (_bytes: Uint8Array, _slot: number): void => {},
  begin: (): void => {},
  watch(_name: string, news: (bytes: Uint8Array, slot: number) => void, begin: () => void): () => void { line.news = news; line.begin = begin; return () => {} },
}
const open = () => connectRollup(line as unknown as Wire, new Rpc('https://rollup', 'processed'))
const connect = async (): Promise<Rollup> => (await finish(open())).value!
const ours = (tx: Transaction) => tx.instructions.find(i => i.programId.equals(PROGRAM))!

describe('the connection to the rollup', () => {
  test('is ready after one answer', async () => {
    server()
    const from = Date.now()
    await connect()
    expect(Date.now() - from).toBeLessThan(250)
  })
  test('gives up when there is no answer', async () => {
    vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => new Promise((_, fail) => signal?.addEventListener('abort', () => fail(signal.reason))))
    expect((await finish(open(), 1000))?.error).toBeDefined()
  })
  test('knows the time there a moment later, and how sure it is', async () => {
    server()
    const rollup = await connect()
    await pass(1500)
    const real = Date.now() / 1000 + 7.25
    expect(Math.abs(rollup.now() - real)).toBeLessThan(0.1)
    expect(rollup.passed(real - 0.15)).toBe(true)
    expect(rollup.passed(real + 0.001)).toBe(false)
  })
  describe('watching a table', () => {
    // The same table with other values in the byte that holds its coin.
    const other = Uint8Array.from(bytes, (b, i) => (i === 41 ? 4 : b))
    const watch = async (there = true) => { const { say } = server(), rollup = await connect(), heard: number[] = []; say.there = there; const stop = rollup.watch(table, t => heard.push(t.coin)); return { say, heard, stop } }
    test('passes on every change', async () => {
      const { heard } = await watch()
      line.news(bytes, 5)
      line.news(other, 5)
      line.news(bytes, 6)
      expect(heard).toEqual([0, 4, 0])
    })
    test('reads it once as soon as changes come in, because the ones before were missed', async () => {
      const { heard } = await watch()
      line.begin()
      expect(heard).toEqual([])
      await pass(200)
      expect(heard).toEqual([0])
    })
    test('what was read is thrown away when something newer has come in since', async () => {
      const { say, heard } = await watch()
      say.slot = 7
      line.begin()
      line.news(other, 7)
      await pass(200)
      expect(heard).toEqual([4])
    })
    test('news from before the reading is thrown away', async () => {
      const { say, heard } = await watch()
      say.slot = 7
      line.begin()
      await pass(200)
      line.news(other, 6)
      expect(heard).toEqual([0])
    })
    test('a table that has not arrived yet is looked for until it is there', async () => {
      const { say, heard } = await watch(false)
      line.begin()
      await pass(1500)
      expect(heard).toEqual([])
      say.there = true
      await pass(800)
      expect(heard).toEqual([0])
    })
    test('is silent after it was stopped', async () => {
      const { heard, stop } = await watch()
      line.begin()
      stop()
      await pass(200)
      expect(heard).toEqual([])
    })
  })
  test('a move is signed and paid for by the player', async () => {
    const { sent } = server(), rollup = await connect()
    await finish(rollup.send(ann, table, { do: 'lock', who: 1, step: 5, choice: { card: Card.Steal, target: Card.Sell } }))
    const [tx] = sent, move = ours(tx), pick = await pickAddress(table, 1)
    expect(tx.feePayer!.equals(ann.publicKey)).toBe(true)
    expect(await tx.verifySignatures()).toBe(true)
    expect(move.keys.map(k => k.pubkey.toBase58())).toEqual([ann.publicKey, pick, await permissionAddress(pick)].map(k => k.toBase58()))
    expect([...move.data.slice(8)]).toEqual([5, Card.Steal, Card.Sell])
  })
  test('a lock goes into the pick of the player and leaves the table alone', async () => {
    const { sent } = server(), rollup = await connect()
    await finish(rollup.send(ann, table, { do: 'lock', who: 0, step: 2, choice: { card: Card.Buy, target: Card.None } }))
    const keys = ours(sent[0]).keys.map(k => k.pubkey.toBase58())
    expect(keys).toContain((await pickAddress(table, 0)).toBase58())
    expect(keys).not.toContain(table.toBase58())
  })
  test('the same move sent twice makes two different transactions', async () => {
    const { sent } = server(), rollup = await connect()
    await finish(Promise.all([rollup.send(ann, table, { do: 'tick', feed }), rollup.send(ann, table, { do: 'tick', feed })]))
    expect(sent).toHaveLength(2)
    expect(sent[0].signature).not.toEqual(sent[1].signature)
  })
  test('the scheduled ticks belong to the table', async () => {
    const { sent } = server(), rollup = await connect()
    await finish(rollup.send(ann, table, { do: 'wind' }))
    expect(ours(sent[0]).keys[1].pubkey.equals(await crankAddress(table))).toBe(true)
  })
  test('a refusal says why', async () => {
    const { say } = server(), rollup = await connect()
    say.refuse = { code: -32002, message: 'Transaction simulation failed', data: { err: { InstructionError: [1, { Custom: 6006 }] }, logs: [] } }
    const { error } = (await finish(rollup.send(ann, table, { do: 'ready', who: 0 }))) as { error: Refused }
    expect(error).toBeInstanceOf(Refused)
    expect(error.code).toBe(Refused.NotNow)
  })
  test('any other answer is passed on as it is', async () => {
    const { say } = server(), rollup = await connect()
    say.refuse = { code: -32005, message: 'Node is behind' }
    const { error } = (await finish(rollup.send(ann, table, { do: 'ready', who: 0 }))) as { error: Error }
    expect(error).toBeInstanceOf(Failed)
    expect(error).not.toBeInstanceOf(Refused)
    expect(error.message).toMatch(/Node is behind/)
  })
  test('a blockhash is used for a while, but not until it runs out', async () => {
    const { asked } = server(), rollup = await connect(), hashes = () => asked.filter(a => a.method === 'getLatestBlockhash').length
    await finish(rollup.send(ann, table, { do: 'ready', who: 0 }))
    const before = hashes()
    await finish(rollup.send(ann, table, { do: 'ready', who: 0 }))
    expect(hashes()).toBe(before)
    await pass(40_000)
    await finish(rollup.send(ann, table, { do: 'ready', who: 0 }))
    expect(hashes()).toBeGreaterThan(before)
  })
})
