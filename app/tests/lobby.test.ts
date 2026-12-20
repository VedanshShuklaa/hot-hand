import { Keypair } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Lobby, type Offer } from '../src/chain/lobby'
import { tableAddress } from '../src/chain/program'
import { Refused } from '../src/chain/rpc'
import { Seats } from '../src/chain/seats'
import { FakeBank, finish, none, pass, storage, wallet } from './fake-bank'
import { FakeRollup } from './fake-rollup'

const [ann, bob] = [await Keypair.generate(), await Keypair.generate()]

beforeEach(() => void vi.useFakeTimers({ now: 1_797_000_000_300, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] }))
afterEach(() => void vi.useRealTimers())

/** Two browsers and one chain. */
function town() {
  const bank = new FakeBank(), rollup = new FakeRollup([ann, bob]), browsers = [storage(), storage()]
  const visit = (who: 0 | 1, tab = storage()) => { const seats = new Seats(browsers[who], tab); return { seats, lobby: new Lobby(bank, rollup, seats, rollup.feed) } }
  return { bank, rollup, visit, ann: visit(0), bob: visit(1) }
}
const bet = { coin: 1, stake: 50_000_000, friend: true }
const offered = async (friend = true) => {
  const t = town(), offer = await finish(t.ann.lobby.offer(wallet(ann), { ...bet, friend }))
  return { ...t, offer, duel: (await t.bank.read(offer.address))! }
}
const secretOf = (o: Offer) => o.invite.secret

describe('offering a duel', () => {
  test('your key is stored before your money moves', async () => {
    const t = town(), real = t.bank.create.bind(t.bank), stored: string[][] = []
    t.bank.create = async (w, terms) => { stored.push((await t.ann.seats.all()).map(seat => seat.key.publicKey.toBase58())); expect(stored[0]).toEqual([terms.key.toBase58()]); return real(w, terms) }
    const offer = await finish(t.ann.lobby.offer(wallet(ann), bet))
    expect(stored).toHaveLength(1)
    expect((await t.ann.seats.all())[0].duel).toBe(offer.address.toBase58())
  })
  test('for a friend it needs the secret in the link, for anyone it does not', async () => {
    const friend = await offered(), anyone = await offered(false)
    expect(secretOf(friend.offer)).toMatch(/^[0-9a-f]{64}$/)
    expect(friend.duel.invite).not.toBe(none)
    expect(await friend.bob.lobby.open()).toEqual([])
    expect(secretOf(anyone.offer)).toBe('')
    expect((await anyone.bob.lobby.open()).map(d => d.coin)).toEqual([1])
  })
  test('you sit down when someone has accepted', async () => {
    const t = await offered(), taken = t.ann.lobby.taken(t.offer.address, () => false)
    const theirs = await finish(t.bob.lobby.accept(wallet(bob), t.duel, secretOf(t.offer))), mine = await finish(taken)
    expect([mine!.me, theirs.me]).toEqual([0, 1])
    for (const table of [mine!, theirs]) expect(table.address.equals(await tableAddress(t.offer.address))).toBe(true)
    mine!.close()
    theirs.close()
  })
  test('taking it back ends the wait, and the key is forgotten', async () => {
    const t = await offered(), taken = t.ann.lobby.taken(t.offer.address, () => false)
    await finish(t.ann.lobby.cancel(wallet(ann), t.duel))
    expect(await finish(taken)).toBeNull()
    expect(await t.ann.seats.all()).toEqual([])
  })
  test('when you say no in your wallet, nothing stays behind', async () => {
    const t = town()
    t.bank.fail = new Error('User rejected the request')
    await expect(finish(t.ann.lobby.offer(wallet(ann), bet))).rejects.toThrow(/rejected/)
    await pass(400)
    expect(await t.ann.lobby.unfinished()).toEqual([])
    expect(await t.ann.seats.all()).toEqual([])
  })
  test('a payment that was slow to be confirmed still has its key', async () => {
    const t = town(), real = t.bank.create.bind(t.bank)
    t.bank.create = async (...args) => { setTimeout(() => void real(...args), 5000); throw new Error('Solana has not confirmed this.') }
    await expect(finish(t.ann.lobby.offer(wallet(ann), bet))).rejects.toThrow(/confirmed/)
    await pass(8)
    expect((await t.ann.lobby.unfinished()).map(u => [u.now, !!u.seat])).toEqual([['open', true]])
  })
})

