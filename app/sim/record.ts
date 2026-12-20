/**
 * Plays random matches and writes down every step with the state after it. The Rust program
 * replays the file and has to end up with exactly the same numbers.
 * Run with: pnpm record
 */
import { writeFileSync } from 'node:fs'
import { Card, Phase, advance, canPlay, createMatch, deal, lock, needsCards, show, type Match } from '../src/rules'

let state = 7
function rnd() {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const below = (n: number) => Math.floor(rnd() * n)
const oneOf = <T>(list: readonly T[]) => list[below(list.length)]
const fill = (cards: readonly Card[], size: number) => Array.from({ length: size }, (_, i) => cards[i] ?? Card.None)

/** The whole match as a flat list of numbers, in the order the Rust test expects. */
function flat(m: Match, from: number): number[] {
  return [
    m.phase, m.round, m.turn, m.bell, m.price, m.anchor, m.base, m.index, ...fill(m.offer, 3), m.winner, m.end, m.seq,
    ...m.players.flatMap(p => [p.cash, p.sol, p.mark, p.lev, p.short, p.shortMark, +p.shield, ...fill(p.hand, 3), +p.locked, p.shown, p.target, p.owed, p.bill, ...fill(p.basics, 2)]),
    ...m.log.slice(Math.max(0, m.log.length - (m.seq - from))).flatMap(e => [e.kind, e.who, e.card, e.amount, e.taken, e.index]),
  ]
}

/** `stuck` is how often prices stop coming for good. */
function record(wild: number, first: number, stuck: number) {
  let now = 1_797_336_000 + below(1000), price = first + below(1_000_000), stopped = 0
  const m = createMatch(now, price), start = [now, price], steps: { do: (number | string)[]; ok: boolean; then: number[] }[] = []
  const step = (words: (number | string)[], run: () => boolean) => {
    const from = m.seq, ok = run()
    steps.push({ do: words, ok, then: flat(m, from) })
  }
  while (m.phase !== Phase.Over) {
    // Now and then nobody looks at the match for a while, sometimes for longer than it waits for anyone.
    now += rnd() < 0.03 ? 8 + below(rnd() < 0.1 ? 90 : 25) : below(2)
    price = Math.round(price * (1 + (rnd() - 0.5) * wild))
    const who = below(2), p = m.players[who], dice = rnd()
    if (needsCards(m) && dice < 0.7) {
      const seed = Array.from({ length: 32 }, () => below(256))
      step(['deal', now, ...seed], () => deal(m, Uint8Array.from(seed), now))
    } else if (dice < (p.locked ? 0.1 : 0.35)) step(['lock', now, who], () => lock(m, who, now))
    else if (dice < 0.75) {
      // Mostly cards that are allowed, and some that aren't.
      const legal = m.phase === Phase.Draft ? m.offer : [...p.hand, Card.Stay].filter(c => canPlay(m, who, c)), card = rnd() < 0.85 && legal.length ? oneOf(legal) : below(11) as Card
      const target = card === Card.Steal || rnd() < 0.1 ? oneOf([...m.players[1 - who].hand, Card.None]) : Card.None
      step(['show', now, who, card, target], () => show(m, who, card, target, now))
    } else {
      // The price is usually a moment old, and once in a while it is stuck.
      if (rnd() < stuck) stopped ||= now
      const at = stopped || now - (rnd() < 0.5 ? 0 : rnd() < 0.95 ? 1 : 100)
      step(['advance', now, price, at], () => { advance(m, now, price, at); return true })
    }
  }
  return { start, steps }
}

// SOL, BTC and XRP: the biggest and the smallest price on the list have to work too.
const FIRST = [5_583_826_657, 4_590_000_279_767, 78_084_220]
const matches = Array.from({ length: 40 }, (_, i) => record([0.0002, 0.0006, 0.002, 0.006][i % 4], FIRST[i % 3], i % 5 === 4 ? 0.02 : 0))
const file = new URL('../../programs/hot-hand/tests/fixtures/matches.json', import.meta.url)
writeFileSync(file, `[\n${matches.map(m => JSON.stringify(m)).join(',\n')}\n]\n`)

const all = matches.flatMap(m => m.steps), count = (kind: string, ok: boolean) => all.filter(s => s.do[0] === kind && s.ok === ok).length
const last = matches.map(m => m.steps.at(-1)!.then)
console.log(`${matches.length} matches, ${all.length} steps, ended by points ${last.filter(t => t[12] === 1).length}, knockout ${last.filter(t => t[12] === 2).length}, called off ${last.filter(t => t[12] === 3).length}`)
for (const kind of ['advance', 'lock', 'show', 'deal']) console.log(`${kind}: ${count(kind, true)} worked, ${count(kind, false)} refused`)
