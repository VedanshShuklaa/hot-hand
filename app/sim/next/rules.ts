/**
 * A copy of src/rules.ts for testing rule changes in bot matches only. Nothing in the game uses it.
 * Variants are switched on through the extra fields at the end of Rules.
 *
 * The rules of Hot Hand: one match, two players, whole numbers only.
 *
 * The on-chain program in programs/hot-hand follows this file step by step and both are
 * checked against the same recorded matches, so a change here needs the same change there.
 *
 * A match moves on at bells. Before a bell each player locks one card, which the other can see
 * happen but not what it is. At the bell both cards flip and take effect at the same price: the
 * first one published at or after the bell, which nobody could know when they chose.
 */

/** Money is stored in hundredths of a cent. */
export const DOLLAR = 10_000
/** The coin's value in the match starts at 1.0 and moves faster than the real price. */
export const ONE = 1_000_000_000

export const Card = { None: 0, Buy: 1, Sell: 2, Hold: 3, AllIn: 4, CashOut: 5, Short: 6, Steal: 7, Shield: 8, Devil: 9, Debt: 10 } as const
export type Card = (typeof Card)[keyof typeof Card]

/** Wait: the match hasn't begun. Deal: cards are landing. Turn: the coin is moving. Draft: pick a card. Over: it's done. */
export const Phase = { Wait: 0, Deal: 1, Turn: 2, Draft: 3, Over: 4 } as const
export type Phase = (typeof Phase)[keyof typeof Phase]

/** How a match ended. Void: prices stopped coming, so nobody wins. */
export const End = { None: 0, Points: 1, Knockout: 2, Void: 3 } as const
export type End = (typeof End)[keyof typeof End]

export const Ev = { Round: 1, Play: 2, Burn: 3, Bell: 4, RoundEnd: 5, Offer: 6, Pick: 7, BurnOut: 8, Over: 9 } as const
export type Ev = (typeof Ev)[keyof typeof Ev]

export interface LogEntry { kind: Ev; who: number; card: Card; amount: number; taken: Card; index: number }

export interface Rules {
  start: number; size: number
  /** What signing the devil's deal costs, and the share of the coin you hold, in percent, that playing his card adds. */
  fee: number; interest: number
  rounds: number; turns: number
  /** How much faster than the real price the coin moves, by round. */
  boost: readonly number[]
  /** How many times further your coin moves in the ten seconds after you play the devil's card. */
  leverage: number
  turnSecs: number; dealSecs: number; draftSecs: number; seedSecs: number
  /** Cards can't be locked any more this long before a bell, which leaves the time to show them. */
  showSecs: number
  /** When no price has come for this long after a bell, the match is off. */
  voidSecs: number
  /** old: Buy, Sell, Hold dealt from a bag. new: no Hold; round one is Sell, Buy, Short; later rounds always Buy and Sell plus the pick; Debt is an extra card on the right. */
  hand: 'old' | 'new'
  /** old: offered to all, fee when picked, 2x for one turn. d1: 2x one turn, no fee. d2: 2x until the round ends, no fee. d3: as d2 plus the fee when played. */
  devil: 'old' | 'd1' | 'd2' | 'd3'
  /** Only a player at least this many dollars behind at the third bell may pick the devil. Below zero: anyone. */
  behind: number
  stealDevil: boolean
  /** The coin's value can't fall below 1/floor of where it stood when the round began. */
  floor: number
}

export const RULES: Rules = {
  start: 100 * DOLLAR, size: 50 * DOLLAR, fee: DOLLAR, interest: 3,
  rounds: 4, turns: 3,
  boost: [300, 400, 500, 600],
  leverage: 2,
  turnSecs: 10, dealSecs: 2, draftSecs: 11, seedSecs: 6, showSecs: 1, voidSecs: 60,
  hand: 'old', devil: 'old', behind: -1, stealDevil: true, floor: 100,
}

