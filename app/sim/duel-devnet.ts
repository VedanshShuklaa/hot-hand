/**
 * Two bots bet against each other on devnet and play one whole match, the way two browsers would: one locks
 * a bet for a friend, the other takes it with the link, both play, and the bets are paid out on Solana.
 * It moves devnet SOL: give it two throwaway wallets with at least 2 devnet SOL each, as keypair files.
 * KEY0=a.json KEY1=b.json pnpm duel:devnet
 */
import { readFileSync } from 'fs'
import { Keypair } from '@solana/web3.js'
import { Bank, inSol } from '../src/chain/bank'
import { connectRollup } from '../src/chain/connect'
import type { LiveTable } from '../src/chain/live'
import { Lobby } from '../src/chain/lobby'
import { feed, SOLANA } from '../src/chain/net'
import { privateSender } from '../src/chain/login'
import { pickAddress } from '../src/chain/program'
import { Rpc } from '../src/chain/rpc'
import { Seats } from '../src/chain/seats'
import { throwaway } from '../src/chain/wallet'
import { Wire } from '../src/chain/wire'
import { Rival } from '../src/match/rival'
import { Card, Ev, Phase, canLock, worth } from '../src/rules'

if (!process.env.KEY0 || !process.env.KEY1) throw new Error('Give two throwaway keypair files, each with 2 devnet SOL: KEY0=a.json KEY1=b.json pnpm duel:devnet')
const env = process.env
const word = (list: object, n: number) => Object.entries(list).find(([, v]) => v === n)![0]
const began = performance.now(), say = (text: string) => console.log(`${((performance.now() - began) / 1000).toFixed(2).padStart(7)}  ${text}`)
const money = (amount: number) => `$${(amount / 10_000).toFixed(2)}`
const memory = (): Storage => { const all = new Map<string, string>(); return { get length() { return all.size }, key: i => [...all.keys()][i] ?? null, getItem: k => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: k => void all.delete(k), clear: () => all.clear() } }

