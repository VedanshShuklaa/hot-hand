/**
 * Turns a match into what you see. The rules decide what happened; this decides how it looks.
 * It reads the match and its event log, so it works the same for practice and for matches on the rollup.
 *
 * The cards in each hand lie in the same order as in the match, so the one on the left is always the
 * one that burns. A locked card lies face down on the bell the line is running towards, and at the
 * bell both turn over together.
 */
import type { Sprite } from 'pixi.js'
import { C, clamp, lerp } from '../art/ink'
import { Cost } from '../match/cost'
import type { Table } from '../match/table'
import { Card, DOLLAR, End, Ev, Phase, RULES, burnOutPrice, canLock, canPlay, worth, type LogEntry, type Match } from '../rules'
import type { Sound } from '../sound'
import { Hit, type Hud } from '../ui/hud'
import { EFFECTS, NAMES, dollars, hint, split } from '../ui/words'
import { burnAway, clawDeals, holdOut, sign, snap, steal, strike, type Cast, type Side } from './acts'
import { CardView } from './card-view'
import { Chart, type Level } from './chart'
import type { Mouth } from '../art/devil'
import { DevilView } from './devil-view'
import { coins, matchbox, matchboxWidth, matchboxWords, popup, rain, shout, spark } from './fx'
import { HandView } from './hand-view'
import { waiting, type Box, type Spot } from './layout'
import { Spring } from './spring'
import { ease, type Stage } from './stage'
import { TitleScreen } from './title'
import { MatchTimer } from './timer'

const SIDES = [0, 1] as const

/** How a match ended, in a few words. */
export interface Result { big: string; small: string }

export class Director {
  private table: Table | null = null
  private seq = 0
  /** The round whose cards are on the table. */
  private dealt = -1
  /** True while cards are being dealt, which nothing else may touch. */
  private dealing = false
  /** The cards in each hand, in the order of the match. Side 0 is you. */
  private hands: [CardView[], CardView[]] = [[], []]
  /** The card each player has locked, face down. */
  private down: [CardView | null, CardView | null] = [null, null]
  /** Cards on their way into a hand, which shouldn't appear there before they land. */
  private flying: [Card[], Card[]] = [[], []]
  /** Until when cards stay where they were, so the burning one is gone before the next one takes its place. */
  private slideAt = [0, 0]
  /** Whose burning card the devil has lit this turn. */
  private lit = [false, false]
  /** Cards that belong to an animation. */
  private loose = new Set<CardView>()
  private offers: CardView[] = []
  private signing: CardView | null = null
  /** How far through the round the line is, 0 to 1. */
  private at = 0
  /** How much of the burning match is left, 0 to 1. */
  private fuse = 1
  private chart!: Chart
  private timer!: MatchTimer
  private devil!: DevilView
  private claw!: HandView
  private gloves!: [HandView, HandView]
  private icons!: [HandView, HandView]
  private iconPop = [new Spring(1, 300, 14), new Spring(1, 300, 14)]
  private money = [new Spring(0, 150, 24), new Spring(0, 150, 24)]
  private roundStart = [0, 0]
  /** How fast each purse is moving, in money per second, smoothed. */
  private trend = [0, 0]
  /** The face the devil keeps while the price runs, and for how long the money has called for a different one. */
  private glee: { mouth: Mouth; brow: number; wanted: Mouth; since: number } = { mouth: 'grin', brow: 0, wanted: 'grin', since: 0 }
  private cost = new Cost()
  /** How far through the round each player got into the coin. */
  private since = [0, 0]
  private guard: { index: number; from: number; to: number } | null = null
  private leader = -1
  /** Whose little hand is on fire: the player in the lead. */
  private burningIcon = -1
  private stealing = false
  private hover = -1
  private handHits: Hit[]
  private rivalHits: Hit[]
  private offerHits: Hit[]
  private extras: Sprite[] = []
  private title: TitleScreen | null = null
  private leaving: TitleScreen | null = null
  private place!: Sprite
  private ended = false
  /** True once `over` has been told the result. */
  private told = false
  private lastCount = 0

  /** `over` is told how a match ended, once the result has been shown. */
  constructor(private stage: Stage, private hud: Hud, private sound: Sound, private over: (result: Result) => void) {
    const hits = (press: (i: number) => void, views: () => (CardView | undefined)[]) => [0, 1, 2].map(i => new Hit(hud.root, () => press(i), (x, y) => this.point(views()[i], x, y, i), () => this.unpoint(views()[i])))
    this.rivalHits = hits(i => this.pressRival(i), () => this.hands[1])
    this.offerHits = hits(i => this.pressOffer(i), () => this.offers)
    this.handHits = hits(i => this.pressHand(i), () => this.hands[0])
    hud.stay.addEventListener('click', () => this.pressStay())
    addEventListener('keydown', e => {
      if ((e.key === '4' || e.key === 's') && !e.repeat && !this.offers.length) return this.pressStay()
      const i = ['1', '2', '3'].indexOf(e.key)
      if (i < 0 || e.repeat) return
      if (this.offers.length) this.pressOffer(i)
      else if (this.stealing) this.pressRival(i)
      else this.pressHand(i)
    })
  }

  private cast(): Cast { const { stage, sound, chart, devil, claw, gloves } = this; return { stage, sound, chart, devil, claw, gloves } }

  // --- Setting up ------------------------------------------------------------

  /** Sits down at a match. When it is already under way, the table is shown as it stands. */
  begin(table: Table) {
    const late = table.match.seq > 0
    Object.assign(this, { table, seq: 0, dealt: -1, cost: new Cost(), since: [0, 0], guard: null, leader: -1, burningIcon: -1, stealing: false, ended: false, told: false, at: 0 })
    const title = this.title
    this.title = null
    if (title && !late) {
      this.leaving = title
      void title.leave().then(() => { this.leaving = null })
      this.sitDown()
    } else this.build()
    this.hud.showSheet(null)
    this.hud.showPlaying(true)
    this.hud.ticker.reset(table.coin.symbol)
    SIDES.forEach(side => { const v = worth(table.match, this.who(side)); this.money[side].set(v); this.roundStart[side] = v })
    if (this.devil) this.calm()
  }

