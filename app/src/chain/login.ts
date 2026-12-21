/** Logging in to MagicBlock's private rollup. It only takes transactions from a key that has proved it holds it. */
import type { Keypair } from '@solana/web3.js'
import { Rpc } from './rpc'

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Bytes in base 58, the way Solana writes keys and signatures. */
export function base58(bytes: Uint8Array): string {
  let n = 0n
  for (const b of bytes) n = n * 256n + BigInt(b)
  let text = ''
  while (n > 0n) { text = ALPHABET[Number(n % 58n)] + text; n /= 58n }
  for (const b of bytes) { if (b !== 0) break; text = '1' + text }
  return text
}

/** Gets a token from the rollup at `url` for this key: the rollup sends a challenge and the key signs it. */
export async function login(url: string, key: Keypair): Promise<string> {
  const pubkey = key.publicKey.toBase58()
  const asked = (await (await fetch(`${url}/auth/challenge?pubkey=${pubkey}`)).json()) as { challenge?: string; error?: string }
  if (!asked.challenge) throw new Error(`The rollup sent no challenge: ${asked.error ?? 'no reason given'}`)
  const signed = await crypto.subtle.sign('Ed25519', key.keyPair.privateKey, new TextEncoder().encode(asked.challenge))
  const answer = await fetch(`${url}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pubkey, challenge: asked.challenge, signature: base58(new Uint8Array(signed)) }),
  })
  const { token, error } = (await answer.json()) as { token?: string; error?: string }
  if (!answer.ok || !token) throw new Error(`The rollup turned the login down: ${error ?? answer.status}`)
  return token
}

/** Where to send each key's moves on the private rollup at `url`: one login per key, kept for the session. */
export function privateSender(url: string): (key: Keypair) => Promise<Rpc> {
  const tokens = new Map<string, Promise<Rpc>>()
  return key => {
    const id = key.publicKey.toBase58()
    let found = tokens.get(id)
    if (!found) {
      found = login(url, key).then(token => new Rpc(`${url}${url.includes('?') ? '&' : '?'}token=${token}`, 'processed'))
      found.catch(() => tokens.delete(id))
      tokens.set(id, found)
    }
    return found
  }
}
