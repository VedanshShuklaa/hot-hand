/**
 * Plays thousands of bot matches on recorded SOL prices and prints how balanced the rules are.
 * Run with: pnpm balance [matches per line]
 */
import prices from './sol-prices.json'
import { chooseCard, choosePick } from '../src/bot'
import { Card, DOLLAR, End, Ev, Phase, RULES, advance, canPlay, createMatch, deal, lock, needsCards, show, worth, type Match, type Rules } from '../src/rules'

export interface Style { card: 'smart' | 'random'; devil: 'bot' | 'always' | 'never' | 'behind' }

interface Result {
  win: number; gap: number; leads: number; comeback: number; lastGap: number
  knockout: number; early: number; stuck: number; turns: number; burned: number; devils: number; secs: number
}

const N = Number(process.argv[2] ?? 4000)

let state = 20261215
function rnd() {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const below = (n: number) => Math.floor(rnd() * n)
const oneOf = <T>(list: readonly T[]) => list[below(list.length)]
const gapOf = (m: Match) => (worth(m, 0) - worth(m, 1)) / DOLLAR

function choose(m: Match, who: number, style: Style): Card {
  const behind = (who ? -1 : 1) * gapOf(m) < -10
  if (style.devil === 'always' || (style.devil === 'behind' && behind)) return Card.Devil
  if (style.devil === 'bot') return choosePick(m, who, rnd)
  const choice = choosePick(m, who, rnd)
  return style.card === 'random' || choice === Card.Devil ? m.offer[below(2)] : choice
}

function act(m: Match, who: number, style: Style): { card: Card; target: Card } | null {
  if (m.phase !== Phase.Turn || m.turn === m.rules.turns) return null
  if (style.card === 'smart') return chooseCard(m, who, rnd)
  const legal = m.players[who].hand.filter(c => canPlay(m, who, c))
  if (!legal.length) return null
  const card = oneOf(legal)
  const target = card === Card.Steal ? oneOf(m.players[1 - who].hand.filter(c => c !== Card.Debt)) : Card.None
  return { card, target }
}

export function simulate(a: Style, b: Style, rules: Rules): Result {
  const window = oneOf(prices.windows)
  const from = below(window.length - 260)
  const at = (t: number) => window[from + t] * 1_000_000
  const m = createMatch(0, at(0), rules)
  const styles = [a, b]
  const r: Result = { win: 0, gap: 0, leads: 0, comeback: 0, lastGap: 0, knockout: 0, early: 0, stuck: 0, turns: 0, burned: 0, devils: 0, secs: 0 }
  let leader = 0
  let when = [0, 0]
  const chosen: ReturnType<typeof act>[] = [null, null]
  let seen = ''
  for (let t = 0; m.phase !== Phase.Over; t++) {
    const before = m.seq
    advance(m, t, at(t))
    for (const e of m.log.slice(m.log.length - (m.seq - before))) {
      if (e.kind === Ev.Burn) r.burned++
      if (e.kind === Ev.Play && e.card === Card.Devil) r.devils++
    }
    if (needsCards(m)) {
      if (m.round === rules.rounds - 2) r.lastGap = gapOf(m)
      deal(m, Uint8Array.from({ length: 32 }, () => below(256)), t)
    }
    const key = [m.phase, m.round, m.turn].join()
    if (key !== seen) {
      seen = key
      when = [0, 1].map(() => m.bell - 8 + below(5))
      if (m.phase === Phase.Turn && m.turn < rules.turns) {
        r.turns += 2
        r.stuck += [0, 1].filter(who => !m.players[who].hand.some(c => canPlay(m, who, c))).length
      }
    }
    for (const who of [0, 1]) {
      if (when[who] !== t) continue
      const c = m.phase === Phase.Draft ? { card: choose(m, who, styles[who]), target: Card.None } : act(m, who, styles[who])
      if (c && lock(m, who, t)) chosen[who] = c
    }
    // Cards are shown when the rival can't choose any more, and flip at the bell.
    chosen.forEach((c, who) => { if (c && show(m, who, c.card, c.target, t)) chosen[who] = null })
    if (m.phase === Phase.Turn) {
      const gap = gapOf(m), now = Math.abs(gap) < 0.5 ? leader : Math.sign(gap)
      if (leader && now !== leader) r.leads++
      leader = now
    }
    r.secs = t
  }
  const gap = gapOf(m)
  r.win = m.winner === 0 ? 1 : m.winner === 1 ? 0 : 0.5
  r.gap = Math.abs(gap)
  r.knockout = Number(m.end === End.Knockout)
  r.early = Number(m.end === End.Knockout && m.round < rules.rounds - 1)
  r.comeback = Number(m.round === rules.rounds - 1 && gap * r.lastGap < 0)
  return r
}

const percent = (x: number) => `${(100 * x).toFixed(1)}%`

function line(label: string, a: Style, b: Style, rules: Rules) {
  const all = Array.from({ length: N }, () => simulate(a, b, rules))
  const avg = (key: keyof Result) => all.reduce((sum, r) => sum + r[key], 0) / N
  const gaps = all.map(r => r.gap).sort((x, y) => x - y)
  console.log([
    `${label.padEnd(30)} first wins ${percent(avg('win'))}`,
    `gap $${gaps[N >> 1].toFixed(0)} (one in ten over $${gaps[Math.floor(N * 0.9)].toFixed(0)})`,
    `lead changes ${avg('leads').toFixed(1)}`,
    `last-round comeback ${percent(avg('comeback'))}`,
    `knockout ${percent(avg('knockout'))}, before last round ${percent(avg('early'))}`,
    `nothing playable ${percent(avg('stuck') / avg('turns'))}`,
    `burned ${avg('burned').toFixed(1)}`,
    `devil ${avg('devils').toFixed(2)}`,
    `${avg('secs').toFixed(0)} s`,
  ].join(' | '))
}

/** How often a player $20 to $45 behind before the last round goes on to win. */
export function rescue(devil: Style['devil'], rules: Rules = RULES, n = N) {
  let wins = 0
  for (let found = 0; found < n;) {
    const r = simulate({ card: 'smart', devil }, { card: 'smart', devil: 'bot' }, rules)
    if (r.lastGap > -20 || r.lastGap < -45) continue
    found++
    wins += r.win
  }
  return percent(wins / n)
}

/**
 * Does one card decide the match? One player picks it for rounds 2 to 4 in turn and plays it at the first
 * bell of that round, against a rival who never signs. Says how often that player goes on to win when the
 * coin rose between that bell and the end of the round, and when it fell.
 */
export function swing(card: Card, rules: Rules = RULES, n = N): string {
  const won = [0, 0], of = [0, 0], moved: number[] = []
  let out = 0
  for (let i = 0; i < n; i++) {
    const window = oneOf(prices.windows), from = below(window.length - 260), me = below(2), round = 1 + (i % 3), up = rnd() < 0.5
    // Half of the recordings are turned upside down, so one that happened to rise can't tilt the result.
    const at = (t: number) => Math.round((up ? window[from + t] : 2 * window[from] - window[from + t]) * 1_000_000)
    const m = createMatch(0, at(0), rules), chosen: ReturnType<typeof act>[] = [null, null], usual: Style = { card: 'smart', devil: 'never' }
    let first = 0, before = 0, last = 0, after = 0
    for (let t = 0; m.phase !== Phase.Over; t++) {
      advance(m, t, at(t))
      if (needsCards(m)) deal(m, Uint8Array.from({ length: 32 }, () => below(256)), t)
      const ours = m.round === round && m.phase === Phase.Turn
      if (ours && m.turn === 1 && !first) [first, before] = [m.index, worth(m, me)]
      if (first && !last && !ours) [last, after] = [m.index, worth(m, me)]
      if (m.phase === Phase.Draft && m.round + 1 === round) m.offer = [card, card, card]
      for (const who of [0, 1]) {
        if (t !== m.bell - 4) continue
        let c = m.phase === Phase.Draft ? { card: m.round + 1 === round ? card : choose(m, who, usual), target: Card.None } : act(m, who, usual)
        if (who === me && ours && !m.turn && canPlay(m, me, card)) c = { card, target: Card.None }
        if (c && lock(m, who, t)) chosen[who] = c
      }
      // The rival has the card in this test too, so it is taken away again.
      if (m.round === round && m.phase === Phase.Deal) m.players[1 - me].hand = m.players[1 - me].hand.map(c => (c === card ? Card.Hold : c))
      chosen.forEach((c, who) => { if (c && show(m, who, c.card, c.target, t)) chosen[who] = null })
    }
    if (!first) continue
    if (!last) [last, after] = [m.index, worth(m, me)]
    const rose = Number(last > first)
    of[rose]++
    won[rose] += m.winner < 0 ? 0.5 : Number(m.winner === me)
    moved.push(Math.abs(after - before) / DOLLAR)
    out += Number(m.end === End.Knockout)
  }
  moved.sort((a, b) => a - b)
  return `wins ${percent(won[1] / of[1])} when the coin rises and ${percent(won[0] / of[0])} when it falls, usual swing $${moved[moved.length >> 1].toFixed(0)}, wiped out ${percent(out / moved.length)}`
}

if (import.meta.main) {
  const smart: Style = { card: 'smart', devil: 'bot' }
  const random: Style = { card: 'random', devil: 'bot' }
  const signs = (devil: Style['devil']): Style => ({ card: 'smart', devil })
  line('smart v smart', smart, smart, RULES)
  line('smart v random', smart, random, RULES)
  line('always signs v never signs', signs('always'), signs('never'), RULES)
  line('signs when behind v never', signs('behind'), signs('never'), RULES)
  console.log()
  for (const [name, card] of [['Buy', Card.Buy], ['All in', Card.AllIn], ['The devil', Card.Devil]] as const) console.log(`${name.padEnd(10)} ${swing(card)}`)
  console.log(`\n$20 to $45 behind before the last round: normal pick wins ${rescue('never')}, devil wins ${rescue('always')}`)
}
