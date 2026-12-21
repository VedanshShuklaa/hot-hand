import { Keypair, PublicKey } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Short } from '../src/chain/bank'
import { readInvite } from '../src/chain/invite'
import type { LiveTable } from '../src/chain/live'
import { Lobby } from '../src/chain/lobby'
import { Stage } from '../src/chain/program'
import { Seats } from '../src/chain/seats'
import type { Installed } from '../src/chain/wallet'
import type { Table } from '../src/match/table'
import { End, Phase, createMatch } from '../src/rules'
import { Flow, type Page } from '../src/ui/flow'
import type { Sheet } from '../src/ui/hud'
import { FakeBank, breathe, none, storage, wallet } from './fake-bank'
import { FakeRollup } from './fake-rollup'

const [ann, bob, cat] = [await Keypair.generate(), await Keypair.generate(), await Keypair.generate()]
const HOME = 'https://hot.hand/'

beforeEach(() => void vi.useFakeTimers({ now: 1_797_000_000_300, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] }))
const running: LiveTable[] = []
afterEach(() => {
  for (const table of running.splice(0)) table.close()
  vi.useRealTimers()
})

/** Lets time pass until this is true. */
async function until(happens: () => boolean, seconds = 30) {
  for (let t = 0; t < seconds && !happens(); t += 0.1) { await vi.advanceTimersByTimeAsync(100); await breathe() }
  if (!happens()) throw new Error(`Still waiting after ${seconds} seconds`)
}
const pass = (seconds: number) => { const end = Date.now() + seconds * 1000; return until(() => Date.now() >= end, seconds + 1) }

/** A browser tab, as the flow sees it. */
class FakePage implements Page {
  sheets: (Sheet | null)[] = []
  played: Table[] = []
  copied: string[] = []
  tucked = false
  constructor(public address: string) {}
  show(sheet: Sheet | null) { this.sheets.push(sheet) }
  play(table: Table) { this.played.push(table); if ('close' in table) running.push(table as LiveTable) }
  tuck(on: boolean) { this.tucked = on }
  /** Who the pot went to on screen, and what it said. */
  pot?: [string, string]
  paid(to: 'you' | 'rival' | 'both', words: string) { this.pot = [to, words] }
  rulesShown = 0
  rules() { this.rulesShown++ }
  async copy(text: string) { this.copied.push(text); return true }
  goTo(address: string) { this.address = address }

  get sheet() { return this.sheets.at(-1) ?? null }
  get big() { return this.sheet?.big }
  /** What you could press, by label: the buttons, and the button on each line of a list. */
  presses() { const s = this.sheet; return [...(s?.buttons ?? []), ...(s?.lists ?? []).flatMap(l => l.rows.map(r => r.button))] }
  labels() { return this.presses().map(b => b.label) }
  press(label: string) {
    const button = this.presses().find(b => b.label === label)
    if (!button) throw new Error(`No "${label}" on "${this.big}", only ${JSON.stringify(this.labels())}`)
    button.press()
  }
  choose(label: string, option: string) {
    const choice = this.sheet?.slip?.find(c => c.label === label)
    if (!choice?.options.includes(option)) throw new Error(`No ${label} ${option} on "${this.big}"`)
    choice.choose(choice.options.indexOf(option))
  }
  chosen(label: string) { const c = this.sheet?.slip?.find(c => c.label === label); return c && c.options[c.chosen] }
  rows(title: string) { return this.sheet?.lists?.find(l => l.title === title)?.rows.map(r => `${r.text} [${r.button.label}]`) ?? [] }
}

/** A wallet in the browser, which connects after `delay` milliseconds. */
const known = (name: string, key: Keypair, delay = 0): Installed => ({ name, connect: async () => { await new Promise(done => setTimeout(done, delay)); return { ...wallet(key), name } } })