  /** Makes every actor for the current screen size, and puts them where the match says they are. */
  build() {
    const { stage } = this, { l, art, layer } = stage, m = this.table?.match
    stage.clear()
    art.forget()
    Object.assign(this, { hands: [[], []], down: [null, null], flying: [[], []], offers: [], extras: [], slideAt: [0, 0], dealing: false, signing: null, leaving: null })
    // A flame that was on its way to the new leader lands at once.
    this.burningIcon = this.leader
    this.loose.clear()
    this.devil = new DevilView(art, l.devil.scale)
    this.devil.view.position.set(l.devil.x, l.devil.y)
    layer.devil.addChild(this.devil.view)
    const before = this.chart as Chart | undefined
    this.chart = new Chart(art, l, stage.low, (m?.rules ?? RULES).turns)
    layer.chart.addChild(this.chart.view)
    const top = l.table - 4 * l.s
    const place = stage.sprite(art.table(l.w, l.h - top, l.hand.map(([x, y]) => ({ x, y: y - top, ...l.card })), l.wide ? '#1b0f1460' : '#1b0f1499'), 'table')
    place.anchor.set(0)
    place.position.set(0, top)
    this.timer = new MatchTimer(art, l, stage.high)
    layer.table.addChild(this.timer.view)
    this.claw = new HandView(art, 'devil', 0.78 * l.devil.scale, 'snap')
    this.gloves = [new HandView(art, 'you', 0.84 * l.s, 'open'), new HandView(art, 'rival', 0.84 * l.s, 'open')]
    this.icons = [new HandView(art, 'you', (l.wide ? 0.4 : 0.2) * l.s, 'open'), new HandView(art, 'rival', (l.wide ? 0.3 : 0.24) * l.s, 'open')]
    layer.hands.addChild(this.gloves[0].view, this.gloves[1].view)
    layer.table.addChild(this.icons[0].view, this.icons[1].view)
    this.hud.place(l)
    this.place = place
    place.visible = false
    this.title = null
    if (m) { this.sitDown(); this.restore(m); if (before && m.phase === Phase.Turn && m.seq > 0) this.chart.resume(before) }
    else this.title = new TitleScreen(stage, this.devil)
    stage.prepare(this.upcoming())
  }

  /** Every card face, small and large, plus the matchboxes. */
  private upcoming() {
    const { l, art } = this.stage, { boost } = this.table?.match.rules ?? RULES, coin = this.table?.coin.symbol ?? 'SOL'
    const faces = Object.values(Card).filter(c => c)
    const boxes = boost.map((times, i) => () => art.matchbox(...matchboxWords(i, times, coin), matchboxWidth(l)))
    return [boxes[0], () => art.back(l.card.w, l.card.h), () => art.back(l.mini.w, l.mini.h), ...faces.flatMap(c => [() => art.card(c, l.card.w, l.card.h, {}), () => art.card(c, l.mini.w, l.mini.h, { mini: true })]), ...boxes.slice(1),
      () => art.back(l.draft.w, l.draft.h), ...faces.map(c => () => art.card(c, l.draft.w, l.draft.h, {}))]
  }

  /** Makes room on the title screen for a betting slip. */
  tuck(on: boolean) { this.title?.tuck(on) }

  /** Shows the things that only belong on screen during a match. */
  private sitDown() {
    this.place.visible = true
    for (const icon of this.icons) icon.view.visible = true
  }

  /** Shows the match as it stands, with no animation. Used after a resize, and after a gap in the news. */
  private restore(m: Match) {
    const turn = m.phase === Phase.Turn
    this.seq = m.seq
    this.dealt = m.phase === Phase.Wait ? -1 : m.round
    this.dealing = false
    this.lit = [turn, turn]
    for (const view of [...this.down, ...this.offers]) if (view) this.drop(view)
    this.down = [null, null]
    this.offers = []
    for (const side of SIDES) this.arrange(m, side, false)
    this.chart.reset(m.base)
    this.chart.shown = turn
    this.at = turn ? (m.turn + clamp(1 - (m.bell - this.table!.now) / m.rules.turnSecs)) / (m.rules.turns + 1) : 0
    this.timer.on = turn
    if (m.phase === Phase.Draft && m.offer.length) this.showOffers(m)
    this.layDown(m, false)
    if (m.phase === Phase.Over) this.finish(m)
    this.devil.lightTarget = m.phase === Phase.Draft || m.phase === Phase.Over ? 1 : 0
  }

  private who(side: Side) { return side === 0 ? this.table!.me : 1 - this.table!.me }
  private players(m: Match) { return SIDES.map(side => m.players[this.who(side)]) }
  private sideOf(e: LogEntry): Side { return e.who === this.table!.me ? 0 : 1 }
  private home(side: Side, i: number): Spot { const { l } = this.stage; return side ? l.rival[i] : l.hand[i] }
  private fan(side: Side, i: number) { return side ? 0 : (i - 1) * 0.035 }
  /** Bells and rounds, so an animation can tell whether the moment it was made for is still on. */
  private moment() { const m = this.table?.match; return m ? `${m.round}.${m.turn}.${m.phase}` : '' }

  // --- Cards -----------------------------------------------------------------

  /** Makes a card for a place in someone's hand. It flies in from the devil unless told not to. */
  private make(side: Side, card: Card, spot: number, fly = true) {
    const { art, l, layer } = this.stage, size = side ? l.mini : l.card
    const view = new CardView(art, card, size.w, size.h, { mini: side === 1 }), [x, y] = this.home(side, spot)
    view.spot = spot
    layer.cards.addChild(view.view)
    if (!fly) return view.place(x, y, this.fan(side, spot))
    view.place(l.devil.x, l.table - 70 * l.s, 2.4, 0.3)
    view.flip.set(1)
    view.flip.target = 0
    view.turn.v = (Math.random() - 0.5) * 20
    view.lift.x = 1
    return view
  }
  /** A full-size card of any face, for a moment on its own. */
  private big(card: Card, x: number, y: number, size: number) {
    const { art, l, layer } = this.stage, view = new CardView(art, card, l.card.w, l.card.h).place(x, y, 0, size)
    layer.cards.addChild(view.view)
    this.loose.add(view)
    return view
  }
  private drop(view: CardView) { this.loose.delete(view); view.destroy() }
  /** Shrinks a card away. */
  private vanish(view: CardView) {
    this.loose.add(view)
    view.size.target = 0
    view.lift.target = 0
    void this.stage.wait(0.25).then(() => this.drop(view))
  }
  /** Takes a card out of a hand, for an animation: the leftmost one with that face, as the rules do. */
  private take(side: Side, card: Card): CardView | undefined {
    const i = this.hands[side].findIndex(v => v.card === card)
    if (i < 0) return undefined
    const [view] = this.hands[side].splice(i, 1)
    this.loose.add(view)
    return view
  }

