/**
 * Tests rule changes in bot matches. Every pairing is played twice on the same prices and the same
 * random cards, with the seats swapped. The search bot tries each choice on sampled futures taken
 * from other price windows, which also measures how much each of its decisions mattered.
 *
 *   bun sim/next/run.ts <line> [pairs] [futures]
 */
import prices from '../sol-prices.json'
import { bestSteal, chooseCard, choosePick, type Choice } from './bot'
import { Card, DOLLAR, End, Ev, Phase, RULES, advance, canPlay, createMatch, deal, lock, needsCards, show, worth, type Match, type Rules } from './rules'

type Policy = 'random' | 'relative' | 'search' | 'spare'
const windows = prices.windows as number[][]

let state = 1
const rnd = () => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const below = (n: number) => Math.floor(rnd() * n)
const oneOf = <T>(l: readonly T[]) => l[below(l.length)]
const bytes = () => Uint8Array.from({ length: 32 }, () => below(256))
const gapOf = (m: Match) => (worth(m, 0) - worth(m, 1)) / DOLLAR

function legal(m: Match, who: number): Choice[] {
  const out: Choice[] = []
  for (const card of new Set(m.players[who].hand)) {
    const target = card === Card.Steal ? bestSteal(m, who) : Card.None
    if (canPlay(m, who, card, target) && (card !== Card.Steal || target)) out.push({ card, target })
  }
  return out
}

function apply(m: Match, who: number, c: Choice | null) {
  const p = m.players[who]
  if (c && canPlay(m, who, c.card, c.target)) Object.assign(p, { locked: true, shown: c.card, target: c.target })
}

function pickFor(m: Match, who: number, policy: Policy): Card {
  const ok = m.offer.filter(c => c !== Card.Devil || m.players[who].devilOk)
  if (policy === 'random') return oneOf(ok)
  const ahead = (worth(m, who) - worth(m, 1 - who)) > 0
  if (policy === 'spare' && ahead && ok.includes(Card.Devil)) return Card.Devil
  return choosePick(m, who, rnd)
}

const clone = (m: Match): Match => ({
  ...m, offer: [...m.offer], log: [],
  players: m.players.map(p => ({ ...p, hand: [...p.hand], basics: [...p.basics] })) as Match['players'],
})

/** Plays the rest of the match bell to bell with the relative bot on both sides. */
function rollout(start: Match, me: number, mine: Choice | null, path: number[], from: number, t0: number): number {
  const m = clone(start)
  apply(m, me, mine)
  apply(m, 1 - me, chooseCard(m, 1 - me, rnd))
  for (let guard = 0; m.phase !== Phase.Over && guard < 80; guard++) {
    const now = m.bell
    advance(m, now, path[Math.min(path.length - 1, from + now - t0)] * 1_000_000)
    if ((m.phase as Phase) === Phase.Over) break
    if (needsCards(m)) {
      deal(m, bytes(), now)
      for (const who of [0, 1]) Object.assign(m.players[who], { locked: true, shown: pickFor(m, who, 'relative') })
    } else if (m.phase === Phase.Turn && m.turn < m.rules.turns) for (const who of [0, 1]) apply(m, who, chooseCard(m, who, rnd))
  }
  return m.winner === me ? 1 : m.winner < 0 ? 0.5 : 0
}

const impacts: number[] = []

function search(m: Match, who: number, t: number, K: number): Choice | null {
  const options: (Choice | null)[] = [null, ...legal(m, who)]
  if (options.length === 1) { impacts.push(0); return null }
  const futures = Array.from({ length: K }, () => { const w = oneOf(windows); return { w, from: below(w.length - 300), seed: below(2 ** 31) } })
  const keep = state
  const scores = options.map(c => {
    let sum = 0
    for (const f of futures) { state = f.seed; sum += rollout(m, who, c, f.w, f.from, t) }
    return sum / K
  })
  state = keep
  impacts.push(Math.max(...scores) - Math.min(...scores))
  // On a tie, keep to what the relative bot would do rather than letting a card burn.
  const usual = chooseCard(m, who, rnd), u = options.findIndex(o => o?.card === usual?.card)
  const best = Math.max(...scores)
  return u >= 0 && scores[u] >= best - 1 / K ? options[u] : options[scores.indexOf(best)]
}

function decide(m: Match, who: number, policy: Policy, t: number, K: number): Choice | null {
  if (policy === 'search') return search(m, who, t, K)
  if (policy === 'random') { const l = legal(m, who); const i = below(l.length + 1); return i < l.length ? l[i] : null }
  return chooseCard(m, who, rnd)
}

interface Tally { n: number; win: number; ko: number; koPlain: number; stuck: number; turns: number; leads: number; secs: number; devils: number; behind: number; rescued: number }
const tally = (): Tally => ({ n: 0, win: 0, ko: 0, koPlain: 0, stuck: 0, turns: 0, leads: 0, secs: 0, devils: 0, behind: 0, rescued: 0 })

