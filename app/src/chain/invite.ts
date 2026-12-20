/**
 * A link to one duel. For a friend it also carries a key, without which nobody can accept. All of it
 * travels in the part of an address that browsers don't send anywhere.
 */
export interface Invite {
  duel: string
  /** The secret half of the key, as hexadecimal text. '' when anyone may accept. */
  secret: string
}

export const inviteLink = (page: string, { duel, secret }: Invite) => `${page.split('#')[0]}#${duel}${secret && `.${secret}`}`

export function readInvite(link: string): Invite | undefined {
  const [, duel, secret = ''] = /#([1-9A-HJ-NP-Za-km-z]{32,44})(?:\.([0-9a-f]{64}))?$/.exec(link) ?? []
  return duel ? { duel, secret } : undefined
}