  /** The cards that should lie in a hand: what the match says, without a locked card or one in the air. */
  private holding(m: Match, side: Side): Card[] {
    const p = this.players(m)[side], cards = [...(m.phase === Phase.Draft ? p.basics : p.hand)], mine = side ? null : this.table!.mine
    const out = (i: number) => { if (i >= 0) cards.splice(i, 1) }
    if (mine && m.phase === Phase.Turn) out(cards.indexOf(mine.card))
    for (const card of this.flying[side]) out(cards.lastIndexOf(card))
    return cards
  }

  /** Makes the cards on the table the ones in the hand, in the same order. Cards that are there already stay. */
  private arrange(m: Match, side: Side, fly = true) {
    const cards = this.holding(m, side), old = [...this.hands[side]], from = m.phase === Phase.Draft ? 1 : 0
    this.hands[side] = cards.map((card, i) => {
      const at = old.findIndex(v => v.card === card)
      return at >= 0 ? old.splice(at, 1)[0] : this.make(side, card, from + i, fly)
    })
    for (const view of old) this.vanish(view)
  }

  /** Whether a player is choosing a card for the next bell, as far as anyone can see. */
  private locked(m: Match, side: Side) { return this.players(m)[side].locked || (side === 0 && !!this.table!.mine) }
  /** Whether the card on the left of this hand burns at the next bell. */
  private burning(m: Match, side: Side) { return m.phase === Phase.Turn && m.turn < m.rules.turns && this.hands[side].length > 0 && (!this.locked(m, side) || (side === 0 && this.table!.mine?.card === Card.Stay)) }

  /** A locked card lies face down until the bell. One that was turned down goes back. */
  private layDown(m: Match, move = true) {
    const choosing = (m.phase === Phase.Turn && m.turn < m.rules.turns) || (m.phase === Phase.Draft && m.offer.length > 0)
    for (const side of SIDES) {
      const mine = side ? null : this.table!.mine, wanted = choosing && this.locked(m, side), view = this.down[side]
      if (wanted && !view) {
        const laid = (this.down[side] = this.lay(m, side, mine?.card ?? Card.None))
        if (!move) laid.place(...this.downSpot(m, side), 0, this.downSize(m, side))
      } else if (!wanted && view) this.pickUp(m, side, view)
    }
  }
  private lay(m: Match, side: Side, card: Card): CardView {
    const { l } = this.stage, draft = m.phase === Phase.Draft
    let view: CardView | undefined
    if (!side && draft) {
      view = this.offers.find(v => v.card === card)
      this.dismiss(view)
    } else if (!side) view = this.take(0, card)
    if (view) this.loose.delete(view)
    else {
      const [x, y] = side ? this.home(1, 1) : this.home(0, 1)
      view = this.big(card, x, y, (side ? l.mini.w : l.card.w) / l.card.w)
      this.loose.delete(view)
      view.flip.set(side ? 0.4 : 0)
    }
    if (!side && draft && card === Card.Devil) {
      const signing = (this.signing = view)
      void sign(this.cast(), view).then(() => { if (this.signing === signing) this.signing = null })
    }
    this.sound.flick()
    return view
  }
  private pickUp(m: Match, side: Side, view: CardView) {
    this.down[side] = null
    if (this.signing === view) this.signing = null
    if (side || !view.card) return this.vanish(view)
    this.sound.no()
    if (m.phase === Phase.Draft) {
      this.vanish(view)
      return this.showOffers(m)
    }
    view.flip.target = 0
    view.turn.v += 7
    this.hands[0].push(view)
  }
  private downSpot(m: Match, side: Side): Spot {
    return m.phase === Phase.Draft ? this.home(side, 0) : waiting(this.stage.l, Math.min(1, (m.turn + 1) / (m.rules.turns + 1)))[side]
  }
  private downSize(m: Match, side: Side) { const { l } = this.stage; return (m.phase === Phase.Draft ? (side ? l.mini.w : l.card.w) : l.down.w) / l.card.w }
  /** Puts the face of a card that was face down for everyone, ready to turn over. */
  private unmask(view: CardView | null, card: Card, at: Spot, size: number): CardView {
    if (view?.card === card) { this.loose.add(view); return view }
    const fresh = this.big(card, view?.x.x ?? at[0], view?.y.x ?? at[1], view?.size.x ?? size)
    fresh.turn.set(view?.turn.x ?? 0)
    fresh.flip.set(1)
    if (view) this.drop(view)
    return fresh
  }

  // --- Every frame -----------------------------------------------------------

  frame(real: number) {
    const { stage, table } = this, dt = stage.step(real)
    if (table) {
      table.tick(real)
      this.follow(table.match)
      this.show(table, dt)
    }
    this.title?.tick(dt)
    this.leaving?.tick(dt)
    this.devil.tick(dt)
    const [mx, my, lit] = this.devil.match()
    if (lit > 0.6 && this.devil.view.visible) stage.low.burn(mx, my, 34 * stage.l.devil.scale, dt)
    for (const hand of [this.claw, ...this.gloves, ...this.icons]) hand.tick(dt)
    for (const view of [...this.hands.flat(), ...this.down, ...this.offers, ...this.loose]) view?.tick(dt)
    stage.draw(dt)
  }

  private follow(m: Match) {
    const fresh = m.seq - this.seq, news = m.log.slice(m.log.length - fresh)
    // More than one bell at once means the page was away. There is no point in showing all of it.
    const rings = news.filter(e => e.kind === Ev.Bell || e.kind === Ev.RoundEnd || e.kind === Ev.Round).length
    if (fresh > m.log.length || rings > 1) this.restore(m)
    else if (fresh > 0) this.react(m, news)
    this.seq = m.seq
    if (m.phase === Phase.Deal && this.dealt !== m.round) void this.deal(m)
  }

  /** The break-even point of your coin, or of your bet on a fall. */
  private level(m: Match, side: Side): Level | null {
    const p = this.players(m)[side]
    if (p.sol > DOLLAR / 10) return { index: this.cost.breakEven(m, this.who(side)), label: p.lev > 1 ? 'You break even here' : 'You bought here', since: this.since[side], up: true }
    if (p.short) return { index: p.shortMark, label: 'You bet it falls', since: this.since[side], up: false }
    return null
  }

