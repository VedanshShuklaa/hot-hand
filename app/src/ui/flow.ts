/**
 * Everything between matches: the title, the wallet, the betting slip, a friend's link, waiting for
 * a rival, and the payout. It shows things only through `Page`, so it can be tested without a browser.
 */
import { PublicKey } from '@solana/web3.js'
import { Short } from '../chain/bank'
import { inviteLink, readInvite, type Invite } from '../chain/invite'
import type { LiveTable } from '../chain/live'
import type { Lobby, Offer, Unfinished } from '../chain/lobby'
import { Stage, type Duel } from '../chain/program'
import { Refused } from '../chain/rpc'
import type { Installed, Wallet } from '../chain/wallet'
import { COINS, RANDOM_COIN } from '../match/coins'
import { End } from '../rules'
import type { Table } from '../match/table'
import type { Result } from '../stage/director'
import type { Button, List, Sheet } from './hud'
import { aboutDuel, ago, payout, shortAddress, sol } from './words'

/** The parts of a browser tab the flow uses. */
export interface Page {
  /** Words and buttons over the table, or nothing. */
  show(sheet: Sheet | null): void
  /** Starts a match on screen. */
  play(table: Table): void
  /** Makes room on the title screen for a betting slip, or gives it back. */
  tuck(on: boolean): void
  /** Shows the pot going to whoever won it, once Solana has paid it out: you, your rival, or back to both. */
  paid(to: 'you' | 'rival' | 'both', words: string): void
  /** Opens the pages that explain the game, over whatever is on screen. */
  rules(): void
  /** Puts text on the clipboard. False when the browser would not. */
  copy(text: string): Promise<boolean>
  /** The address of the page, which can carry a bet. */
  readonly address: string
  /** Changes the address without loading the page again. */
  goTo(address: string): void
}

/** Solana, the rollup and the wallets in this browser. */
export interface Net {
  lobby: Lobby
  wallets(): Installed[]
  /** A page where anyone can look at an account and every payment it made. */
  explorer(address: PublicKey): string
}

/** Words that replace the usual ones at the top of a screen, to say what just happened. */
interface Note { big: string; small?: string; link?: Sheet['link'] }

/** A match that was played for a bet, and the wallet of whoever played it here. */
interface Live { net: Net; table: LiveTable; duel: Duel; mine: string }

/** What the screen after a match for a bet says. */
interface Ending { big: string; line: string; live: Live }

/** The bets on the slip, in lamports. */
const STAKES = [10_000_000, 50_000_000, 100_000_000]
const COIN_NAMES = [...COINS.map(c => c.symbol), 'Random']
const FAUCET = { label: 'Get devnet SOL', href: 'https://faucet.solana.com' }
/** Wallets announce themselves when they are ready, which can be after the page is, in milliseconds. */
const WALLETS_LATE = 600
/** Lists of bets are looked at again this often while they are on screen, in milliseconds. */
const LOOK_AGAIN = 5000
/** A payout that takes longer than this gets a word of explanation, in milliseconds. */
const SLOW_PAYOUT = 30_000

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))
const coinName = (coin: number) => COINS[coin]?.symbol ?? 'a random coin'
const taken = (e: unknown) => e instanceof Refused && e.code === Refused.Taken

export class Flow {
  /** What the slip shows, kept from one bet to the next. */
  private choice = { coin: 0, stake: STAKES[1], friend: true }
  private wallet: Wallet | null = null
  private net?: Promise<Net | null>
  private live: Live | null = null
  /** The match on screen, to be stopped when the next one starts. */
  private running: (Table & { close?(): void }) | null = null
  /** What Play again plays. */
  private last: 'practice' | 'bet' = 'practice'
  /** Until the first match the words stand beside the devil, as part of the title screen. */
  private front = true
  private turns = 0

  /**
   * `reach` connects to Solana and the rollup, or gives null when it can't. Without it there is only
   * practice, as in the single-file build. `practiceTable` makes a practice match on a coin.
   */
  constructor(private page: Page, private reach: (() => Promise<Net | null>) | null, private practiceTable: (coin: number) => Promise<Table>) {}

  /** The first screen. A link to a bet opens that bet, and a match this tab was playing goes on. */
  async start() {
    const invite = readInvite(this.page.address)
    if (invite && this.reach) this.friend(invite)
    else this.title(true)
  }

