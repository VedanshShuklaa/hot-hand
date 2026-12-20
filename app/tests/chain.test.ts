import { readFileSync } from 'node:fs'
import { PublicKey } from '@solana/web3.js'
import { describe, expect, test } from 'vitest'
import { ClockGuess } from '../src/chain/clock'
import { PROGRAM, Stage, bytes, call, crankAddress, duelAddress, fingerprint, readDuel, readTable, tableAddress } from '../src/chain/program'
import { Card, advance, createMatch, deal, lock, show, type Match } from '../src/rules'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../programs/hot-hand/tests/fixtures/${name}.json`, import.meta.url), 'utf8'))
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g)!, b => parseInt(b, 16))
const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n)), name = (n: number) => key(n).toBase58()

describe('reading a table', () => {
  const stored: { match: number; step: number; bytes: string }[] = fixture('tables')
  const recorded: { start: [number, number]; steps: { do: [string, ...number[]] }[] }[] = fixture('matches')

  test('every stored match comes out exactly as the rules left it', () => {
    let checked = 0
    for (const [n, { start, steps }] of recorded.entries()) {
      const m: Match = createMatch(start[0], start[1])
      for (const [i, { do: [what, ...a] }] of steps.entries()) {
        if (what === 'advance') advance(m, a[0], a[1], a[2])
        else if (what === 'lock') lock(m, a[1], a[0])
        else if (what === 'show') show(m, a[1], a[2] as Card, a[3] as Card, a[0])
        else deal(m, Uint8Array.from(a.slice(1)), a[0])
        const saved = stored.find(s => s.match === n && s.step === i)
        if (!saved) continue
        expect(readTable(fromHex(saved.bytes))!.match, `match ${n}, step ${i}`).toEqual(m)
        checked++
      }
    }
    expect(checked).toBe(stored.length)
  })
  test('the rest of the table is read too', () => {
    const { match: _, ...rest } = readTable(fromHex(stored[1].bytes))!
    expect(rest).toEqual({ duel: name(9), coin: 0, wallets: [name(1), name(2)], keys: [name(3), name(4)], ready: [true, false], locks: ['05'.repeat(32), '06'.repeat(32)], since: 1_797_000_001, asked: 1_797_000_002, over: 1_797_000_003 })
  })
  test('anything that is not a table is refused', () => {
    expect(readTable(new Uint8Array(0))).toBeNull()
    expect(readTable(new Uint8Array(780))).toBeNull()
    expect(readTable(fromHex(stored[0].bytes).slice(0, 700))).toBeNull()
    expect(readTable(fromHex(fixture('duel')))).toBeNull()
  })
})

describe('reading a duel', () => {
  const stored = fromHex(fixture('duel')), address = key(8)
  test('everything that was agreed is there', () => {
    expect(readDuel(address, stored)).toEqual({ address, stage: Stage.Playing, coin: 255, made: 1_797_000_000_123, stake: 50_000_000, players: [name(1), name(2)], key: name(3), invite: name(4), accepted: 1_797_000_004 })
  })
  test('nobody has accepted it, and anyone may', () => {
    const open = Uint8Array.from(stored)
    open.fill(0, 59, 91) // the second wallet
    open.fill(0, 123, 155) // the key for a friend
    expect(readDuel(address, open)).toMatchObject({ players: [name(1), ''], invite: '' })
  })
  test('anything that is not a duel is refused', () => {
    expect(readDuel(address, new Uint8Array(163))).toBeNull()
    expect(readDuel(address, stored.slice(0, 100))).toBeNull()
  })
})

describe('calling the program', () => {
  test('a call names its accounts in the order the program expects them', () => {
    const ix = call('lock', { player: key(1), table: key(2) }, [9, ...new Uint8Array(32).fill(7)])
    expect(ix.programId.equals(PROGRAM)).toBe(true)
    expect(ix.keys.map(k => [k.pubkey.toBase58(), k.isSigner, k.isWritable])).toEqual([[name(1), true, false], [name(2), false, true]])
    expect([...ix.data.slice(8)]).toEqual([9, ...Array(32).fill(7)])
  })
  test('leaving out an account that has no fixed address is an error', () => {
    expect(() => call('lock', { player: key(1) })).toThrow(/table/)
  })
  test('a given address wins over the fixed one, for a rollup on your own machine', () => {
    const accounts = { payer: key(1), table: key(2), program_identity: key(4), oracle_queue: key(3) }
    expect(call('roll', accounts).keys[2].pubkey.equals(key(3))).toBe(true)
  })
  test('numbers are written with the smallest byte first', () => {
    expect([...bytes(258, 8)]).toEqual([2, 1, 0, 0, 0, 0, 0, 0])
    expect([...bytes(1_797_000_000_123, 8)]).toEqual([...new Uint8Array(new BigUint64Array([1_797_000_000_123n]).buffer)])
  })
  test('each duel has a table of its own, and each table a crank', async () => {
    const [a, b] = [await duelAddress(key(1), 5), await duelAddress(key(1), 6)], [s, t] = [await tableAddress(a), await tableAddress(b)]
    expect(new Set([a, b, await duelAddress(key(2), 5), s, t, await crankAddress(s), await crankAddress(t)].map(k => k.toBase58())).size).toBe(7)
  })
})

/** programs/hot-hand/tests/recorded.rs expects the same bytes from the program. */
test('a locked card has the fingerprint the program makes', async () => {
  const print = await fingerprint(key(7), 9, 1, { card: Card.Steal, target: Card.Sell }, new Uint8Array(32).fill(3))
  expect(print).toBe('08d62b1d43e72a4aa9e5375b8af5f87a68ed62721d23802c466336a3d0fba145')
})

describe('guessing the rollup clock', () => {
  /** Asks a clock that is `offset` ahead of ours, and only tells whole seconds, over a slow line. */
  const ask = (guess: ClockGuess, sent: number, offset: number, there = 0.05, back = 0.05) => guess.add(sent, sent + there + back, Math.floor(sent + there + offset))
  test('a second of questions pins it down to less than a tenth', () => {
    const guess = new ClockGuess()
    for (let i = 0; i < 12; i++) ask(guess, 100 + i * 0.1, 1000.37)
    expect(Math.abs(guess.at(200) - 1200.37)).toBeLessThan(0.1)
  })
  test('one slow answer does not make it worse', () => {
    const guess = new ClockGuess()
    for (let i = 0; i < 12; i++) ask(guess, 100 + i * 0.1, 1000.37)
    const before = guess.at(200)
    ask(guess, 110, 1000.37, 1.2, 0.1)
    expect(Math.abs(guess.at(200) - before)).toBeLessThan(0.1)
  })
  test('it knows how sure it is', () => {
    const guess = new ClockGuess()
    expect(guess.width).toBe(Infinity)
    ask(guess, 100, 1000.37)
    expect(guess.width).toBeCloseTo(1.1)
  })
  test('if either clock jumps, the newest answer wins', () => {
    const guess = new ClockGuess()
    for (let i = 0; i < 12; i++) ask(guess, 100 + i * 0.1, 1000.37)
    for (let i = 0; i < 12; i++) ask(guess, 300 + i * 0.1, 1030.62)
    expect(Math.abs(guess.at(400) - 1430.62)).toBeLessThan(0.1)
  })
})