  private show(table: Table, dt: number) {
    const { stage, hud, sound } = this, { l } = stage, m = table.match, mine = this.players(m)[0], parts = m.rules.turns + 1
    const turn = m.phase === Phase.Turn, ride = turn && m.turn >= m.rules.turns, draft = m.phase === Phase.Draft && m.offer.length > 0, choosing = (turn && !ride) || draft
    const until = m.bell - table.now, left = ride ? until : until - m.rules.showSecs, total = ride ? m.rules.turnSecs : (turn ? m.rules.turnSecs : m.rules.draftSecs) - m.rules.showSecs
    if (!this.ended && !this.dealing && m.phase !== Phase.Wait && m.phase !== Phase.Over) {
      this.layDown(m)
      for (const side of SIDES) this.arrange(m, side)
    }

    // The line gets to the bell exactly when it rings, however early it is.
    if (turn) {
      const end = (m.turn + 1) / parts
      this.at = until <= 0 ? Math.max(this.at, end) : this.at + Math.max(0, end - this.at) * Math.min(1, dt / until)
    }
    const real = burnOutPrice(m, table.me), ruin = real ? m.base + (m.base * m.rules.boost[m.round] * (real - m.anchor)) / m.anchor : 0
    const open = turn && !ride ? ([!this.locked(m, 0) && !this.down[0], !this.locked(m, 1)] as const) : null
    this.chart.tick(dt, { at: this.at, index: m.index, base: m.base, turn: m.turn, open, level: this.level(m, 0), ruin, leveraged: mine.lev > 1, running: turn, guard: this.guard, hot: stage.heat > 0.5 })
    if (turn && dt) {
      const jump = this.chart.rush
      if (Math.abs(jump) > 0.9) { stage.kick(-jump * 0.5); this.devil.jolt(jump * 0.12) }
    }
    const [tx, ty] = this.chart.tip
    if (turn) this.devil.watch(tx, ty, l.w, l.h)
    else this.devil.watch(l.w / 2 + Math.sin(stage.time * 0.9) * l.w * 0.2, l.h * 0.75, l.w, l.h)

    // The burning match. When the bell comes early it burns down fast, but it doesn't jump.
    const fuse = choosing || ride ? clamp(left / total) : 1
    this.fuse = fuse > this.fuse + 0.3 ? fuse : this.fuse + clamp(fuse - this.fuse, -dt * 0.9, dt * 0.9)
    const hurry = choosing && left <= 3 && !this.locked(m, 0)
    this.timer.on = choosing || ride
    this.timer.tick(dt, this.fuse, hurry)
    const count = turn && left > 0 && left <= 3 ? Math.ceil(left) : 0
    if (count && count !== this.lastCount) sound.beat(count)
    this.lastCount = count
    this.chart.countdown(count)
    stage.heatTarget = m.phase !== Phase.Over && (mine.lev > 1 || table.mine?.card === Card.Devil || (m.phase !== Phase.Draft && mine.hand.includes(Card.Devil))) ? 1 : 0

    // Hands: the card on the left burns, unless its owner has locked one.
    const from = m.phase === Phase.Draft ? 1 : 0
    for (const side of SIDES) {
      const hot = this.lit[side] && this.burning(m, side) ? this.hands[side][0] : null
      this.hands[side].forEach((view, i) => {
        if (stage.time >= this.slideAt[side]) view.spot = from + i
        const target = view === hot ? lerp(0.06, 0.2, clamp(1 - left / total)) : 0
        view.burn += (target - view.burn) * Math.min(1, dt * 7)
        if (target === 0 && view.burn < 0.01) view.burn = 0
        if (view !== hot) return
        const [x, y] = view.corner(), flare = hurry ? 1.5 : 1
        stage.high.burn(x - 4 * l.s, y + 5 * l.s, (side ? 17 : 34) * flare * l.s, dt)
        if (hurry && !side && Math.random() < dt * 14) stage.sparks.throw(x, y, 1, 130 * l.s, { up: 140 * l.s, size: 4 * l.s })
      })
    }
    this.hands[0].forEach((view, i) => {
      const ok = turn && canPlay(m, table.me, view.card) && !table.mine, [x, y] = this.home(0, view.spot), up = this.hover === i && ok && !this.stealing
      view.dim = turn && !ride && !canPlay(m, table.me, view.card)
      view.moveTo(x, y + (up ? -20 * l.s : view.dim ? 10 * l.s : 0) + (this.stealing && view.card === Card.Steal ? -18 * l.s : 0), this.fan(0, view.spot) * (up ? 0.3 : 1), up ? 1.07 : 1)
      view.lift.target = up ? 1 : 0
    })
    this.hands[1].forEach((view, i) => {
      const [x, y] = this.home(1, view.spot), wanted = this.stealing && view.card !== Card.Debt
      view.moveTo(x, y + (wanted ? 8 * l.s : 0), wanted ? Math.sin(stage.time * 7 + i) * 0.06 : 0, wanted ? (this.hover === i + 10 ? 1.3 : 1.16) : 1)
      view.lift.target = wanted ? 1 : 0
    })
    for (const side of SIDES) {
      const view = this.down[side]
      if (!view || view === this.signing) continue
      view.moveTo(...this.downSpot(m, side), side ? 0.035 : -0.03, this.downSize(m, side))
      view.flip.target = 1
      view.lift.target = 0.4
    }
    if (this.stealing && (!turn || !!table.mine || !mine.hand.includes(Card.Steal))) this.stealing = false

    this.showMoney(m, dt)
    this.showHits(m, turn && !ride, draft)
    hud.showStay(turn && !ride && !this.ended && !table.mine && canLock(m, table.me, table.now))
    const text = table.stopped ? "The live price stopped coming in. The match goes on when it's back." : this.stealing ? 'Point at the card you want. If they play it this turn, you get nothing.' : hint(m, table.me, left, table.coin, table.mine?.card)
    hud.setHint(text, this.stealing || (hurry && this.burning(m, 0)))
    hud.ticker.push(table.now, table.price, table.stopped ? 'stopped' : table.live ? 'live' : 'recorded')
    hud.ticker.draw(dt)
    hud.setRound(`Round ${m.round + 1} of ${m.rules.rounds}. ${table.coin.symbol} at ${m.rules.boost[m.round]}x.${table.lag ? ` Your last card took ${table.lag} ms to lock.` : ''}`)
  }