export interface Player {
  cash: number
  /** Value of the coin held when the index was at `mark`. */
  sol: number; mark: number; lev: number
  short: number; shortMark: number
  shield: boolean
  /** The card on the left is the one on fire. */
  hand: Card[]
  /** Has chosen for the next bell. */
  locked: boolean
  /** What that was, once it has been shown, and the card it is aimed at. */
  shown: Card; target: Card
  /** What the devil is owed and has not put on a Debt card yet. */
  owed: number
  /** What the Debt card being dealt or held costs when it burns. */
  bill: number
  /** During the draft: two of the next three cards. */
  basics: Card[]
  /** May pick the devil in the coming draft. */
  devilOk: boolean
}

export interface Match {
  rules: Rules
  phase: Phase; round: number
  /** How many bells with cards have rung this round. After the last one only a ride is left. */
  turn: number
  /** What comes next happens at the first price published at or after this, in seconds. */
  bell: number
  price: number
  /** Real price and index when the round began. */
  anchor: number; base: number
  index: number
  players: [Player, Player]
  /** The three cards both players pick one from. */
  offer: Card[]
  seed: Uint8Array
  winner: number; end: End
  /** Number of events so far, and the most recent of them. */
  seq: number; log: LogEntry[]
  /** The leverage of whoever was knocked out, when that ended the match. */
  koLev: number
}

const BASICS: readonly Card[] = [Card.Buy, Card.Sell, Card.Hold]
const OPENING: readonly Card[] = [Card.Sell, Card.Buy, Card.Short]
const first = (rules: Rules) => (rules.hand === 'new' ? OPENING : BASICS)
const POOL: readonly Card[] = [Card.AllIn, Card.CashOut, Card.Short, Card.Steal, Card.Shield]
const CENT = DOLLAR / 100
const LOG_SIZE = 16
const SEATS = [0, 1] as const

const mulDiv = (a: number, b: number, c: number) => Number((BigInt(a) * BigInt(b)) / BigInt(c))

const newPlayer = (rules: Rules): Player => ({
  cash: rules.start, sol: 0, mark: ONE, lev: 1, short: 0, shortMark: ONE, shield: false,
  hand: [...first(rules)], locked: false, shown: Card.None, target: Card.None, owed: 0, bill: 0, basics: [], devilOk: true,
})

export const createMatch = (now: number, price: number, rules: Rules = RULES): Match => ({
  rules, phase: Phase.Deal, round: 0, turn: 0, bell: now + rules.dealSecs,
  price, anchor: price, base: ONE, index: ONE,
  players: [newPlayer(rules), newPlayer(rules)], offer: [],
  seed: new Uint8Array(32), winner: -1, end: End.None, seq: 0, log: [], koLev: 0,
})

// --- What things are worth -------------------------------------------------

export function solValue(p: Player, index: number): number {
  const factor = p.mark + p.lev * (index - p.mark)
  const now = factor <= 0 ? 0 : mulDiv(p.sol, factor, p.mark)
  return p.shield ? Math.max(now, p.sol) : now
}

export function shortValue(p: Player, index: number): number {
  const factor = 2 * p.shortMark - index
  return factor <= 0 ? 0 : mulDiv(p.short, factor, p.shortMark)
}

export const worth = (m: Match, who: number): number => {
  const p = m.players[who]
  return p.cash + solValue(p, m.index) + shortValue(p, m.index)
}

/** Where the index is at this real price. It only moves while the coin is running. */
export function indexAt(m: Match, price: number): number {
  if (m.phase !== Phase.Turn) return m.index
  const moved = m.anchor + m.rules.boost[m.round] * (price - m.anchor)
  return Math.max(Math.floor(m.base / m.rules.floor), moved <= 0 ? 0 : mulDiv(m.base, moved, m.anchor))
}

/** The real price at which leverage wipes this player's coin out, or 0 when it can't. */
export function burnOutPrice(m: Match, who: number): number {
  const p = m.players[who]
  if (p.lev === 1 || !p.sol || m.phase !== Phase.Turn) return 0
  const index = p.mark - Math.floor(p.mark / p.lev)
  return m.anchor + Math.round((m.anchor * (index / m.base - 1)) / m.rules.boost[m.round])
}

