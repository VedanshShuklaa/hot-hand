import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Wire } from '../src/chain/wire'
import { COINS } from '../src/match/coins'
import { LiveFeed } from '../src/match/prices'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** The far end of a WebSocket, speaking the rollup's subscription protocol. */
class Line {
  static all: Line[] = []
  static get last() { return Line.all.at(-1)! }
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  open = false
  /** Accounts asked for on this line. Their place here, plus 100, is the subscription's number. */
  asked: string[] = []
  /** Set when the far end is gone but nobody has told us. */
  dead = false
  constructor(readonly url: string) { Line.all.push(this) }
  send(text: string) {
    const { id, method, params } = JSON.parse(text)
    // Some rollups number subscriptions by account, so ending one would end every other one to that account too.
    if (method === 'accountUnsubscribe') throw new Error('Nobody should do this')
    if (method === 'ping') return queueMicrotask(() => this.say({ jsonrpc: '2.0', id, result: 'pong' }))
    this.asked.push(params[0])
    const result = this.asked.length + 99
    queueMicrotask(() => this.say({ jsonrpc: '2.0', id, result }))
  }
  close() { if (!this.open) return; this.open = false; this.onclose?.() }
  connect() { this.open = true; this.onopen?.() }
  say(message: unknown) { if (this.open && !this.dead) this.onmessage?.({ data: JSON.stringify(message) }) }
  tell(account: string, bytes: Uint8Array, slot = 1) {
    const data = [btoa(String.fromCharCode(...bytes)), 'base64']
    this.say({ jsonrpc: '2.0', method: 'accountNotification', params: { subscription: this.asked.lastIndexOf(account) + 100, result: { context: { slot }, value: { data } } } })
  }
}
const wire = () => { Line.all = []; return new Wire('wss://rollup', url => new Line(url) as unknown as WebSocket) }
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const price = (value: bigint) => { const b = new Uint8Array(134); new DataView(b.buffer).setBigInt64(73, value, true); return b }