  /** Back to his plain grin, for a new round or a new match. */
  private calm() {
    this.glee = { mouth: 'grin', brow: 0, wanted: 'grin', since: 0 }
    this.devil.settle('grin')
  }
  /** The devil roots against you: he grins wider as your money sinks this round, and grits his teeth as it grows. */
  private gloat(swing: number, dt: number) {
    const k = swing / (100 * DOLLAR), g = this.glee
    const wanted: Mouth = k <= -0.06 ? 'laugh' : k <= -0.02 ? 'smirk' : k >= 0.04 ? 'grit' : 'grin'
    if (wanted !== g.wanted) { g.wanted = wanted; g.since = 0 }
    // A face has to be called for a moment before he pulls it, so a wobbling price does not make him twitch.
    if (wanted === g.mouth || (g.since += dt) < 0.35) return
    g.mouth = wanted
    g.brow = { laugh: 0.7, smirk: 0.3, grit: -0.6, grin: 0 }[wanted]
    this.devil.settle(g.mouth, g.brow)
    // The worse it goes for you, the more he comes out of the dark to enjoy it.
    this.devil.lightTarget = { laugh: 0.45, smirk: 0.2, grit: 0, grin: 0 }[wanted]
    this.devil.leanIn(wanted === 'laugh')
    if (wanted === 'laugh') this.devil.jolt(0.25)
  }
  private showMoney(m: Match, dt: number) {
    const { l } = this.stage, now = SIDES.map(side => worth(m, this.who(side))), choosing = m.phase === Phase.Turn || m.phase === Phase.Draft
    for (const side of SIDES) {
      this.money[side].target = now[side]
      this.money[side].step(dt)
      this.hud.setPurse(side, dollars(Math.max(0, this.money[side].x)), split(m, this.who(side), this.table!.coin))
      // Green while the money climbs, red while it falls, smoothed so a flat line goes back to white.
      this.trend[side] += (this.money[side].v - this.trend[side]) * Math.min(1, dt * 4)
      this.hud.setTrend(side, this.trend[side] > 0.8 * DOLLAR ? 1 : this.trend[side] < -0.8 * DOLLAR ? -1 : 0)
      const [x, y] = this.iconSpot(side), icon = this.icons[side]
      icon.pose(choosing && this.locked(m, side) ? 'fist' : 'open', 0.12)
      icon.view.position.set(x, y)
      icon.view.scale.set(this.iconPop[side].step(dt))
      icon.view.rotation = Math.sin(this.stage.time * 2.2 + side * 2) * 0.05
    }
    if (m.phase === Phase.Turn) this.gloat(now[0] - this.roundStart[0], dt)
    const gap = now[0] - now[1], ahead = gap > DOLLAR ? 0 : gap < -DOLLAR ? 1 : this.leader
    if (ahead !== this.leader && m.phase !== Phase.Deal) void this.takeLead(ahead as Side)
    if (this.burningIcon >= 0) {
      const [x, y] = this.flameSpot(this.burningIcon as Side)
      this.stage.high.burn(x, y, (this.burningIcon ? 30 : l.wide ? 40 : 24) * l.s, dt)
    }
  }

  private iconSpot(side: Side): Spot {
    const { l } = this.stage, b = side ? l.rivalMoney : l.myMoney
    return side ? [b.x + (l.wide ? 28 : 22) * l.s, b.y + b.h * (l.wide ? 0.82 : 0.84)] : [b.x + (l.wide ? 36 : 16) * l.s, b.y + b.h * (l.wide ? 0.84 : 0.94)]
  }
  private flameSpot(side: Side): Spot {
    const [x, y] = this.iconSpot(side), m = this.table!.match, fist = (m.phase === Phase.Turn || m.phase === Phase.Draft) && this.locked(m, side)
    return [x, y - this.icons[side].size * (fist ? 104 : 178)]
  }
  private purse(side: Side): Spot {
    const { l } = this.stage, b = side ? l.rivalMoney : l.myMoney
    return side ? [b.x + 92 * l.s, b.y + b.h * 0.5] : [b.x + (l.wide ? 140 : 92) * l.s, b.y + b.h * 0.5]
  }
  /** Where a "+$8" floats up, clear of the number it belongs to. */
  private besidePurse(side: Side): Spot {
    const { l } = this.stage, b = side ? l.rivalMoney : l.myMoney
    return side ? [b.x + (l.wide ? 196 : 160) * l.s, b.y + b.h * 0.36] : l.wide ? [b.x + 262 * l.s, b.y + b.h * 0.36] : [b.x + 118 * l.s, b.y - 10 * l.s]
  }

  /** The flame jumps from one player's hand to the other's. */
  private async takeLead(side: Side) {
    const from = this.leader
    this.leader = side
    if (from >= 0 && this.burningIcon >= 0) {
      this.burningIcon = -1
      this.sound.whoosh()
      await spark(this.stage, this.flameSpot(from as Side), this.flameSpot(side), this.stage.calm ? 0.01 : 0.5, 34, side ? 30 : -20)
      if (this.leader !== side) return
    }
    this.burningIcon = side
    this.iconPop[side].v += 9
  }

  // --- What happened ---------------------------------------------------------

  private react(m: Match, news: LogEntry[]) {
    for (const e of news) this.cost.read(m, e)
    const plays = news.filter(e => e.kind === Ev.Play), out: Side[] = []
    if (news.some(e => e.kind === Ev.Bell || e.kind === Ev.RoundEnd)) this.rang(m, plays)
    for (const e of news) {
      const side = this.sideOf(e)
      switch (e.kind) {
        case Ev.Round: this.chart.reset(m.base); this.chart.shown = true; this.at = 0; this.since = [0, 0]; void this.light(0.3); break
        case Ev.Burn: void this.burned(e, side); break
        case Ev.BurnOut: out.push(side); break
        case Ev.RoundEnd: this.roundEnded(m); break
        case Ev.Offer: this.showOffers(m); break
        case Ev.Pick: this.picked(e, side); break
        case Ev.Over: this.finish(m); break
      }
    }
    if (out.length) this.burnedOut(out)
    if (news.some(e => e.kind === Ev.Bell) && m.phase === Phase.Turn && m.turn < m.rules.turns) void this.light(plays.length ? 1.15 : 0.35)
    if (m.phase !== Phase.Over) for (const side of SIDES) this.arrange(m, side)
  }