  /** Called when a match has ended on screen. */
  over(result: Result) {
    const live = this.live
    this.live = null
    if (live) return this.payout({ big: result.big, line: [result.small, payout(live.table.match, live.table.me, live.duel.stake)].filter(Boolean).join(' '), live })
    this.turn()
    this.show({ ...result, buttons: [this.again, ...(this.reach ? [this.betButton] : [])] })
  }

  // --- Screens -----------------------------------------------------------------

  private title(resume = false, note?: Note) {
    const current = this.turn()
    let mine: Unfinished[] = [], net: Net | null = null
    const render = () => current() && this.show({
      big: note?.big ?? 'Buy, sell or stay. One card every 10 seconds.',
      small: note?.small ?? (this.reach ? 'Bet SOL against a friend on a coin you both know. Most money after four rounds takes both bets.' : 'Most money after four rounds wins. Never trust the devil.'),
      link: note?.link,
      lists: net ? this.yours(net, mine) : [],
      buttons: [...(this.reach ? [this.betButton, this.practiceButton] : [{ label: 'Play', press: () => this.practice() }]), this.rulesButton],
    })
    render()
    if (!this.reach) return
    void (async () => {
      net = await this.connect()
      if (!net || !current()) return
      mine = await net.lobby.unfinished(this.wallet?.address).catch(() => [])
      if (!current()) return
      // Only a reload goes back into a match by itself. Right after a match, that match is still listed as being played.
      const back = resume && mine.find(u => u.now === 'playing' && u.seat?.here)
      if (back) this.resume(net, back)
      else render()
    })()
  }

  /** The betting slip. A wallet comes first. */
  private bet(note?: Note) {
    const current = this.turn()
    this.show({ big: 'Connecting to Solana', buttons: [this.practiceButton] })
    void this.connect().then(net => {
      if (!current()) return
      if (net) this.withWallet(net, wallet => this.slip(net, wallet, note))
      else this.unreachable(() => this.bet(note))
    })
  }

  private slip(net: Net, wallet: Wallet, note?: Note) {
    const current = this.turn(), { choice } = this
    this.last = 'bet'
    let open: Duel[] = [], mine: Unfinished[] = [], said = note
    /** A choice on the slip replaces whatever the top of it said. */
    const change = (set: () => void) => { set(); said = undefined; render() }
    const render = () => current() && this.show({
      big: said?.big ?? 'Your bet',
      small: said?.small ?? `${wallet.name} ${shortAddress(wallet.address.toBase58())}, on devnet.`,
      link: said?.link,
      slip: [
        { label: 'Coin', options: COIN_NAMES, chosen: choice.coin === RANDOM_COIN ? COINS.length : choice.coin, choose: i => change(() => (choice.coin = i < COINS.length ? i : RANDOM_COIN)) },
        { label: 'Bet', options: STAKES.map(sol), chosen: STAKES.indexOf(choice.stake), choose: i => change(() => (choice.stake = STAKES[i])) },
        { label: 'Against', options: ['A friend', 'Anyone'], chosen: choice.friend ? 0 : 1, choose: i => change(() => (choice.friend = i === 0)) },
      ],
      lists: [
        ...(open.length ? [{ title: 'Bets you can take', rows: open.map(d => ({ text: `${aboutDuel(d)}, ${ago(Date.now() - d.made)}`, button: { label: 'Take it', press: () => this.take(net, d, '') } })) }] : []),
        ...this.yours(net, mine),
      ],
      buttons: [{ label: 'Lock the bet', press: () => this.lock(net, wallet) }, this.practiceButton],
    })
    render()
    // Bets turn up while you look.
    void (async () => {
      while (current()) {
        ;[open, mine] = await Promise.all([net.lobby.open(wallet.address).catch(() => open), net.lobby.unfinished(wallet.address).catch(() => mine)])
        render()
        await wait(LOOK_AGAIN)
      }
    })()
  }

  private lock(net: Net, wallet: Wallet) {
    const current = this.turn(), { coin, stake, friend } = this.choice
    this.show({ big: `Confirm in ${wallet.name}`, small: `You lock ${sol(stake)} on ${coinName(coin)}. Your wallet also lends about 0.002 SOL, which comes back after the match. Then Solana takes a few seconds.` })
    net.lobby.offer(wallet, { coin, stake, friend }).then(
      offer => current() && this.waiting(net, offer),
      e => current() && this.slip(net, wallet, { big: 'Nothing was locked.', small: reason(e), link: e instanceof Short ? FAUCET : undefined }),
    )
  }