/** One chain, with any number of browsers on it. */
function world() {
  const bank = new FakeBank(), rollup = new FakeRollup([ann, bob])
  const practised: number[] = []
  /** Opens the game in a browser. `kept` is what the browser remembers, `tab` what only this tab does. */
  const visit = (key: Keypair, { address = HOME, kept = storage(), tab = storage(), wallets = [known('Phantom', key)], offline = false } = {}) => {
    const page = new FakePage(address), lobby = new Lobby(bank, rollup, new Seats(kept, tab), rollup.feed)
    const net = async () => (offline ? null : { lobby, wallets: () => wallets, explorer: (a: PublicKey) => `https://explorer/${a.toBase58()}` })
    const flow = new Flow(page, net, async coin => { practised.push(coin); return { practice: coin } as unknown as Table })
    void flow.start()
    return { page, flow, lobby, kept, tab }
  }
  return { bank, rollup, practised, visit }
}

/** Ann's browser, with her bet locked and waiting. */
async function waiting({ friend = true, coin = 'SOL', bet = '0.05 SOL' } = {}) {
  const w = world(), a = w.visit(ann)
  a.page.press('Play for a bet')
  await until(() => a.page.big === 'Your bet')
  a.page.choose('Coin', coin)
  a.page.choose('Bet', bet)
  a.page.choose('Against', friend ? 'A friend' : 'Anyone')
  a.page.press('Lock the bet')
  await until(() => a.page.big?.startsWith('Waiting for') ?? false)
  return { ...w, a, duel: [...w.bank.duels.values()][0] }
}

/** Ann and Bob in a match. */
async function playing() {
  const w = await waiting(), b = w.visit(bob, { address: w.a.page.address })
  await until(() => b.page.labels().includes('Lock the same bet'))
  b.page.press('Lock the same bet')
  await until(() => b.page.played.length > 0 && w.a.page.played.length > 0)
  return { ...w, b }
}

/** Ends the match on the rollup, and on both screens. */
async function over(w: Awaited<ReturnType<typeof playing>>, winner: number) {
  w.rollup.table.match = Object.assign(createMatch(0, 1000), { phase: Phase.Over, end: End.Points, winner })
  w.rollup['tell']()
  const tables = [w.a, w.b].map(x => x.page.played[0])
  await until(() => tables.every(t => t.match.phase === Phase.Over))
  w.a.flow.over({ big: '$120 to $80', small: '' })
  w.b.flow.over({ big: '$80 to $120', small: '' })
}

describe('the title', () => {
  test('offers a bet and practice', async () => {
    const { page } = world().visit(ann)
    expect(page.big).toBe('Buy, sell or stay. One card every 10 seconds.')
    expect(page.labels()).toEqual(['Play for a bet', 'Practice', 'How to play'])
    expect(page.sheet?.front).toBe(true)
  })
  test('shows how to play', async () => {
    const { page } = world().visit(ann)
    page.press('How to play')
    expect(page.rulesShown).toBe(1)
    expect(page.big).toBe('Buy, sell or stay. One card every 10 seconds.')
  })
  test('practice starts at once, on the coin last chosen on the slip', async () => {
    const w = world(), first = w.visit(ann)
    first.page.press('Practice')
    await until(() => first.page.played.length === 1)
    const other = w.visit(ann)
    other.page.press('Play for a bet')
    await until(() => other.page.big === 'Your bet')
    other.page.choose('Coin', 'ETH')
    other.page.press('Practice')
    await until(() => other.page.played.length === 1)
    expect(w.practised).toEqual([0, 2])
  })
  test('without a network there is only practice', async () => {
    const page = new FakePage(HOME), flow = new Flow(page, null, async () => ({}) as Table)
    await flow.start()
    expect(page.labels()).toEqual(['Play', 'How to play'])
  })
})