// --- Moving money ----------------------------------------------------------

/** Re-values the coin at today's index so the amount can be changed. */
function settle(p: Player, index: number) {
  p.sol = solValue(p, index)
  p.mark = index
}

/** A shield and the devil's leverage both last until the next bell. */
function endTurn(p: Player, index: number, keep = false) {
  settle(p, index)
  p.shield = false
  if (!keep) p.lev = 1
}

function charge(p: Player, index: number, amount: number) {
  settle(p, index)
  const cash = Math.min(amount, p.cash)
  p.cash -= cash
  p.sol = Math.max(0, p.sol - (amount - cash))
}

const buy = (p: Player, limit: number) => { const a = Math.min(limit, p.cash); p.cash -= a; p.sol += a; return a }
const sell = (p: Player, limit: number) => { const a = Math.min(limit, p.sol); p.sol -= a; p.cash += a; return a }

/** What a card does to the money of whoever plays it. Returns how much it moved. */
function trade(m: Match, p: Player, card: Card): number {
  const { size, leverage } = m.rules
  switch (card) {
    case Card.Buy: return buy(p, size)
    case Card.AllIn: return buy(p, p.cash)
    case Card.Devil: {
      p.lev = leverage
      const amount = buy(p, p.cash)
      // Everything you hold now moves twice as far, so you borrowed as much again, and pay interest on it.
      p.owed += mulDiv(p.sol, m.rules.interest, 100) + (m.rules.devil === 'd3' ? m.rules.fee : 0)
      return amount
    }
    case Card.Sell: return sell(p, size)
    case Card.CashOut: return sell(p, p.sol)
    case Card.Shield: p.shield = true; return 0
    case Card.Short: {
      const amount = Math.min(size, p.cash)
      p.cash -= amount
      p.short = shortValue(p, m.index) + amount
      p.shortMark = m.index
      return amount
    }
    default: return 0
  }
}

// --- Time ------------------------------------------------------------------

function write(m: Match, kind: Ev, who = 0, card: Card = Card.None, amount = 0, taken: Card = Card.None) {
  m.seq++
  m.log.push({ kind, who, card, amount, taken, index: m.index })
  if (m.log.length > LOG_SIZE) m.log.shift()
}

/** Two bytes of the round's randomness: three for each player, then two for the offer. */
const roll = (m: Match, slot: number) => m.seed[slot * 2] | (m.seed[slot * 2 + 1] << 8)

/** Burns the card on the left. */
function burn(m: Match, who: number) {
  const p = m.players[who], card = p.hand.shift()!, fee = card === Card.Debt ? p.bill : 0
  if (card === Card.Debt) p.bill = 0
  if (fee) charge(p, m.index, fee)
  write(m, Ev.Burn, who, card, fee)
}

function finish(m: Match, end: End) {
  const gap = worth(m, 0) - worth(m, 1)
  m.phase = Phase.Over
  m.end = end
  m.winner = end === End.Void || !gap ? -1 : gap > 0 ? 0 : 1
  write(m, Ev.Over, Math.max(0, m.winner))
}

/** Ends the match at once if anyone has nothing left. */
function checkKnockout(m: Match) {
  const out = SEATS.find(who => worth(m, who) < CENT)
  if (m.phase !== Phase.Over && out !== undefined) { m.koLev = m.players[out].lev; finish(m, End.Knockout) }
}

function setPrice(m: Match, price: number) {
  m.price = price
  if (m.phase !== Phase.Turn) return
  m.index = indexAt(m, price)
  m.players.forEach((p, who) => {
    if (p.lev > 1 && p.sol > 0 && solValue(p, m.index) === 0) {
      write(m, Ev.BurnOut, who, Card.Devil, p.sol)
      p.sol = 0
    }
  })
  checkKnockout(m)
}

function startRound(m: Match, at: number) {
  Object.assign(m, { phase: Phase.Turn, turn: 0, anchor: m.price, base: m.index, bell: at + m.rules.turnSecs })
  write(m, Ev.Round)
}

