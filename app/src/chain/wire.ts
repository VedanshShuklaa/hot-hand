interface Ear {
  /** Takes an account's new contents and the slot they are from. */
  news(bytes: Uint8Array, slot: number): void
  /** Everything from now on will be heard. What changed before, or while the line was down, was not. */
  begin?(): void
}
interface Account { name: string; ears: Set<Ear>; subscription?: number }

/** How long the first try to connect may take, in milliseconds. Each further try gets twice as long. */
const OPENING = 1500
/** After this long without news the far end is asked for a sign of life, in milliseconds. */
const QUIET = 2000
/** A line that stays silent after that is taken for dead. */
const SILENCE = 2500

/**
 * One WebSocket to the rollup that follows any number of accounts. When the line drops it comes back by itself.
 * An account stays followed when its last listener leaves: a page only ever follows a few, and some
 * rollups number subscriptions by account, so ending an old one would also end the next one.
 */
export class Wire {
  private accounts = new Map<string, Account>()
  private asks = new Map<number, Account>()
  private socket: WebSocket | null = null
  private up = false
  private count = 0
  private tries = 0
  private ended = false
  private timer = 0

  constructor(private url: string, private make = (url: string) => new WebSocket(url)) { this.connect() }

  /** Calls `news` whenever an account changes, until the returned function is called. `begin` is called whenever this starts, so again after the line was cut. */
  watch(name: string, news: Ear['news'], begin?: Ear['begin']): () => void {
    const account = this.accounts.get(name) ?? { name, ears: new Set<Ear>() }, ear = { news, begin }
    if (!this.accounts.has(name)) {
      this.accounts.set(name, account)
      if (this.up) this.follow(account)
    }
    account.ears.add(ear)
    if (account.subscription !== undefined) begin?.()
    return () => void account.ears.delete(ear)
  }

  /** Hangs up for good. */
  end() {
    this.ended = true
    this.restart()
  }

  private connect() {
    let socket: WebSocket
    try { socket = this.make(this.url) } catch { return } // This page isn't allowed to connect anywhere.
    this.socket = socket
    this.timer = setTimeout(() => this.restart(), OPENING * 2 ** this.tries) as unknown as number
    socket.onopen = () => {
      this.up = true
      this.tries = 0
      this.listen()
      for (const account of this.accounts.values()) this.follow(account)
    }
    socket.onmessage = e => { this.listen(); this.hear(JSON.parse(e.data as string)) }
    socket.onclose = () => { if (this.socket === socket) this.restart() }
    socket.onerror = () => socket.close()
  }
  private restart() {
    const old = this.socket
    this.socket = null
    this.up = false
    old?.close()
    this.asks.clear()
    for (const account of this.accounts.values()) account.subscription = undefined
    clearTimeout(this.timer)
    if (this.ended) return
    this.timer = setTimeout(() => this.connect(), 250 * 2 ** this.tries) as unknown as number
    this.tries = Math.min(this.tries + 1, 4)
  }
  /** Starts counting the silence again. */
  private listen() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.say('ping', [])
      this.timer = setTimeout(() => this.restart(), SILENCE) as unknown as number
    }, QUIET) as unknown as number
  }

  private say(method: string, params: unknown[]) {
    const id = ++this.count
    this.socket?.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    return id
  }
  private follow(account: Account) { this.asks.set(this.say('accountSubscribe', [account.name, { encoding: 'base64', commitment: 'processed' }]), account) }

  private hear({ id, result, params }: { id?: number; result?: unknown; params?: { subscription: number; result: { context: { slot: number }; value: { data: [string, string] } } } }) {
    const asked = id !== undefined && this.asks.get(id)
    if (asked) {
      this.asks.delete(id)
      asked.subscription = result as number
      for (const ear of [...asked.ears]) ear.begin?.()
    }
    if (!params) return
    const account = [...this.accounts.values()].find(a => a.subscription === params.subscription)
    if (!account) return
    const { context, value } = params.result, bytes = Uint8Array.from(atob(value.data[0]), c => c.charCodeAt(0))
    for (const ear of [...account.ears]) ear.news(bytes, context.slot)
  }
}
