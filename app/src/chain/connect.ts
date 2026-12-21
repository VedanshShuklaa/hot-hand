/** The real rollup. Questions and moves go over HTTP, and changes come back over one WebSocket. */
import { ComputeBudgetProgram, Transaction, type Keypair, type PublicKey } from '@solana/web3.js'
import { ClockGuess } from './clock'
import { PROGRAM, call, crankAddress, identityAddress, permissionAddress, pickAddress, readPick, readTable } from './program'
import type { Move, Rollup } from './rollup'
import type { Rpc } from './rpc'
import type { Wire } from './wire'

const CLOCK = 'SysvarC1ock11111111111111111111111111111111', SECONDS_AT = 32
/** Compute units a call may use. */
const UNITS = 300_000
/** A new table takes a moment to arrive. This is how often to look for it, in milliseconds. */
const LOOK_AGAIN = 400

const seconds = () => performance.now() / 1000

/**
 * Connects, and learns roughly what time it is there. Addresses in `swap` replace the program's usual ones.
 * `sender` gives the server to send a key's moves to: the private rollup only takes them from a key that has logged in.
 */
export async function connectRollup(wire: Wire, rpc: Rpc, swap: Record<string, PublicKey> = {}, sender: (key: Keypair) => Promise<Rpc> = async () => rpc): Promise<Rollup> {
  const clock = new ClockGuess(), identity = await identityAddress()

  async function askTime() {
    const asked = seconds(), account = await rpc.account(CLOCK)
    clock.add(asked, seconds(), Number(new DataView(account!.bytes.buffer).getBigInt64(SECONDS_AT, true)))
  }
  // One answer is right to half a second, which is enough to sit down. Asking a few more times
  // within a second finds the moment when the seconds change.
  await askTime()
  for (let i = 1; i <= 12; i++) setTimeout(() => void askTime().catch(() => {}), i * 90)
  setInterval(() => void askTime().catch(() => {}), 15_000)
  // A move shouldn't have to wait for this, so it is there before the first one.
  void rpc.recentHash().catch(() => {})

  const build = async (player: PublicKey, table: PublicKey, move: Move) => {
    const accounts = { ...swap, player, table }
    const own = async (who: number) => { const pick = await pickAddress(table, who); return { pick, permission: await permissionAddress(pick) } }
    switch (move.do) {
      case 'ready': return call('ready', { ...accounts, ...(await own(move.who)) })
      case 'lock': return call('lock', { ...accounts, ...(await own(move.who)) }, [move.step, move.choice.card, move.choice.target])
      case 'tick': return call('tick', { ...accounts, feed: move.feed, pick0: await pickAddress(table, 0), pick1: await pickAddress(table, 1) })
      case 'roll': return call('roll', { ...accounts, payer: player, program_identity: identity })
      case 'wind': return call('wind', { ...accounts, crank: await crankAddress(table) })
      case 'finish': return call('finish', { ...accounts, crank: await crankAddress(table) })
    }
  }

  let count = 0
  return {
    now: () => clock.at(seconds()),
    passed: second => clock.at(seconds()) - clock.width / 2 >= second,
    watch(table, heard) {
      let newest = -1, stopped = false
      const take = (bytes: Uint8Array, slot: number) => {
        const t = readTable(bytes)
        if (!t || stopped) return
        newest = slot
        heard(t)
      }
      // What changed before the line was up was missed, so look once. Anything heard since then is newer.
      const look = async () => {
        const account = await rpc.account(table).catch(() => null)
        if (stopped || newest >= 0 && !account) return
        if (!account || account.owner !== PROGRAM.toBase58()) return void setTimeout(look, LOOK_AGAIN)
        if (account.slot > newest) take(account.bytes, account.slot)
      }
      const stop = wire.watch(table.toBase58(), (bytes, slot) => { if (slot >= newest) take(bytes, slot) }, () => void look())
      return () => { stopped = true; stop() }
    },
    async pick(player, table, who) {
      const found = await (await sender(player)).account(await pickAddress(table, who))
      const pick = found && readPick(found.bytes)
      return pick && { step: pick.step, choice: { card: pick.card, target: pick.target } }
    },
    async send(player: Keypair, table, move) {
      // Two transactions with the same contents count as one, so each gets a limit of its own.
      const limit = ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS + (count++ % 10_000) })
      const to = await sender(player)
      const tx = new Transaction({ feePayer: player.publicKey, recentBlockhash: (await to.recentHash()) as never }).add(limit, await build(player.publicKey, table, move))
      await tx.sign(player)
      await to.send(await tx.serialize())
    },
  }
}