/** The bell: both cards flip and take effect together. */
function flip(m: Match, at: number) {
  const lasting = m.rules.devil === 'd2' || m.rules.devil === 'd3'
  for (const p of m.players) {
    endTurn(p, m.index, lasting)
    // Cards leave the hands before anyone steals, so a card that is being played can't be taken.
    if (p.shown) p.hand.splice(p.hand.indexOf(p.shown), 1)
  }
  // Nothing shown costs the burning card, and a lock that was never shown costs one more.
  const burns = m.players.map(p => (p.shown ? 0 : p.locked ? 2 : 1))
  const slots = m.players.map((p, who) => (p.shown === Card.Steal ? m.players[1 - who].hand.indexOf(p.target) : -1))
  const taken = slots.map((slot, who) => {
    if (slot < 0) return Card.None
    if (slot < burns[1 - who]) burns[1 - who]--
    return m.players[1 - who].hand.splice(slot, 1)[0]
  })
  m.players.forEach((p, who) => {
    const debt = p.hand.at(-1) === Card.Debt
    if (taken[who]) p.hand.splice(p.hand.length - +debt, 0, taken[who])
    if (p.shown) write(m, Ev.Play, who, p.shown, trade(m, p, p.shown), taken[who])
  })
  m.players.forEach((p, who) => {
    for (let i = 0; i < burns[who] && p.hand.length; i++) burn(m, who)
    Object.assign(p, { locked: false, shown: Card.None, target: Card.None })
  })
  m.turn++
  if (m.turn === m.rules.turns) m.players.forEach((p, who) => (p.devilOk = m.rules.behind < 0 || worth(m, 1 - who) - worth(m, who) >= m.rules.behind * DOLLAR))
  m.bell = at + m.rules.turnSecs
  write(m, Ev.Bell)
  checkKnockout(m)
}

function endRound(m: Match, at: number) {
  m.players.forEach((p, who) => {
    endTurn(p, m.index)
    p.lev = 1
    while (p.hand.length) burn(m, who)
    p.cash += shortValue(p, m.index)
    p.short = 0
  })
  write(m, Ev.RoundEnd)
  if (m.round === m.rules.rounds - 1) {
    for (const p of m.players) { charge(p, m.index, p.owed); p.owed = 0 }
    return finish(m, End.Points)
  }
  m.phase = Phase.Draft
  m.bell = at + m.rules.seedSecs
  checkKnockout(m)
}

function dealHands(m: Match, at: number) {
  m.players.forEach((p, who) => {
    p.hand = [...first(m.rules)]
    if (m.offer.length) {
      const card = p.shown || m.offer[0], debt = p.basics[1] === Card.Debt
      if (card === Card.Devil && m.rules.devil === 'old') p.owed += m.rules.fee
      p.hand = [...p.basics]
      if (m.rules.hand === 'new') {
        p.hand.splice(roll(m, who * 3 + 2) % 3, 0, card)
        if (p.bill) p.hand.push(Card.Debt)
      } else p.hand.splice(roll(m, who * 3 + 2) % (debt ? 2 : 3), 0, card)
      write(m, Ev.Pick, who, card)
    }
    Object.assign(p, { basics: [], locked: false, shown: Card.None, target: Card.None })
  })
  Object.assign(m, { phase: Phase.Deal, round: m.round + 1, turn: 0, offer: [], bell: at + m.rules.dealSecs })
}

/**
 * Brings the match up to date. Anyone may call this at any time; it only does what is due.
 * `at` is when the price was published. Each price moves the match on by one step at most.
 */
export function advance(m: Match, now: number, price: number, at = now) {
  if (m.phase === Phase.Wait || m.phase === Phase.Over) return
  setPrice(m, price)
  if ((m.phase as Phase) === Phase.Over) return
  if (now < m.bell || at < m.bell) { if (now >= m.bell + m.rules.voidSecs) finish(m, End.Void) }
  else if (m.phase === Phase.Deal) startRound(m, at)
  else if (m.phase === Phase.Draft) dealHands(m, at)
  else if (m.turn < m.rules.turns) flip(m, at)
  else endRound(m, at)
}