  /** Your bet is locked, and the page waits for someone to match it. */
  private waiting(net: Net, { address, invite }: Offer) {
    const current = this.turn(), link = inviteLink(this.page.address, invite), friend = !!invite.secret
    // A reload comes back here.
    this.page.goTo(link)
    let small = friend ? 'Send them the link. Only someone who has it can take your bet.' : 'Anyone who opens the game can take your bet. A link brings a friend straight to it.'
    let copied = false
    const copy = async () => {
      copied = await this.page.copy(link)
      small = copied ? 'The link is copied. Send it to your friend.' : link
      render()
    }
    const render = () => current() && this.show({
      big: friend ? 'Waiting for your friend' : 'Waiting for a rival',
      small,
      buttons: [{ label: copied ? 'Copy again' : 'Copy link', press: () => void copy() }, { label: 'Take the bet back', press: () => this.takeBack(net, address, () => this.waiting(net, { address, invite })) }],
      link: { label: 'See your bet on Solana', href: net.explorer(address) },
    })
    render()
    void net.lobby.taken(address, () => !current()).then(async table => {
      const duel = table && (await net.lobby.read(address).catch(() => null))
      if (!current()) return table?.close()
      if (table && duel) return this.playLive(net, table, duel, duel.players[0])
      table?.close()
      this.page.goTo(this.home)
      this.title(false, { big: 'Your bet is gone.', small: 'It was taken back, maybe in another tab.' })
    })
  }

  /** `back` returns to where you were, should the bet still be there. */
  private takeBack(net: Net, address: PublicKey, back: () => void) {
    this.withWallet(net, async wallet => {
      const current = this.turn(), duel = await net.lobby.read(address).catch(() => undefined)
      if (!current()) return
      // Someone took it a moment ago, so the match is on.
      if (duel?.stage === Stage.Playing) return back()
      if (duel) {
        this.show({ big: `Confirm in ${wallet.name}`, small: `This gives your ${sol(duel.stake)} back.` })
        try { await net.lobby.cancel(wallet, duel) } catch (e) {
          if (!current()) return
          if (taken(e)) return back()
          return this.show({ big: 'Your bet is still locked.', small: reason(e), buttons: [{ label: 'Go back', press: back }] })
        }
        if (!current()) return
      }
      this.page.goTo(this.home)
      this.slip(net, wallet, { big: 'Your bet came back.' })
    })
  }

  /** Someone sent you a link to their bet. */
  private friend(invite: Invite) {
    const current = this.turn()
    this.show({ big: 'Looking at the bet' })
    void (async () => {
      const net = await this.connect()
      if (!current()) return
      if (!net) return this.unreachable(() => this.friend(invite))
      const address = new PublicKey(invite.duel)
      const [duel, mine] = await Promise.all([net.lobby.read(address).catch(() => undefined), net.lobby.unfinished().catch(() => [] as Unfinished[])])
      if (!current()) return
      const here = mine.find(u => u.duel.address.equals(address) && u.seat)
      if (here?.now === 'open' && here.seat?.me === 0) return this.waiting(net, { address, invite })
      if (here?.now === 'playing') return this.resume(net, here)
      if (duel === undefined) return this.unreachable(() => this.friend(invite))
      const gone = (big: string, small: string) => {
        this.page.goTo(this.home)
        this.show({ big, small, buttons: [this.betButton, this.practiceButton] })
      }
      if (!duel) return gone('That bet is gone.', 'Your friend may have taken it back. Ask them for a new link.')
      if (duel.stage !== Stage.Open) return gone('Someone already took that bet.', 'Ask your friend for a new one.')
      if (duel.invite && !invite.secret) return gone('That link is cut short.', 'It is missing the part that lets you take the bet. Ask your friend to send all of it.')
      if (STAKES.includes(duel.stake)) Object.assign(this.choice, { coin: duel.coin, stake: duel.stake })
      this.show({
        big: `A friend bets ${sol(duel.stake)} on ${coinName(duel.coin)}.`,
        small: 'Lock the same bet to play. Most money after four rounds takes both bets.',
        buttons: [{ label: 'Lock the same bet', press: () => this.take(net, duel, invite.secret) }, this.practiceButton],
      })
    })()
  }