const solana = new Rpc(SOLANA, 'confirmed')
const sender = privateSender(env.VITE_ROLLUP!)
const rollup = await connectRollup(new Wire(env.VITE_ROLLUP_WIRE!), new Rpc(env.VITE_ROLLUP!, 'processed'), {}, sender)
// DEBUG=1 prints every move sent to the rollup, and what became of it.
const stranger = await Keypair.generate()
if (env.DEBUG) {
  const send = rollup.send.bind(rollup)
  rollup.send = async (player, table, move) => {
    const at = performance.now(), what = `${move.do}${'step' in move ? ` step ${move.step}` : ''} by ${player.publicKey.toBase58().slice(0, 4)}`
    try { await send(player, table, move); say(`  sent ${what}, ${Math.round(performance.now() - at)} ms`) } catch (e) { say(`  refused ${what}: ${e instanceof Error ? e.message : e}`); throw e }
    // The player who locked can read their pick back; a stranger who logged in can't.
    if (move.do === 'lock') {
      const [own, rival, theirs] = await Promise.all([rollup.pick(player, table, move.who), rollup.pick(player, table, 1 - move.who), rollup.pick(stranger, table, move.who)])
      // The lock's own transaction carries the card too, so it has to stay hidden as well.
      const pick = (await pickAddress(table, move.who)).toBase58(), [mine, outside] = await Promise.all([sender(player), sender(stranger)])
      // The newest transaction that wrote to the pick is this lock; the ticks only read it.
      type Tx = { transaction: { message: { instructions: unknown[] } }; meta: { logMessages?: string[] } | null } | null
      const get = (rpc: Rpc, signature: string) => rpc.ask<Tx>('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]).catch(() => null)
      let lock = '', outsider: Tx = null
      for (const { signature } of await mine.ask<{ signature: string }[]>('getSignaturesForAddress', [pick, { limit: 6 }])) {
        if ((await get(mine, signature))?.meta?.logMessages?.some(line => line.includes('Instruction: Lock'))) { lock = signature; outsider = await get(outside, signature); break }
      }
      // An outsider gets the signature and an empty message: no accounts, no instructions, no logs.
      const leaked = !!outsider && (outsider.transaction.message.instructions.length > 0 || !!outsider.meta?.logMessages?.length)
      say(`  pick ${move.who} as its owner: ${own ? `${word(Card, own.choice.card)} for step ${own.step}` : 'nothing'}; as the rival: ${rival ? 'READABLE' : 'hidden'}; as a stranger: ${theirs ? 'READABLE' : 'hidden'}; its lock as a stranger: ${!lock ? 'not found' : leaked ? 'READABLE' : 'hidden'}`)
    }
  }
}
const lobbies = [0, 1].map(() => new Lobby(new Bank(solana), rollup, new Seats(memory(), memory()), feed))
const keyed = (file: string) => { const tab = memory(); tab.setItem('hot-hand wallet', readFileSync(file, 'utf8')); return tab }
const wallets = await Promise.all([throwaway(solana, keyed(env.KEY0!)), throwaway(solana, keyed(env.KEY1!))])
const balance = async (i: number) => (await solana.ask<{ value: number }>('getBalance', [wallets[i].address.toBase58(), { commitment: 'confirmed' }])).value
const before = await Promise.all([balance(0), balance(1)])
say(`two wallets with ${inSol(before[0])} and ${inSol(before[1])}`)

const coin = Number(env.COIN ?? 1), stake = 50_000_000
const offer = await lobbies[0].offer(wallets[0], { coin, stake, friend: true })
say(`player 0 locked ${inSol(stake)} for a friend, duel ${offer.address.toBase58()}`)
const waiting = lobbies[0].taken(offer.address, () => false)
const duel = (await lobbies[1].read(offer.address))!
const tables: LiveTable[] = [null!, await lobbies[1].accept(wallets[1], duel, offer.invite.secret)]
say('player 1 locked the same bet with the link')
tables[0] = (await waiting)!
say(`both sit at table ${tables[0].address.toBase58()}`)
await tables[0].begun

const minds = tables.map(t => new Rival(t.me))
const seenAbout = ['', ''], seenCan = [false, false]
let seen = 0
await new Promise<void>(done => {
  const timer = setInterval(() => {
    tables.forEach((t, i) => {
      if (env.DEBUG) {
        const m = t.match, can = canLock(m, t.me, t.now), about = `${word(Phase, m.phase)} round ${m.round} turn ${m.turn} bell ${m.bell} locked ${m.players.map(p => +p.locked).join('')}`
        if (about !== seenAbout[i] || can !== seenCan[i]) say(`  player ${t.me} sees ${about}, now ${t.now.toFixed(2)}, may lock: ${can}`)
        seenAbout[i] = about
        seenCan[i] = can
      }
      const move = minds[i].decide(t.match, t.now)
      if (move && env.DEBUG) say(`  player ${t.me} locks ${word(Card, move.card)} at ${t.now.toFixed(2)}`)
      if (move && !t.lock(move.card, move.target)) say(`player ${t.me} could not lock ${word(Card, move.card)}`)
    })
    const m = tables[0].match
    for (const e of m.log.slice(Math.max(0, m.log.length - (m.seq - seen)))) say(`${word(Ev, e.kind).padEnd(8)} player ${e.who} ${e.card ? word(Card, e.card) : ''} ${e.amount ? money(e.amount) : ''}`)
    seen = m.seq
    if (tables.every(t => t.match.phase === Phase.Over)) { clearInterval(timer); done() }
  }, 1000 / 60)
})

const m = tables[0].match
say(`${m.winner < 0 ? 'a draw' : `player ${m.winner} wins`}: ${money(worth(m, 0))} to ${money(worth(m, 1))}`)
say(`both pages agree: ${JSON.stringify(tables[0].match.players) === JSON.stringify(tables[1].match.players)}`)
say(`player 0 locked their cards in ${tables[0].lag ?? '?'} ms the last time, player 1 in ${tables[1].lag ?? '?'} ms`)
const paid = await lobbies[0].payout(duel, () => false)
if (!paid) {
  say('the payout did not happen by itself, so player 0 asks for it')
  await lobbies[0].collect(wallets[0], duel)
}
const after = await Promise.all([balance(0), balance(1)])
say(`paid out. Wallets changed by ${inSol(after[0] - before[0])} and ${inSol(after[1] - before[1])}`)
process.exit(0)
