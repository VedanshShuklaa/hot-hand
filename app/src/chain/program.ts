/** How to talk to the program in programs/hot-hand: its addresses, its calls and the bytes it stores. */
import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { Card, RULES, type End, type Ev, type LogEntry, type Match, type Phase, type Player } from '../rules'
import idl from './hot_hand.json'

export const PROGRAM = new PublicKey(idl.address)
/** The program that keeps accounts safe on Solana while a rollup works on them. */
export const DELEGATION = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh')
const HYDRA = new PublicKey('eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf')
/** The program that decides who may read an account on the private rollup. */
const PERMISSIONS = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1')

// --- Calls -----------------------------------------------------------------

type CallName = (typeof idl.instructions)[number]['name']
interface AccountSpec { name: string; writable?: boolean; signer?: boolean; address?: string }

/** Builds one call. Accounts with a fixed address may be left out. */
export function call(name: CallName, accounts: Record<string, PublicKey>, args: ArrayLike<number> = []): TransactionInstruction {
  const { discriminator, accounts: specs } = idl.instructions.find(i => i.name === name)!
  const keys = (specs as AccountSpec[]).map(({ name: account, writable = false, signer = false, address }) => {
    const pubkey = accounts[account] ?? (address && new PublicKey(address))
    if (!pubkey) throw new Error(`${name} needs the address of ${account}`)
    return { pubkey, isSigner: signer, isWritable: writable }
  })
  return new TransactionInstruction({ programId: PROGRAM, keys, data: Uint8Array.from([...discriminator, ...Array.from(args)]) })
}

/** A whole number as the program reads it, smallest byte first. */
export const bytes = (n: number | bigint, size: number) => Uint8Array.from({ length: size }, (_, i) => Number((BigInt(n) >> BigInt(i * 8)) & 255n))
export const hex = (list: Uint8Array) => Array.from(list, b => b.toString(16).padStart(2, '0')).join('')
export const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], b => parseInt(b, 16))

// --- Addresses -------------------------------------------------------------

const find = async (program: PublicKey, ...seeds: (string | Uint8Array)[]) =>
  (await PublicKey.findProgramAddress(seeds.map(s => (typeof s === 'string' ? new TextEncoder().encode(s) : s)), program))[0]

export const duelAddress = (creator: PublicKey, made: number) => find(PROGRAM, 'duel', creator.toBytes(), bytes(made, 8))
export const tableAddress = (duel: PublicKey) => find(PROGRAM, 'table', duel.toBytes())
/** Where a player's locked card waits on the rollup, readable only by that player's browser. */
export const pickAddress = (table: PublicKey, who: number) => find(PROGRAM, 'pick', table.toBytes(), Uint8Array.of(who))
/** The permission that keeps a pick private. */
export const permissionAddress = (pick: PublicKey) => find(PERMISSIONS, 'permission:', pick.toBytes())
/** The account that proves to the randomness service that this program is asking. */
export const identityAddress = () => find(PROGRAM, 'identity')
/** A table's scheduled ticks. They have an account of their own. */
export const crankAddress = (table: PublicKey) => find(HYDRA, 'crank', table.toBytes(), new Uint8Array(32))
/** The accounts that take an account to the rollup. `name` is what the program calls it. */
export const deliveryAddresses = async (account: PublicKey, name = 'table') => ({
  [`buffer_${name}`]: await find(PROGRAM, 'buffer', account.toBytes()),
  [`delegation_record_${name}`]: await find(DELEGATION, 'delegation', account.toBytes()),
  [`delegation_metadata_${name}`]: await find(DELEGATION, 'delegation-metadata', account.toBytes()),
})

// --- Stored bytes ----------------------------------------------------------

export const Stage = { Open: 0, Playing: 1, Refunded: 2 } as const
export type Stage = (typeof Stage)[keyof typeof Stage]

/** An agreement between two wallets, and their money. It never leaves Solana. */
export interface Duel {
  address: PublicKey
  stage: Stage
  /** Its place in COINS, or RANDOM_COIN. */
  coin: number
  /** When it was offered, in milliseconds. The page that made it says so. */
  made: number
  /** What each player bets, in lamports. */
  stake: number
  /** Both wallets. The second is '' until someone accepts. */
  players: [string, string]
  /** The key the first player's browser plays with. */
  key: string
  /** Whoever accepts has to sign with this key too. '' when anyone may. */
  invite: string
  /** When it was accepted, in seconds. */
  accepted: number
}