describe('a wallet', () => {
  test('without one you are told what to get, and can still practise', async () => {
    const { page } = world().visit(ann, { wallets: [] })
    page.press('Play for a bet')
    await until(() => page.big === 'No Solana wallet in this browser.')
    expect(page.sheet?.small).toMatch(/devnet/)
    expect(page.labels()).toEqual(['Practice'])
  })
  test('with one it connects at once, and the slip names it', async () => {
    const { page } = world().visit(ann)
    page.press('Play for a bet')
    await until(() => page.big === 'Your bet')
    expect(page.sheet?.small).toContain('Phantom')
    expect(page.sheet?.small).toContain(ann.publicKey.toBase58().slice(0, 4))
  })
  test('with several you choose', async () => {
    const { page } = world().visit(ann, { wallets: [known('Phantom', bob), known('Backpack', ann)] })
    page.press('Play for a bet')
    await until(() => page.big === 'Which wallet?')
    expect(page.labels()).toEqual(['Phantom', 'Backpack', 'Practice'])
    page.press('Backpack')
    await until(() => page.big === 'Your bet')
    expect(page.sheet?.small).toContain('Backpack')
  })
  test('when it does not connect you are told why, and can try again', async () => {
    let no = true
    const { page } = world().visit(ann, { wallets: [{ name: 'Phantom', connect: async () => { if (no) throw new Error('User rejected the request.'); return wallet(ann) } }] })
    page.press('Play for a bet')
    await until(() => page.big === 'Phantom did not connect.')
    expect(page.sheet?.small).toBe('User rejected the request.')
    no = false
    page.press('Try again')
    await until(() => page.big === 'Your bet')
  })
  test('when Solana cannot be reached you are told, and can still practise', async () => {
    const { page } = world().visit(ann, { offline: true })
    page.press('Play for a bet')
    await until(() => page.big === "Solana can't be reached right now.")
    expect(page.labels()).toEqual(['Try again', 'Practice'])
  })
})

describe('the betting slip', () => {
  test('starts on SOL, 0.05 SOL and a friend, and each choice changes it', async () => {
    const { page } = world().visit(ann)
    page.press('Play for a bet')
    await until(() => page.big === 'Your bet')
    expect(['Coin', 'Bet', 'Against'].map(l => page.chosen(l))).toEqual(['SOL', '0.05 SOL', 'A friend'])
    expect(page.sheet?.slip?.[0].options).toEqual(['SOL', 'BTC', 'ETH', 'XRP', 'BNB', 'Random'])
    page.choose('Coin', 'Random')
    page.choose('Bet', '0.1 SOL')
    page.choose('Against', 'Anyone')
    expect(['Coin', 'Bet', 'Against'].map(l => page.chosen(l))).toEqual(['Random', '0.1 SOL', 'Anyone'])
    expect(page.tucked).toBe(true)
  })
  test('locking it makes the duel, and the address of the page leads back to it', async () => {
    const { a, duel } = await waiting({ coin: 'BTC', bet: '0.1 SOL' })
    expect(duel).toMatchObject({ coin: 1, stake: 100_000_000, stage: Stage.Open })
    expect(duel.invite).not.toBe(none)
    expect(a.page.big).toBe('Waiting for your friend')
    expect(readInvite(a.page.address)).toMatchObject({ duel: duel.address.toBase58() })
    expect(readInvite(a.page.address)?.secret).toMatch(/^[0-9a-f]{64}$/)
    expect(a.page.labels()).toEqual(['Copy link', 'Take the bet back'])
    expect(a.page.sheet?.link?.href).toBe(`https://explorer/${duel.address.toBase58()}`)
  })
  test('a random coin is locked as random', async () => {
    const { duel } = await waiting({ coin: 'Random' })
    expect(duel.coin).toBe(255)
  })
  test('the link is copied for your friend, and waiting goes on', async () => {
    const w = await waiting(), { page } = w.a
    page.press('Copy link')
    await until(() => page.copied.length === 1)
    expect(page.copied[0]).toBe(page.address)
    await until(() => page.labels()[0] === 'Copy again')
    expect(page.sheet?.small).toMatch(/copied/)
  })
  test('a bet for anyone needs no secret, and is offered to others', async () => {
    const w = await waiting({ friend: false }), c = w.visit(cat)
    expect(w.a.page.big).toBe('Waiting for a rival')
    expect(readInvite(w.a.page.address)?.secret).toBe('')
    c.page.press('Play for a bet')
    await until(() => c.page.rows('Bets you can take').length === 1)
    expect(c.page.rows('Bets you can take')).toEqual(['SOL for 0.05 SOL, just now [Take it]'])
    c.page.press('Take it')
    await until(() => c.page.played.length === 1 && w.a.page.played.length === 1)
    expect(w.bank.duels.get(w.duel.address.toBase58())?.players[1]).toBe(cat.publicKey.toBase58())
  })
  test('your own bets are not offered to you', async () => {
    const w = await waiting({ friend: false }), again = w.visit(ann)
    again.page.press('Play for a bet')
    await until(() => again.page.big === 'Your bet')
    await pass(1)
    expect(again.page.rows('Bets you can take')).toEqual([])
  })
  test('taking it back returns the money and the slip, and forgets the address', async () => {
    const w = await waiting(), { page } = w.a
    page.press('Take the bet back')
    await until(() => page.big === 'Your bet came back.')
    expect(w.bank.duels.size).toBe(0)
    expect(page.address).toBe(HOME)
    expect(page.labels()).toContain('Lock the bet')
  })
  test('a wallet with too little SOL is told where to get more, and nothing is locked', async () => {
    const w = world(), { page } = w.visit(ann)
    page.press('Play for a bet')
    await until(() => page.big === 'Your bet')
    w.bank.fail = new Short('Your wallet has 0.02 SOL on devnet, and this needs 0.053 SOL.')
    page.press('Lock the bet')
    await until(() => page.big === 'Nothing was locked.')
    expect(page.sheet?.small).toBe('Your wallet has 0.02 SOL on devnet, and this needs 0.053 SOL.')
    expect(page.sheet?.link?.href).toMatch(/faucet/)
    expect(w.bank.duels.size).toBe(0)
  })
  test('the wallet is asked, and the page says what is locked and what comes back', async () => {
    const w = world(), { page } = w.visit(ann)
    page.press('Play for a bet')
    await until(() => page.big === 'Your bet')
    page.choose('Coin', 'XRP')
    page.press('Lock the bet')
    expect(page.big).toBe('Confirm in Phantom')
    expect(page.sheet?.small).toMatch(/0\.05 SOL on XRP/)
    expect(page.sheet?.small).toMatch(/comes back/)
    expect(page.labels()).toEqual([])
  })
})