  /** Locks the same bet as the rival, and sits down. */
  private take(net: Net, duel: Duel, secret: string) {
    this.withWallet(net, async wallet => {
      const current = this.turn()
      if (duel.players[0] === wallet.address.toBase58()) return this.show({ big: 'This is your own bet.', small: 'Send the link to a friend, or wait for anyone to take it.', buttons: [this.betButton, this.practiceButton] })
      this.show({ big: `Confirm in ${wallet.name}`, small: `You lock ${sol(duel.stake)} on ${coinName(duel.coin)}, the same as your rival. Your wallet also lends about 0.01 SOL, and nearly all of it comes back after the match. Then Solana takes a few seconds.` })
      try {
        const table = await net.lobby.accept(wallet, duel, secret)
        if (current()) this.playLive(net, table, duel, wallet.address.toBase58())
        else table.close()
      } catch (e) {
        if (!current()) return
        this.page.goTo(this.home)
        this.slip(net, wallet, taken(e) ? { big: 'Someone took that bet first.', small: 'Your money stayed in your wallet.' } : { big: 'Nothing was locked.', small: reason(e), link: e instanceof Short ? FAUCET : undefined })
      }
    })
  }

  private resume(net: Net, { duel, seat }: Unfinished) {
    const current = this.turn()
    void net.lobby.sit(duel, seat!).then(table => (current() ? this.playLive(net, table, duel, seat!.wallet) : table.close()))
  }

  private practice(coin = this.choice.coin) {
    const current = this.turn()
    this.last = 'practice'
    this.show({ big: `Getting the ${coin === RANDOM_COIN ? 'live' : coinName(coin)} price` })
    void this.practiceTable(coin).then(table => {
      if (!current()) return
      this.live = null
      this.onScreen(table)
    })
  }

  /** Waits for the bets to be paid out, and offers to do it when it does not happen by itself. */
  private payout(ending: Ending) {
    const current = this.turn(), { net, duel } = ending.live
    this.page.goTo(this.home)
    const render = (status: string, buttons: Button[] = []) => current() && this.ended(ending, status, buttons)
    const since = Date.now()
    render('Solana is paying out now.')
    const slow = setTimeout(() => render('Solana is paying out now. That can take a minute. You can leave: the bet stays listed here until it is paid.'), SLOW_PAYOUT)
    void net.lobby.payout(duel, () => !current()).then(paid => {
      clearTimeout(slow)
      if (!current()) return
      if (paid) this.paidOut(ending, since)
      else render('It has not paid out by itself.', [this.payNow(ending)])
    })
  }

  private payNow(ending: Ending): Button {
    const { net, duel } = ending.live
    return {
      label: 'Pay out now',
      press: () => this.withWallet(net, wallet => {
        const current = this.turn(), since = Date.now()
        this.show({ big: `Confirm in ${wallet.name}`, small: 'This pays out both bets of the match. Anyone may do it, and the money goes where the match says.' })
        net.lobby.collect(wallet, duel).then(
          () => current() && this.paidOut(ending, since),
          e => current() && this.ended(ending, `The payout did not go through: ${reason(e)}`, [this.payNow(ending)]),
        )
      }),
    }
  }

  /** The bets are paid: shows the pot going to its winner, and says how fast Solana did it. */
  private paidOut(ending: Ending, since: number) {
    const { table, duel } = ending.live, m = table.match
    const to = m.end === End.Void || m.winner < 0 ? 'both' : m.winner === table.me ? 'you' : 'rival'
    this.page.paid(to, to === 'you' ? `+${sol(duel.stake * 2)}` : to === 'rival' ? 'Rival takes the pot' : 'Bets go back')
    this.ended(ending, `Paid out on Solana in ${((Date.now() - since) / 1000).toFixed(1)} seconds.`)
  }

  private ended({ big, line, live }: Ending, status: string, buttons: Button[] = []) {
    this.show({ big, small: `${line} ${status}`, buttons: [...buttons, this.again, this.practiceButton], link: { label: 'See your wallet on Solana', href: live.net.explorer(new PublicKey(live.mine)) } })
  }

  /** Pays out a finished match, or gives the bets back from one that never came back, from the title. */
  private settle(net: Net, duel: Duel, how: 'collect' | 'refund') {
    this.withWallet(net, wallet => {
      const current = this.turn()
      this.show({ big: `Confirm in ${wallet.name}`, small: how === 'collect' ? 'This pays out both bets of a finished match.' : 'This gives both bets back.' })
      net.lobby[how](wallet, duel).then(
        () => current() && this.title(false, { big: how === 'collect' ? 'Paid out.' : 'Both bets went back.' }),
        e => current() && this.title(false, { big: 'Nothing moved.', small: reason(e) }),
      )
    })
  }