  /** The bell: locked cards turn over together, and hit the line at the same price. */
  private rang(m: Match, plays: LogEntry[]) {
    const { stage, sound } = this, { l } = stage, parts = m.rules.turns + 1, at = (this.at = m.phase === Phase.Turn ? m.turn / parts : 1)
    this.guard = null
    this.lit = [false, false]
    sound.bell()
    const shown = plays.map(e => {
      const side = this.sideOf(e), view = this.unmask(this.down[side], e.card, waiting(l, at)[side], l.down.w / l.card.w)
      this.down[side] = null
      const p = this.players(m)[side], opened = e.card === Card.Short ? p.sol < DOLLAR / 10 : (e.card === Card.Buy || e.card === Card.AllIn || e.card === Card.Devil) && p.sol - e.amount < DOLLAR / 10
      if (opened) this.since[side] = at
      if (e.card === Card.Shield && side === 0) this.guard = { index: m.index, from: at, to: Math.min(1, (m.turn + 1) / parts) }
      // The other hand lets go of a stolen card at once, while the thief's card is still turning over.
      const prize = e.taken ? this.take(side ? 0 : 1, e.taken) : undefined
      if (prize) this.flying[side].push(e.taken)
      return { e, side, view, prize }
    })
    if (!shown.length) return
    sound.flick()
    for (const { view } of shown) {
      view.flip.target = 0
      view.lift.target = 1
      view.size.target = view.size.x * 1.3
    }
    const pair = shown.length > 1 && shown.every(s => !s.prize)
    void stage.wait(0.3).then(() => shown.forEach(({ e, side, view, prize }, i) => void stage.wait(i * 0.12).then(async () => {
      if (prize) await this.stealHome(m, side, view, prize, e.taken)
      else await strike(this.cast(), { side, view, e, at, pair, leverage: m.rules.leverage, purse: () => this.purse(side), paid: () => { this.iconPop[side].v += 1.6 } })
      this.drop(view)
    })))
  }

  /** The thief's card flies at the prize, and the prize lands in the thief's hand. */
  private async stealHome(m: Match, side: Side, view: CardView, prize: CardView, card: Card) {
    const { l } = this.stage, spot = Math.max(0, this.players(m)[side].hand.lastIndexOf(card))
    await steal(this.cast(), side, view, prize, this.home(side, spot), side ? l.mini.w / prize.w : l.card.w / prize.w, () => view.view.visible = false)
    const i = this.flying[side].indexOf(card)
    if (i >= 0) this.flying[side].splice(i, 1)
    const now = this.table?.match
    if (now && now.phase !== Phase.Over && this.players(now)[side].hand.includes(card)) {
      const landed = this.make(side, card, spot, false)
      landed.place(prize.x.x, prize.y.x, prize.turn.x, prize.size.x * prize.w / landed.w)
      this.hands[side].push(landed)
    }
    this.drop(prize)
  }

  /** The devil snaps his claws and the card on the left of each hand catches fire. */
  private async light(delay: number) {
    const { stage } = this, about = this.moment()
    await stage.wait(delay)
    const m = this.table?.match
    if (!m || this.moment() !== about) return
    this.timer.light()
    await snap(this.cast(), () => SIDES.map(side => (this.burning(m, side) ? this.hands[side][0] : undefined)), side => {
      if (this.moment() !== about) return
      this.lit[side] = true
      const view = this.hands[side][0]
      if (view) view.size.v += 1.6
      if (!side) this.sound.ignite()
    })
  }

  /** The matchbox slides over, then the devil deals. */
  private async deal(m: Match) {
    const { stage, sound } = this, round = m.round
    this.dealt = round
    this.dealing = true
    this.devil.leanIn(false)
    this.devil.lightTarget = 0
    this.chart.reset(m.index)
    // After the draft, both picks are on show for a moment first.
    if (round) await stage.wait(0.75)
    sound.slide()
    void matchbox(stage, ...matchboxWords(round, m.rules.boost[round], this.table!.coin.symbol), () => sound.strike())
    await stage.wait(stage.calm ? 0.3 : 0.62)
    this.chart.shown = true
    if (!round) {
      void clawDeals(this.cast())
      for (const i of [0, 1, 2]) for (const side of SIDES) {
        const card = this.holding(this.table!.match, side)[i]
        if (card === undefined || this.hands[side][i]) continue
        this.hands[side].push(this.make(side, card, i))
        sound.flick()
        await stage.wait(0.065)
      }
    }
    this.dealing = false
    this.devil.watch(stage.l.w / 2, stage.l.h, stage.l.w, stage.l.h)
  }

  /** A card nobody played burns up and leaves ash. */
  private async burned(e: LogEntry, side: Side) {
    const { stage, sound } = this, { l } = stage
    let view = this.take(side, e.card)
    if (!view && this.down[side]?.card === e.card) { view = this.down[side]!; this.down[side] = null; this.loose.add(view) }
    if (!side) sound.burn()
    if (e.card === Card.Debt) {
      void popup(stage, `−${dollars(e.amount)}`, C.redLight, ...this.besidePurse(side), side ? 26 : 34)
      coins(stage, () => this.purse(side), () => [l.devil.x, l.devil.y + 60 * l.devil.scale], 3, () => sound.coin())
    }
    if (!view) return
    this.slideAt[side] = stage.time + 0.5
    const ash = await burnAway(this.cast(), side, view)
    this.drop(view)
    if (!ash) return
    const sprite = stage.sprite(stage.art.ash(Math.floor(Math.random() * 6), 26 * l.s), 'table', ...ash)
    sprite.alpha = 0.85
    this.extras.push(sprite)
    if (this.extras.length > 14) this.extras.shift()!.destroy()
  }