describe('the line to the rollup', () => {
  test('each listener hears about its own account', async () => {
    const w = wire(), a: number[] = [], b: number[] = []
    w.watch('A', x => a.push(x[0]))
    w.watch('B', x => b.push(x[0]))
    Line.last.connect()
    await pass(1)
    Line.last.tell('A', Uint8Array.of(1))
    Line.last.tell('B', Uint8Array.of(2))
    expect([a, b]).toEqual([[1], [2]])
    expect(Line.all).toHaveLength(1)
  })
  test('someone who comes later uses the same line', async () => {
    const w = wire(), heard: number[] = []
    w.watch('A', () => {})
    Line.last.connect()
    await pass(1)
    w.watch('B', x => heard.push(x[0]))
    await pass(1)
    Line.last.tell('B', Uint8Array.of(3))
    expect(heard).toEqual([3])
    expect(Line.all).toHaveLength(1)
  })
  test('listeners share one subscription, also with those who come after the others left', async () => {
    const w = wire(), heard: string[] = []
    const stopOne = w.watch('A', () => heard.push('one')), stopTwo = w.watch('A', () => heard.push('two'))
    Line.last.connect()
    await pass(1)
    stopOne()
    Line.last.tell('A', Uint8Array.of(1))
    expect(heard).toEqual(['two'])
    stopTwo()
    w.watch('A', () => heard.push('three'))
    await pass(1)
    Line.last.tell('A', Uint8Array.of(1))
    expect(heard).toEqual(['two', 'three'])
    expect(Line.last.asked).toEqual(['A'])
  })
  test('someone who leaves before the subscription is there takes nothing from the next one', async () => {
    const w = wire(), heard: string[] = []
    Line.last.connect()
    w.watch('A', () => heard.push('one'))()
    w.watch('A', () => heard.push('two'))
    await pass(1)
    Line.last.tell('A', Uint8Array.of(1))
    expect(heard).toEqual(['two'])
    expect(Line.last.asked).toEqual(['A'])
  })
  test('a dropped line comes back and everything is asked for again', async () => {
    const w = wire(), heard: number[] = []
    w.watch('A', x => heard.push(x[0]))
    Line.last.connect()
    await pass(1)
    Line.last.close()
    await pass(1000)
    expect(Line.all).toHaveLength(2)
    Line.last.connect()
    await pass(1)
    Line.last.tell('A', Uint8Array.of(9))
    expect(heard).toEqual([9])
  })
  test('a line that went silent is replaced', async () => {
    const w = wire()
    w.watch('A', () => {})
    Line.last.connect()
    for (let i = 0; i < 10; i++) { await pass(1000); Line.last.tell('A', Uint8Array.of(1)) }
    expect(Line.all).toHaveLength(1)
    Line.last.dead = true
    await pass(7000)
    expect(Line.all.length).toBeGreaterThan(1)
  })
  test('a line with no news is kept as long as it answers', async () => {
    const w = wire()
    w.watch('A', () => {})
    Line.last.connect()
    await pass(60_000)
    expect(Line.all).toHaveLength(1)
  })
  test('a listener learns from when on it hears everything, also after the line was cut', async () => {
    const w = wire(), starts: string[] = []
    w.watch('A', () => {}, () => starts.push('one'))
    expect(starts).toEqual([])
    Line.last.connect()
    await pass(1)
    expect(starts).toEqual(['one'])
    w.watch('A', () => {}, () => starts.push('two'))
    await pass(1)
    expect(starts).toEqual(['one', 'two'])
    Line.last.close()
    await pass(1000)
    Line.last.connect()
    await pass(1)
    expect(starts).toEqual(['one', 'two', 'one', 'two'])
  })
  test('news comes with the slot it is from', async () => {
    const w = wire(), slots: number[] = []
    w.watch('A', (_, slot) => slots.push(slot))
    Line.last.connect()
    await pass(1)
    Line.last.tell('A', Uint8Array.of(1), 41)
    Line.last.tell('A', Uint8Array.of(1), 42)
    expect(slots).toEqual([41, 42])
  })
  test('a line that does not open is soon given up, and the next ones get more time', async () => {
    wire()
    await pass(2000)
    expect(Line.all).toHaveLength(2)
    await pass(2500)
    expect(Line.all).toHaveLength(2)
    await pass(2000)
    expect(Line.all).toHaveLength(3)
  })
  test('a line nobody needs any more ends for good', async () => {
    const w = wire()
    w.watch('A', () => {})
    Line.last.connect()
    await pass(1)
    w.end()
    expect(Line.last.open).toBe(false)
    await pass(60_000)
    expect(Line.all).toHaveLength(1)
  })
})

describe('the live price', () => {
  const bitcoin = COINS[1]
  const open = async () => {
    const feed = new LiveFeed(wire(), bitcoin)
    Line.last.connect()
    await pass(1)
    return { feed, say: (n: bigint) => Line.last.tell(Line.last.asked[0], price(n)) }
  }
  test('belongs to one coin, is ready with the first price and follows the next ones', async () => {
    const { feed, say } = await open(), first = feed.first(2500)
    expect(Line.last.asked[0]).toBe(bitcoin.feed)
    expect(feed.read()).toBe(0)
    say(4_590_000_279_767n)
    expect(await first).toBe(true)
    expect(feed.read()).toBe(4_590_000_279_767)
    say(4_590_000_300_000n)
    expect(feed.read()).toBe(4_590_000_300_000)
    expect(await feed.first(1)).toBe(true)
  })
  test('gives up when none comes in time', async () => {
    const { feed } = await open(), first = feed.first(2500)
    await pass(2600)
    expect(await first).toBe(false)
  })
  test('knows when prices have stopped coming', async () => {
    const { feed, say } = await open()
    say(5n)
    await pass(1000)
    expect(feed.stopped).toBe(false)
    await pass(3000)
    expect(feed.stopped).toBe(true)
  })
})