// --- What players do -------------------------------------------------------

/** Whether this card in your hand could be played at the next bell. */
export function canPlay(m: Match, who: number, card: Card, target: Card = Card.None): boolean {
  const p = m.players[who]
  if (m.phase !== Phase.Turn || m.turn >= m.rules.turns || !p.hand.includes(card)) return false
  const sol = solValue(p, m.index)
  switch (card) {
    case Card.Buy: case Card.AllIn: case Card.Short: return p.cash >= CENT
    case Card.Sell: case Card.CashOut: return sol >= CENT
    case Card.Devil: return p.cash + sol >= CENT
    case Card.Steal: {
      const theirs = m.players[1 - who].hand
      const ok = (c: Card) => c !== Card.Debt && (m.rules.stealDevil || c !== Card.Devil)
      return target ? ok(target) && theirs.includes(target) : theirs.some(ok)
    }
    case Card.Hold: case Card.Shield: return true
    default: return false
  }
}

/** Numbers the bells at which cards are played or picked, in order. */
export const step = (m: Match) => m.round * 4 + (m.phase === Phase.Draft ? 3 : m.turn)

const lastMoment = (m: Match, now: number) => now >= m.bell - m.rules.showSecs

/** Whether this player can choose a card for the next bell right now. */
export function canLock(m: Match, who: number, now: number): boolean {
  const p = m.players[who]
  if (p.locked || lastMoment(m, now)) return false
  return m.phase === Phase.Draft ? m.offer.length > 0 : m.phase === Phase.Turn && m.turn < m.rules.turns && p.hand.some(c => c !== Card.Debt)
}

/** Writes down that this player has chosen. What they chose stays with them until they show it. */
export function lock(m: Match, who: number, now: number): boolean {
  if (!canLock(m, who, now)) return false
  m.players[who].locked = true
  // Nobody waits for nothing: these bells end no ride, so they ring soon after both have chosen.
  const early = m.phase === Phase.Draft || m.turn === 0
  if (early && m.players.every(p => p.locked)) m.bell = Math.min(m.bell, Math.floor(now) + m.rules.showSecs + 1)
  return true
}

/** Shows a locked card, once the rival can't choose any more. Returns false if it can't be played. */
export function show(m: Match, who: number, card: Card, target: Card, now: number): boolean {
  const p = m.players[who]
  if (!p.locked || p.shown || !(m.players[1 - who].locked || lastMoment(m, now))) return false
  if (m.phase === Phase.Draft ? !card || !m.offer.includes(card) || (card === Card.Devil && !p.devilOk) : !canPlay(m, who, card, target) || (card === Card.Steal && !target)) return false
  p.shown = card
  p.target = target
  return true
}

/** True while the draft is waiting for randomness. */
export const needsCards = (m: Match) => m.phase === Phase.Draft && !m.offer.length

/** Delivers the round's randomness: each player's next two cards, and the three both pick from. */
export function deal(m: Match, seed: Uint8Array, now: number): boolean {
  if (!needsCards(m)) return false
  m.seed = seed
  m.players.forEach((p, who) => {
    const bag = [...BASICS], draw = (slot: number) => bag.splice(roll(m, who * 3 + slot) % bag.length, 1)[0]
    if (m.rules.hand === 'new') p.basics = roll(m, who * 3) % 2 ? [Card.Buy, Card.Sell] : [Card.Sell, Card.Buy]
    else p.basics = [draw(0), p.owed ? Card.Debt : draw(1)]
    if (p.owed) { p.bill = p.owed; p.owed = 0 }
  })
  const pool = [...POOL], special = (slot: number) => pool.splice(roll(m, slot) % pool.length, 1)[0]
  m.offer = [special(6), special(7), Card.Devil]
  m.bell = now + m.rules.draftSecs
  write(m, Ev.Offer)
  return true
}