  private roundEnded(m: Match) {
    const { stage } = this
    this.stealing = false
    this.chart.shown = false
    this.calm()
    if (m.phase === Phase.Over) return
    for (const side of SIDES) {
      const now = worth(m, this.who(side)), change = Math.round((now - this.roundStart[side]) / DOLLAR), [x, y] = this.besidePurse(side)
      this.roundStart[side] = now
      if (change) void popup(stage, `${change > 0 ? '+' : '−'}$${Math.abs(change)}`, change > 0 ? '#9dffbe' : '#ffb3a6', x, y, side ? 30 : 42)
    }
    // The round lands with a thump and the score so far.
    const { l } = stage, gap = Math.round((worth(m, this.who(0)) - worth(m, this.who(1))) / DOLLAR)
    stage.freeze(0.07)
    stage.punch(0, 7)
    void shout(stage, gap > 0 ? `You lead by $${gap}` : gap < 0 ? `Rival leads by $${-gap}` : 'Dead even', gap > 0 ? C.mustard : C.creamLight, l.w / 2, l.h * (l.wide ? 0.2 : 0.17), l.wide ? 46 : 32, 1)
    this.devil.lightTarget = 1
    this.devil.leanIn(true)
    this.devil.feel('smirk', 1.1, -0.4)
  }

  /** Three choices fan out in front of the devil. Both players pick from the same three. */
  private showOffers(m: Match) {
    const { stage, sound } = this, { l, layer } = stage
    this.devil.lightTarget = 1
    this.devil.leanIn(true)
    this.timer.light()
    for (const view of this.offers) this.drop(view)
    this.offers = []
    if (this.locked(m, 0)) return
    const offers = (this.offers = m.offer.map((card, i) => {
      const view = this.big(card, l.devil.x, l.devil.y + 40 * l.s, 0.1), [x, y] = l.draft.at[i]
      this.loose.delete(view)
      layer[l.wide && i === 2 ? 'arm' : 'cards'].addChild(view.view)
      view.flip.set(1)
      void stage.wait(i * 0.09).then(() => { view.moveTo(x, y, (i - 1) * 0.06, (l.draft.w / l.card.w) * (i === 2 ? 1.05 : 1)); view.flip.target = 0; view.lift.set(1); sound.flick() })
      return view
    }))
    if (l.wide) void holdOut(this.cast(), () => (this.offers === offers ? offers[2] : undefined))
  }
  /** The choices nobody took go back to the devil. */
  private dismiss(keep?: CardView) {
    const { l } = this.stage
    for (const view of this.offers) {
      if (view === keep) continue
      this.loose.add(view)
      view.flip.target = 1
      view.moveTo(l.devil.x, l.devil.y + 60 * l.s, 0, 0.1)
      void this.stage.wait(0.3).then(() => this.drop(view))
    }
    this.offers = []
  }

  /** The draft's bell: both picks turn over, and then join the hands they belong to. */
  private picked(e: LogEntry, side: Side) {
    const { stage, sound } = this, { l } = stage, [x, y] = this.home(side, 0)
    // Whoever didn't pick gets the first card on offer, straight from the devil.
    const offered = side ? undefined : this.offers.find(v => v.card === e.card)
    if (offered) this.dismiss(offered)
    const view = this.unmask(this.down[side] ?? offered ?? null, e.card, [l.devil.x, l.devil.y], 0.2)
    this.down[side] = null
    this.flying[side].push(e.card)
    view.flip.target = 0
    if (side) {
      view.moveTo(x, y + l.mini.h * 0.9, 0, (l.mini.w / l.card.w) * 2)
      if (e.card === Card.Devil) { void shout(stage, 'Rival signed!', C.creamLight, this.home(1, 1)[0], l.rival[0][1] + 110 * l.s, 26, 0.8); this.devil.feel('laugh', 1.2, 0.6); sound.laugh() }
    } else {
      view.moveTo(x, y, this.fan(0, 0), 1)
      view.size.v += 4
    }
    sound.flick()
    void stage.wait(0.65).then(() => {
      const i = this.flying[side].indexOf(e.card)
      if (i >= 0) this.flying[side].splice(i, 1)
      if (side) {
        this.drop(view)
        this.hands[1].unshift(this.make(1, e.card, 0, false))
      } else {
        this.loose.delete(view)
        this.hands[0].unshift(view)
      }
    })
  }

  private burnedOut(sides: Side[]) {
    const { stage, sound } = this, { l } = stage, [x, y] = this.chart.tip
    stage.impact(0.22)
    stage.punch(0, 10)
    sound.slap(true)
    sound.burn()
    this.devil.feel('laugh', 2, 1)
    for (let i = 0; i < 90; i++) { const a = Math.random() * Math.PI * 2, r = Math.random(); stage.high.puff(x + Math.cos(a) * r * 130 * l.s, y + Math.sin(a) * r * 70 * l.s, (100 - r * 50) * l.s) }
    void shout(stage, sides.length > 1 ? 'Both burned out!' : sides[0] ? 'Rival burned out!' : 'Burned out!', C.mustard, l.w * (l.wide ? 0.77 : 0.5), l.chart.y + l.chart.h * (l.wide ? 0.36 : 0.2), l.wide ? 52 : 36, 1.1)
  }

  /** Shows how it ended. If the screen changes size after the end, it comes back at once, without the party. */
  private finish(m: Match) {
    const { stage, hud, sound } = this, { l } = stage, s = l.s, again = this.ended, off = m.end === End.Void
    const won = m.winner === this.table!.me, draw = m.winner < 0, [mine, theirs] = SIDES.map(side => worth(m, this.who(side)))
    this.ended = true
    this.devil.lightTarget = 1
    this.devil.leanIn(true)
    this.chart.shown = false
    // Cards nobody got to play go up in smoke.
    for (const side of SIDES) {
      for (const view of this.hands[side]) { this.loose.add(view); void burnAway(this.cast(), side, view).then(() => this.drop(view)) }
      this.hands[side] = []
      const down = this.down[side]
      if (down) this.vanish(down)
    }
    this.down = [null, null]
    this.dismiss()
    const text = off ? 'Called off' : draw ? (m.end === End.Knockout ? 'The devil wins' : 'A draw') : won ? 'You win!' : 'You lose'
    const words = (from: number) => {
      const size = (l.wide ? 120 : 70) * s * (text.length > 9 ? 0.66 : 1), title = stage.sprite(stage.art.title(text, size, won ? C.mustard : C.creamLight), 'shouts', l.w / 2, l.h * (l.wide ? 0.16 : 0.21)), pop = new Spring(from, 260, 13)
      pop.target = 1
      let last = 0
      void stage.run(1.4, k => { pop.step((k - last) * 1.4); last = k; title.scale.set(stage.calm ? 1 : pop.x); title.rotation = -0.04 * pop.x })
      if (won) void this.raise()
    }
    const tell = () => {
      if (this.told) return
      this.told = true
      if (off) return this.over({ big: 'Called off', small: m.price ? 'The price stopped coming in, so nobody wins.' : 'Your rival never sat down.' })
      this.over({ big: `${dollars(mine)} to ${dollars(theirs)}`, small: m.end !== End.Knockout ? '' : draw ? 'You both ran out of money.' : won ? 'Your rival ran out of money.' : 'You ran out of money.' })
    }
    if (again) { words(1); return tell() }
    void (async () => {
      await stage.wait(m.end === End.Knockout ? 1.1 : 0.7)
      words(0.1)
      stage.punch(0, 9)
      stage.kick(1.5)
      if (won) { sound.win(); rain(stage, 2.6); this.devil.feel('grit', 4, -0.6); this.devil.settle('grit', -0.4) }
      else { sound.lose(); this.devil.feel('laugh', 2.6, 0.7); this.devil.settle('smirk', 0.3) }
      hud.say(off ? text : `${text} ${dollars(mine)} to ${dollars(theirs)}.`)
      await stage.wait(0.9)
      tell()
    })()
  }