  // --- Parts -------------------------------------------------------------------

  /** Your bets that still have money in them, and what you can do about each. */
  private yours(net: Net, mine: Unfinished[]): List[] {
    const rows = mine.flatMap((u): List['rows'] => {
      const about = aboutDuel(u.duel), { seat } = u
      switch (u.now) {
        case 'open': return [{ text: `${about}, waiting for a rival`, button: seat?.me === 0 ? { label: 'Back to it', press: () => this.waiting(net, { address: u.duel.address, invite: { duel: seat.duel, secret: seat.secret } }) } : { label: 'Take back', press: () => this.takeBack(net, u.duel.address, () => this.title()) } }]
        case 'playing': return seat ? [{ text: `${about}, being played`, button: { label: 'Back to it', press: () => this.resume(net, u) } }] : []
        case 'back': return [{ text: `${about}, over but not paid out`, button: { label: 'Pay out', press: () => this.settle(net, u.duel, 'collect') } }]
        case 'lost': return [{ text: `${about}, stuck for over an hour`, button: { label: 'Refund', press: () => this.settle(net, u.duel, 'refund') } }]
      }
    })
    return rows.length ? [{ title: 'Your bets', rows }] : []
  }

  /** Runs `then` with a wallet, connecting one first if there is none yet. */
  private withWallet(net: Net, then: (wallet: Wallet) => void) {
    if (this.wallet) return then(this.wallet)
    const current = this.turn()
    void (async () => {
      let found = net.wallets()
      if (!found.length) { await wait(WALLETS_LATE); found = net.wallets() }
      if (!current()) return
      if (!found.length) return this.show({ big: 'No Solana wallet in this browser.', small: 'Add Phantom, Solflare or Backpack, switch it to devnet, then reload this page.', buttons: [this.practiceButton] })
      if (found.length === 1) return this.connectTo(found[0], then)
      this.show({ big: 'Which wallet?', buttons: [...found.map(w => ({ label: w.name, press: () => this.connectTo(w, then) })), this.practiceButton] })
    })()
  }

  private connectTo(installed: Installed, then: (wallet: Wallet) => void) {
    const current = this.turn()
    this.show({ big: `Connecting to ${installed.name}`, small: 'Say yes in its window.', buttons: [this.practiceButton] })
    installed.connect().then(
      wallet => { if (current()) { this.wallet = wallet; then(wallet) } },
      e => current() && this.show({ big: `${installed.name} did not connect.`, small: reason(e), buttons: [{ label: 'Try again', press: () => this.connectTo(installed, then) }, this.practiceButton] }),
    )
  }

  /** Solana and the rollup, or null when they can't be reached. A failed try is made again next time. */
  private async connect(): Promise<Net | null> {
    if (!this.reach) return null
    const net = await (this.net ??= this.reach().catch(() => null))
    if (!net) this.net = undefined
    return net
  }

  private unreachable(again: () => void) {
    this.show({ big: "Solana can't be reached right now.", small: 'Practice works without it.', buttons: [{ label: 'Try again', press: again }, this.practiceButton] })
  }

  private playLive(net: Net, table: LiveTable, duel: Duel, mine: string) {
    this.turn()
    this.live = { net, table, duel, mine }
    this.onScreen(table)
  }

  private onScreen(table: Table & { close?(): void }) {
    if (this.running !== table) this.running?.close?.()
    this.running = table
    this.front = false
    this.page.tuck(false)
    this.page.show(null)
    this.page.play(table)
  }

  /** Each new screen ends whatever an earlier one was still waiting for. */
  private turn() { const mine = ++this.turns; return () => mine === this.turns }

  private show(sheet: Sheet) {
    this.page.tuck(this.front && !!(sheet.slip?.length || sheet.lists?.length))
    this.page.show({ ...sheet, front: this.front })
  }

  private get home() { return this.page.address.split('#')[0] }
  private get practiceButton(): Button { return { label: 'Practice', press: () => this.practice() } }
  private get betButton(): Button { return { label: 'Play for a bet', press: () => this.bet() } }
  private get rulesButton(): Button { return { label: 'How to play', press: () => this.page.rules() } }
  private get again(): Button { return { label: 'Play again', press: () => (this.last === 'bet' ? this.bet() : this.practice()) } }
}