describe('a link from a friend', () => {
  test('shows the bet, and locking the same one starts the match on both screens', async () => {
    const w = await playing()
    expect(w.b.page.sheets.some(s => s?.big === 'A friend bets 0.05 SOL on SOL.')).toBe(true)
    expect(w.bank.duels.get(w.duel.address.toBase58())?.stage).toBe(Stage.Playing)
    expect([w.a.page.played[0].me, w.b.page.played[0].me]).toEqual([0, 1])
    expect(w.b.page.sheet).toBeNull()
  })
  test('a bet that is gone says so', async () => {
    const w = world(), address = `${HOME}#${(await Keypair.generate()).publicKey.toBase58()}`
    const { page } = w.visit(bob, { address })
    await until(() => page.big === 'That bet is gone.')
    expect(page.labels()).toEqual(['Play for a bet', 'Practice'])
  })
  test('someone else was first', async () => {
    const w = await playing(), c = w.visit(cat, { address: w.a.page.address })
    await until(() => c.page.big === 'Someone already took that bet.')
  })
  test('half a link is turned away before any money moves', async () => {
    const w = await waiting(), { page } = w.visit(bob, { address: w.a.page.address.replace(/\.[0-9a-f]{64}$/, '') })
    await until(() => page.big === 'That link is cut short.')
    expect(w.bank.duels.get(w.duel.address.toBase58())?.stage).toBe(Stage.Open)
  })
  test('your own bet opens the wait again', async () => {
    const w = await waiting(), again = w.visit(ann, { address: w.a.page.address, kept: w.a.kept })
    await until(() => again.page.big === 'Waiting for your friend')
  })
  test('your own bet from another browser is not yours to take', async () => {
    const w = await waiting(), again = w.visit(ann, { address: w.a.page.address })
    await until(() => again.page.labels().includes('Lock the same bet'))
    again.page.press('Lock the same bet')
    await until(() => again.page.big === 'This is your own bet.')
    expect(w.bank.duels.get(w.duel.address.toBase58())?.stage).toBe(Stage.Open)
  })
})