/** One match. It lives on the rollup from the moment the duel is accepted until it is over. */
export interface TableState {
  duel: string
  /** Its place in COINS, or RANDOM_COIN until it has been drawn. */
  coin: number
  wallets: [string, string]
  /** The keys both browsers play with. */
  keys: [string, string]
  ready: [boolean, boolean]
  /** When the first player turned up, randomness was last asked for, and the match was seen to be over. */
  since: number; asked: number; over: number
  match: Match
}

/** Reads one value after another. Null when this isn't an account of that kind. */
function reader(data: Uint8Array, kind: 'Duel' | 'Table', size: number) {
  const mark = idl.accounts.find(a => a.name === kind)!.discriminator
  if (data.length < size || mark.some((b, i) => data[i] !== b)) return null
  const view = new DataView(data.buffer, data.byteOffset)
  let at = mark.length
  const u8 = () => view.getUint8(at++), take = (n: number) => data.slice(at, (at += n))
  return {
    u8, take,
    i8: () => view.getInt8(at++),
    bool: () => u8() === 1,
    u32: () => { at += 4; return view.getUint32(at - 4, true) },
    i64: () => { at += 8; return Number(view.getBigInt64(at - 8, true)) },
    /** A key, or '' for none. */
    key: () => { const key = take(32); return key.some(b => b) ? new PublicKey(key).toBase58() : '' },
    cards: (n: number) => [...take(n)].filter(c => c !== Card.None) as Card[],
    twice: <T>(one: () => T): [T, T] => [one(), one()],
  }
}

/** A player's pick: the card they locked last, and for which bell. */
export function readPick(data: Uint8Array): { step: number; card: Card; target: Card } | null {
  const mark = idl.accounts.find(a => a.name === 'Pick')!.discriminator
  if (data.length < PICK_SIZE || mark.some((b, i) => data[i] !== b)) return null
  // After the table, the bump, the seat and the key.
  const at = 8 + 32 + 1 + 1 + 32
  return { step: data[at], card: data[at + 1] as Card, target: data[at + 2] as Card }
}
const PICK_SIZE = 85

export const DUEL_SIZE = 163
/** Where a duel keeps its stage and the key for a friend. Lists of duels are searched by these. */
export const STAGE_AT = 8, PLAYERS_AT = 27, INVITE_AT = 123
export const DUEL_MARK = Uint8Array.from(idl.accounts.find(a => a.name === 'Duel')!.discriminator)

export function readDuel(address: PublicKey, data: Uint8Array): Duel | null {
  const r = reader(data, 'Duel', DUEL_SIZE)
  if (!r) return null
  const stage = r.u8() as Stage
  r.u8() // The address bump.
  return { address, stage, coin: r.u8(), made: r.i64(), stake: r.i64(), players: r.twice(r.key), key: r.key(), invite: r.key(), accepted: r.i64() }
}

const LOG = 16, TABLE_SIZE = 716

export function readTable(data: Uint8Array): TableState | null {
  const r = reader(data, 'Table', TABLE_SIZE)
  if (!r) return null
  const { u8, i8, u32, i64, bool, key, cards, take, twice } = r
  const duel = key()
  u8() // The address bump.
  const table = { duel, coin: u8(), wallets: twice(key), keys: twice(key), ready: twice(bool), since: i64(), asked: i64(), over: i64() }
  const now = { phase: u8() as Phase, round: u8(), turn: u8(), bell: i64(), price: i64(), anchor: i64(), base: i64(), index: i64() }
  const player = (): Player => ({
    cash: i64(), sol: i64(), mark: i64(), lev: i64(), short: i64(), shortMark: i64(), shield: bool(),
    hand: cards(3), locked: bool(), shown: u8() as Card, target: u8() as Card, owed: i64(), bill: i64(), basics: cards(2),
  })
  const entry = (): LogEntry => ({ kind: u8() as Ev, who: u8(), card: u8() as Card, amount: i64(), taken: u8() as Card, index: i64() })
  const players = twice(player), offer = cards(3), seed = take(32), winner = i8(), end = u8() as End, seq = u32()
  // The log is a ring: event number n is kept at n % 16.
  const ring = Array.from({ length: LOG }, entry), kept = Math.min(seq, LOG)
  const log = Array.from({ length: kept }, (_, i) => ring[(seq - kept + i) % LOG])
  return { ...table, match: { rules: RULES, ...now, players, offer, seed, winner, end, seq, log } }
}
