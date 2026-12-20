/**
 * Copies the live prices of the five coins into a validator on this machine, where a stand-in for
 * the oracle writes down whatever it is given. Only for playing on a local rollup; local/run.sh starts it.
 *
 *   bun sim/prices.ts <solana url> <wallet file>
 */
import { readFileSync } from 'node:fs'
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js'
import { Wire } from '../src/chain/wire'
import { COINS } from '../src/match/coins'
import { TIME_AT } from '../src/match/prices'

const [url, wallet] = process.argv.slice(2)
if (!wallet) throw new Error('Give the Solana url and the wallet file')

const PROGRAM = new PublicKey('PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd')
/** Only this much of a price account is read: up to the end of the time it was published. */
const USED = TIME_AT + 8
const solana = new Connection(url, 'processed'), payer = await Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(wallet, 'utf8'))))

const latest = new Map<string, Uint8Array>()
let hash = await solana.getLatestBlockhash(), copied = 0, failed = ''
const wire = new Wire('wss://devnet-as.magicblock.app')
for (const { feed } of COINS) wire.watch(feed, bytes => latest.set(feed, bytes))
setInterval(() => void solana.getLatestBlockhash().then(h => (hash = h), () => {}), 5000)
setInterval(async () => {
  for (const [feed, bytes] of latest) {
    latest.delete(feed)
    const data = Uint8Array.from(bytes.subarray(0, USED))
    // The clocks of the two machines may differ, and this price is as new as it gets here.
    new DataView(data.buffer).setBigInt64(TIME_AT, BigInt(Math.floor(Date.now() / 1000)), true)
    const write = new TransactionInstruction({ programId: PROGRAM, keys: [{ pubkey: new PublicKey(feed), isSigner: false, isWritable: true }], data: data as Buffer })
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: hash.blockhash }).add(write)
    try {
      await tx.sign(payer)
      await solana.sendRawTransaction(await tx.serialize(), { skipPreflight: true })
      copied++
    } catch (e) { failed = String(e) }
  }
}, 200)
setInterval(() => console.log(`${copied} prices copied${failed && `, last problem: ${failed}`}`), 5000)