describe('accepting a duel', () => {
  test('without the secret you are turned away with your money', async () => {
    const t = await offered()
    await expect(finish(t.bob.lobby.accept(wallet(bob), t.duel))).rejects.toMatchObject({ code: Refused.NotInvited })
  })
  test('second place gets nothing, and the first keeps playing', async () => {
    const t = await offered(false);
    (await finish(t.bob.lobby.accept(wallet(bob), t.duel))).close()
    await expect(finish(t.visit(1).lobby.accept(wallet(bob), t.duel))).rejects.toMatchObject({ code: Refused.Taken })
  })
  test('your own duel is not offered to you', async () => {
    const t = await offered(false)
    expect(await t.ann.lobby.open(ann.publicKey)).toEqual([])
    expect(await t.ann.lobby.open(bob.publicKey)).toHaveLength(1)
  })
})

describe('what is left to do', () => {
  const playing = async () => {
    const t = await offered(), table = await finish(t.bob.lobby.accept(wallet(bob), t.duel, secretOf(t.offer)))
    table.close()
    return { ...t, duel: (await t.bank.read(t.offer.address))! }
  }
  const state = async (lobby: Lobby, w?: Keypair) => (await lobby.unfinished(w?.publicKey)).map(u => u.now)

  test('a reloaded page finds its match again', async () => {
    const tab = storage(), t = await playing()
    const [again] = await t.visit(1, tab).lobby.unfinished()
    expect(again).toMatchObject({ now: 'playing', seat: { me: 1, here: false } })
    const table = await t.visit(1, tab).lobby.sit(again.duel, again.seat!)
    expect(table.me).toBe(1)
    table.close()
  })
  test('your wallet finds a duel that this browser knows nothing about, once', async () => {
    const t = await offered()
    expect(await state(t.visit(1).lobby, ann)).toEqual(['open'])
    expect(await state(t.ann.lobby, ann)).toEqual(['open'])
  })
  test('a match that came back without being paid can be collected', async () => {
    const t = await playing()
    t.bank.back.set(t.duel.address.toBase58(), t.rollup.table)
    expect(await state(t.ann.lobby)).toEqual(['back'])
  })
  test('a match that has been gone for an hour can be refunded, and not before', async () => {
    const t = await playing()
    await pass(1)
    expect(await state(t.ann.lobby)).toEqual(['playing'])
    vi.setSystemTime(Date.now() + 3_601_000)
    expect(await state(t.ann.lobby)).toEqual(['lost'])
  })
  test('a match that was paid is forgotten', async () => {
    const t = await playing()
    t.bank.duels.clear()
    vi.setSystemTime(Date.now() + 400_000)
    expect(await t.ann.lobby.unfinished()).toEqual([])
    expect(await t.ann.seats.all()).toEqual([])
  })

  test('the payout is told once the duel is gone from Solana', async () => {
    const t = await playing(), end = t.ann.lobby.payout(t.duel, () => false)
    await pass(5)
    t.bank.back.set(t.duel.address.toBase58(), t.rollup.table)
    await pass(1)
    t.bank.duels.clear()
    t.bank.back.clear()
    expect(await finish(end)).toBe(true)
  })
  test('and when it does not happen by itself, you are told that too', async () => {
    const t = await playing(), end = t.ann.lobby.payout(t.duel, () => false)
    t.bank.back.set(t.duel.address.toBase58(), t.rollup.table)
    expect(await finish(end)).toBe(false)
    await finish(t.ann.lobby.collect(wallet(ann), t.duel))
    expect(await t.bank.read(t.duel.address)).toBeNull()
  })
  test('nobody listens for ever', async () => {
    const t = await offered()
    let stop = false
    const taken = t.ann.lobby.taken(t.offer.address, () => stop)
    await pass(3)
    stop = true
    expect(await finish(taken)).toBeNull()
  })
})