describe('after the match', () => {
  test('says where the money goes, and when it has been paid', async () => {
    const w = await playing()
    await over(w, 0)
    expect(w.a.page.big).toBe('$120 to $80')
    expect(w.a.page.sheet?.small).toMatch(/^You win 0\.1 SOL\. /)
    expect(w.b.page.sheet?.small).toMatch(/^Your rival takes both bets\. /)
    w.bank.duels.clear()
    await until(() => /Paid out on Solana in [\d.]+ seconds\.$/.test(w.a.page.sheet?.small ?? ''))
    expect(w.a.page.pot).toEqual(['you', '+0.1 SOL'])
    await until(() => !!w.b.page.pot)
    expect(w.b.page.pot).toEqual(['rival', 'Rival takes the pot'])
    expect(w.a.page.address).toBe(HOME)
    expect(w.a.page.sheet?.link?.href).toBe(`https://explorer/${ann.publicKey.toBase58()}`)
  })
  test('when it is not paid out by itself, either player can do it', async () => {
    const w = await playing()
    await over(w, 1)
    w.bank.back.set(w.duel.address.toBase58(), w.rollup.table)
    await until(() => w.a.page.labels().includes('Pay out now'))
    w.a.page.press('Pay out now')
    await until(() => /Paid out on Solana in [\d.]+ seconds\.$/.test(w.a.page.sheet?.small ?? ''))
    expect(w.bank.duels.size).toBe(0)
    expect(w.a.page.pot).toEqual(['rival', 'Rival takes the pot'])
  })
  test('play again goes back to the same bet', async () => {
    const w = await playing()
    await over(w, 0)
    w.a.page.press('Play again')
    await until(() => w.a.page.big === 'Your bet')
    expect(w.a.page.chosen('Bet')).toBe('0.05 SOL')
  })
  test('after practice, play again is practice', async () => {
    const w = world(), { page, flow } = w.visit(ann)
    page.press('Practice')
    await until(() => page.played.length === 1)
    flow.over({ big: '$120 to $80', small: 'You win.' })
    expect(page.sheet?.front).toBe(false)
    page.press('Play again')
    await until(() => page.played.length === 2)
  })
})

describe('coming back', () => {
  test('a match this tab was playing goes on by itself after a reload', async () => {
    const w = await playing(), again = w.visit(bob, { kept: w.b.kept, tab: w.b.tab })
    await until(() => again.page.played.length === 1)
    expect(again.page.played[0].me).toBe(1)
  })
  test('other bets with money in them are listed with what you can do about them', async () => {
    const w = await waiting(), other = w.visit(ann, { kept: w.a.kept })
    await until(() => other.page.rows('Your bets').length === 1)
    expect(other.page.rows('Your bets')).toEqual(['SOL for 0.05 SOL, waiting for a rival [Back to it]'])
    other.page.press('Back to it')
    await until(() => other.page.big === 'Waiting for your friend')
  })
  test('a match that came back without being paid can be paid out from the title', async () => {
    const w = await playing()
    w.bank.back.set(w.duel.address.toBase58(), w.rollup.table)
    const again = w.visit(ann, { kept: w.a.kept })
    await until(() => again.page.rows('Your bets').length === 1)
    expect(again.page.rows('Your bets')).toEqual(['SOL for 0.05 SOL, over but not paid out [Pay out]'])
    again.page.press('Pay out')
    await until(() => again.page.big === 'Paid out.')
    expect(w.bank.duels.size).toBe(0)
  })
})

test('a newer press wins over an older one that is still waiting', async () => {
  const w = world(), { page } = w.visit(ann, { wallets: [known('Phantom', ann, 2000)] })
  page.press('Play for a bet')
  await until(() => page.big === 'Connecting to Phantom')
  page.press('Practice')
  await until(() => page.played.length === 1)
  await pass(3)
  expect(page.sheet).toBeNull()
})