  /** Once Solana has paid out, the pot flies from the table to whoever won it, with the amount. */
  paid(to: 'you' | 'rival' | 'both', words: string) {
    const { stage, sound } = this, { l } = stage, from = () => [l.w / 2, l.h * (l.wide ? 0.6 : 0.5)] as const
    for (const side of SIDES) if (to === 'both' || (to === 'you') === (side === 0)) coins(stage, from, () => this.purse(side), 14, () => sound.coin())
    void shout(stage, words, to === 'rival' ? C.creamLight : C.mustard, l.w / 2, l.h * (l.wide ? 0.44 : 0.4), l.wide ? 56 : 36, 1.8)
    stage.freeze(0.06)
    stage.punch(0, 8)
    if (to === 'you') rain(stage, 2)
  }

  /** The winner's glove comes up in flames. */
  private async raise() {
    const { stage } = this, { l, art, layer } = stage, size = (l.wide ? 1.15 : 0.85) * l.s, glove = new HandView(art, 'you', size, 'fist'), x = l.w * (l.wide ? 0.82 : 0.5), y = l.h - (l.wide ? 120 : 230) * l.s
    glove.view.visible = true
    layer.table.addChild(glove.view)
    await stage.run(0.4, k => glove.view.position.set(x, lerp(l.h + 300 * size, y, k)), ease.back)
    const table = this.table
    while (this.table === table && this.ended && !glove.view.destroyed) {
      await stage.run(0.05, () => {})
      for (const i of [-1, 0, 1]) stage.high.burn(x + i * 34 * size, y - 112 * size, 62 * size, 0.05)
    }
  }

  // --- Pressing things -------------------------------------------------------

  private point(view: CardView | undefined, x: number, y: number, i: number) {
    if (!view) return
    this.hover = this.hands[1].includes(view) ? i + 10 : i
    if (this.stage.calm) return
    view.tiltY.target = x * 0.34
    view.tiltX.target = -y * 0.26
    if (this.offers.includes(view)) { view.size.target = this.offerSize(view) * 1.1; view.lift.target = 1.5 }
  }
  private unpoint(view: CardView | undefined) {
    this.hover = -1
    if (!view) return
    view.tiltX.target = view.tiltY.target = 0
    if (this.offers.includes(view)) { view.size.target = this.offerSize(view); view.lift.target = 1 }
  }
  /** A draft card's resting size; hover multiplies this, never the current target, since pointermove fires many times. */
  private offerSize(view: CardView) { const { l } = this.stage; return (l.draft.w / l.card.w) * (this.offers[2] === view ? 1.05 : 1) }
  private no(view: CardView) { view.turn.v += 7; this.sound.no() }

  private pressHand(i: number) {
    const view = this.hands[0][i], t = this.table
    if (!view || !t) return
    const m = t.match
    if (t.mine || !canPlay(m, t.me, view.card) || !canLock(m, t.me, t.now)) return this.no(view)
    if (view.card !== Card.Steal) return void (t.lock(view.card) || this.no(view))
    const targets = [...new Set(this.players(m)[1].hand.filter(c => c !== Card.Debt))]
    if (targets.length === 1) return void (t.lock(Card.Steal, targets[0]) || this.no(view))
    this.stealing = !this.stealing
    this.sound.flick()
  }
  private pressStay() {
    const t = this.table
    if (!t || t.mine || !canLock(t.match, t.me, t.now) || t.match.phase !== Phase.Turn) return
    this.stealing = false
    if (!t.lock(Card.Stay)) this.sound.no()
  }
  private pressRival(i: number) {
    const view = this.hands[1][i]
    if (!this.stealing || !view || view.card === Card.Debt || !this.table?.lock(Card.Steal, view.card)) return
    this.stealing = false
  }
  private pressOffer(i: number) { const view = this.offers[i]; if (view && !this.table?.lock(view.card)) this.no(view) }

  private showHits(m: Match, turn: boolean, draft: boolean) {
    const { l } = this.stage, t = this.table!, box = ([x, y]: Spot, w: number, h: number): Box => ({ x: x - w / 2, y: y - h / 2, w, h })
    const hot = this.lit[0] && this.burning(m, 0) ? this.hands[0][0] : undefined
    this.handHits.forEach((hit, i) => {
      const v = this.hands[0][i]
      hit.set({ box: box(v ? this.home(0, v.spot) : l.hand[i], l.card.w, l.card.h), label: v ? `${NAMES[v.card]}. ${EFFECTS[v.card]}.${hot === v ? ' On fire.' : ''}` : '', on: !!v && turn && !t.mine && canPlay(m, t.me, v.card), seen: !!v && !this.ended })
    })
    this.rivalHits.forEach((hit, i) => {
      const v = this.hands[1][i]
      hit.set({ box: box(l.rival[v?.spot ?? i], l.mini.w, l.mini.h), label: v ? `Take your rival's ${NAMES[v.card]}` : '', on: this.stealing, seen: this.stealing && !!v && v.card !== Card.Debt })
    })
    this.offerHits.forEach((hit, i) => {
      const v = this.offers[i]
      hit.set({ box: box(l.draft.at[i], l.draft.w, l.draft.h), label: v ? `Pick ${NAMES[v.card]}. ${EFFECTS[v.card]}.` : '', on: draft, seen: draft && !!v })
    })
  }
}