function match(rules: Rules, pol: [Policy, Policy], seed: number, K: number, s: Tally, a: number) {
  state = seed
  const w = oneOf(windows), from = below(w.length - 300), at = (t: number) => w[from + t] * 1_000_000
  const m = createMatch(0, at(0), rules)
  const chosen: (Choice | null)[] = [null, null]
  let done = '', lastGap = 0, leader = 0, t = 0
  for (; m.phase !== Phase.Over && t < 600; t++) {
    const before = m.seq
    advance(m, t, at(t))
    for (const e of m.log.slice(m.log.length - Math.min(m.log.length, m.seq - before))) if (e.kind === Ev.Play && e.card === Card.Devil) s.devils++
    if (needsCards(m)) {
      if (m.round === rules.rounds - 2) lastGap = gapOf(m)
      deal(m, bytes(), t)
      for (const who of [0, 1]) { lock(m, who, t); show(m, who, pickFor(m, who, pol[who]), Card.None, t) }
    }
    const key = `${m.round}.${m.turn}`
    if (m.phase === Phase.Turn && m.turn < rules.turns && t >= m.bell - 3 && key !== done) {
      done = key
      s.turns += 2
      s.stuck += [0, 1].filter(who => !legal(m, who).length).length
      const c = [0, 1].map(who => decide(m, who, pol[who], t, K))
      for (const who of [0, 1]) chosen[who] = c[who] && lock(m, who, t) ? c[who] : null
    }
    chosen.forEach((c, who) => { if (c && show(m, who, c.card, c.target, t)) chosen[who] = null })
    if (m.phase === Phase.Turn) {
      const g = gapOf(m), now = Math.abs(g) < 0.5 ? leader : Math.sign(g)
      if (leader && now !== leader) s.leads++
      leader = now
    }
  }
  s.n++
  s.secs += t
  s.win += m.winner === a ? 1 : m.winner < 0 ? 0.5 : 0
  if (m.end === End.Knockout) { s.ko++; if (m.koLev === 1) s.koPlain++ }
  const g = Math.abs(lastGap)
  if (g >= 20 && g <= 45) { s.behind++; if (m.winner === (lastGap > 0 ? 1 : 0)) s.rescued++ }
}

/** Plays pairs of matches, the first policy in each seat once. */
function run(rules: Rules, a: Policy, b: Policy, pairs: number, K = 0): Tally {
  const s = tally()
  for (let i = 0; i < pairs; i++) {
    match(rules, [a, b], 1000 + i * 7919, K, s, 0)
    match(rules, [b, a], 1000 + i * 7919, K, s, 1)
  }
  return s
}

const pc = (x: number) => (100 * x).toFixed(1) + '%'
const NEW: Partial<Rules> = { hand: 'new', behind: 5, stealDevil: false }
const VARIANTS: Record<string, Partial<Rules>> = {
  today: {},
  hand: { hand: 'new' },
  d1: { ...NEW, devil: 'd1' },
  d2: { ...NEW, devil: 'd2' },
  d3: { ...NEW, devil: 'd3' },
  'd2 floor': { ...NEW, devil: 'd2', floor: 10 },
}

const [what = 'quick', pairsText = '1000', kText = '24'] = process.argv.slice(2)
const pairs = Number(pairsText), K = Number(kText)
for (const [name, v] of Object.entries(VARIANTS)) {
  const rules = { ...RULES, ...v }
  if (what === 'quick') {
    const r = run(rules, 'relative', 'random', pairs), e = run(rules, 'relative', 'relative', pairs)
    console.log([
      `${name.padEnd(9)} relative beats random ${pc(r.win / r.n)}`,
      `nothing playable ${pc(e.stuck / e.turns)}`,
      `lead changes ${(e.leads / e.n).toFixed(1)}`,
      `$20-45 behind wins ${pc(e.rescued / e.behind)}`,
      `knockouts ${pc(e.ko / e.n)} (no devil ${pc(e.koPlain / e.n)})`,
      `devils ${(e.devils / e.n).toFixed(2)}`,
      `${(e.secs / e.n).toFixed(0)} s`,
    ].join(' | '))
  } else if (what === 'spare' && name.startsWith('d')) {
    const r = run({ ...rules, behind: -1 }, 'spare', 'relative', pairs)
    console.log(`${name.padEnd(9)} leader takes a spare devil: wins ${pc(r.win / r.n)} against one who doesn't`)
  } else if (what === 'search' && (name === 'today' || name === 'hand' || name === 'd2')) {
    impacts.length = 0
    const r = run(rules, 'search', 'relative', pairs, K)
    const sorted = [...impacts].sort((x, y) => x - y)
    console.log(`${name.padEnd(9)} search beats relative ${pc(r.win / r.n)} | decisions that barely matter (<2 points) ${pc(sorted.filter(x => x < 0.02).length / sorted.length)} | median decision moves win chance ${pc(sorted[sorted.length >> 1])}`)
  }
}
