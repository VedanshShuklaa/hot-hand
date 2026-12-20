/** Every sound is made here from tones and noise, so there are no audio files to load. */

interface Tone { f: number; to?: number; at?: number; len: number; gain: number; type?: OscillatorType; attack?: number }
interface Hiss { at?: number; len: number; gain: number; from: number; to?: number; q?: number; type?: BiquadFilterType; attack?: number }

/** A slow walk in A minor. Each number is semitones above low A, one per beat. */
const WALK = [0, 3, 5, 6, 7, 6, 5, 3, 0, 3, 7, 10, 8, 7, 5, 4, 5, 8, 12, 11, 10, 8, 7, 5, 4, 8, 11, 8, 7, 4, 2, -1]
const BEAT = 60 / 104

export class Sound {
  private ctx: AudioContext | null = null
  private out!: GainNode
  private band!: GainNode
  private noise!: AudioBuffer
  private beatAt = 0
  private beatN = 0
  private timer = 0
  muted = false

  constructor() { try { this.muted = localStorage.getItem('hot-hand-sound') === 'off' } catch { /* storage can be blocked */ } }

  /** Browsers only allow sound after a tap, so call this from one. */
  wake() {
    if (this.ctx) return void this.ctx.resume()
    const ctx = (this.ctx = new AudioContext()), squash = ctx.createDynamicsCompressor()
    this.out = ctx.createGain()
    this.out.gain.value = this.muted ? 0 : 0.8
    this.band = ctx.createGain()
    this.band.gain.value = 0.17
    this.band.connect(this.out)
    // Only the loudest moments get held down, so the band doesn't duck every time a card lands.
    Object.entries({ threshold: -12, knee: 10, ratio: 10, attack: 0.003, release: 0.15 }).forEach(([k, v]) => { squash[k as 'ratio'].value = v })
    this.out.connect(squash).connect(ctx.destination)
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }

  toggle() {
    this.muted = !this.muted
    try { localStorage.setItem('hot-hand-sound', this.muted ? 'off' : 'on') } catch { /* storage can be blocked */ }
    if (this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.02)
    return !this.muted
  }

  private tone({ f, to = f, at = 0, len, gain, type = 'sine', attack = 0.004 }: Tone, into?: AudioNode) {
    const { ctx } = this
    if (!ctx) return
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(f, t)
    o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + len)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + len)
    o.connect(g).connect(into ?? this.out)
    o.start(t)
    o.stop(t + len + 0.02)
  }
  private hiss({ at = 0, len, gain, from, to = from, q = 1, type = 'bandpass', attack = 0.004 }: Hiss, into?: AudioNode) {
    const { ctx } = this
    if (!ctx) return
    const t = ctx.currentTime + at, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
    s.buffer = this.noise
    f.type = type
    f.Q.value = q
    f.frequency.setValueAtTime(from, t)
    f.frequency.exponentialRampToValueAtTime(to, t + len)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + len)
    s.connect(f).connect(g).connect(into ?? this.out)
    s.start(t, Math.random() * 1.2)
    s.stop(t + len + 0.02)
  }

  // --- Cards and hands
  flick() { this.hiss({ len: 0.06, gain: 1, from: 3200, to: 5200, q: 1.5 }); this.tone({ f: 900, to: 400, len: 0.04, gain: 0.16, type: 'triangle' }) }
  draw() { this.hiss({ len: 0.16, gain: 0.34, from: 600, to: 2600, q: 0.8, attack: 0.08 }) }
  slap(hard: boolean) {
    this.tone({ f: hard ? 150 : 190, to: 46, len: hard ? 0.3 : 0.17, gain: hard ? 1.3 : 1.1 })
    this.hiss({ len: 0.08, gain: hard ? 1.2 : 0.9, from: 2400, to: 500, q: 0.6 })
    this.hiss({ len: 0.025, gain: 0.8, from: 6000, q: 0.5, type: 'highpass' })
  }
  whoosh() { this.hiss({ len: 0.34, gain: 0.45, from: 400, to: 2400, q: 1.2, attack: 0.16 }) }
  slide() { this.hiss({ len: 0.24, gain: 0.3, from: 320, to: 900, q: 0.9, attack: 0.1 }); this.tone({ f: 120, to: 70, at: 0.2, len: 0.12, gain: 0.32 }) }
  coin() { const f = 1500 + Math.random() * 500; this.tone({ f, len: 0.06, gain: 0.2, type: 'triangle' }); this.tone({ f: f * 1.5, at: 0.03, len: 0.16, gain: 0.18, type: 'triangle' }) }
  no() { for (const at of [0, 0.09]) this.tone({ f: 140, to: 110, at, len: 0.07, gain: 0.3, type: 'square' }) }

  // --- Fire and time
  strike() {
    this.hiss({ len: 0.26, gain: 0.85, from: 2800, to: 7000, q: 0.7, attack: 0.02 })
    this.hiss({ at: 0.2, len: 0.5, gain: 0.7, from: 900, to: 260, q: 0.6, attack: 0.05 })
  }
  snap() {
    this.hiss({ len: 0.06, gain: 4.5, from: 2300, q: 2.2, attack: 0.001 })
    this.tone({ f: 1500, to: 620, len: 0.05, gain: 0.75, type: 'triangle', attack: 0.001 })
    this.hiss({ at: 0.012, len: 0.2, gain: 1, from: 1700, q: 1.2 })
  }
  ignite() { this.hiss({ len: 0.4, gain: 1, from: 220, to: 1100, q: 0.7, attack: 0.07 }) }
  burn() {
    this.hiss({ len: 0.9, gain: 0.42, from: 500, to: 1500, q: 0.5, attack: 0.1 })
    for (let i = 0; i < 14; i++) this.hiss({ at: 0.05 + Math.random() * 0.8, len: 0.014, gain: 0.2 + Math.random() * 0.5, from: 2500 + Math.random() * 3500, q: 3, attack: 0.001 })
  }
  bell() { for (const [m, g, len] of [[1, 0.16, 1.1], [2.76, 0.1, 0.8], [5.4, 0.06, 0.5], [1.5, 0.05, 0.9]] as const) this.tone({ f: 620 * m, len, gain: g, attack: 0.002 }) }
  beat(left: number) { const g = 0.54 - left * 0.1; this.tone({ f: 78, to: 42, len: 0.16, gain: g }); this.tone({ f: 70, to: 38, at: 0.17, len: 0.18, gain: g * 0.8 }) }

  // --- The devil and the ending
  laugh() {
    const { ctx } = this
    if (!ctx) return
    for (let i = 0; i < 6; i++) {
      const at = i * 0.125, t = ctx.currentTime + at, pitch = 128 - i * 8, voice = ctx.createOscillator(), g = ctx.createGain()
      voice.type = 'sawtooth'
      voice.frequency.setValueAtTime(pitch * 1.16, t)
      voice.frequency.exponentialRampToValueAtTime(pitch * 0.82, t + 0.1)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.66 - i * 0.06, t + 0.014)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
      voice.connect(g)
      for (const [f, q, a] of [[260, 1.5, 1.4], [720, 5, 5], [1180, 6, 3.2], [2600, 6, 1]] as const) {
        const shape = ctx.createBiquadFilter(), part = ctx.createGain()
        shape.type = 'bandpass'
        shape.frequency.value = f
        shape.Q.value = q
        part.gain.value = a
        g.connect(shape).connect(part).connect(this.out)
      }
      voice.start(t)
      voice.stop(t + 0.12)
      this.hiss({ at, len: 0.05, gain: 0.3, from: 1300, q: 1 })
    }
  }
  win() { [0, 4, 7, 12, 7, 12].forEach((n, i) => { const at = [0, 0.11, 0.22, 0.34, 0.52, 0.63][i], f = 330 * 2 ** (n / 12), len = i === 5 ? 0.8 : 0.2; this.tone({ f, at, len, gain: 0.28, type: 'sawtooth' }); this.tone({ f: f * 2, at, len, gain: 0.13, type: 'triangle' }) }) }
  lose() { [0, -1, -2, -3].forEach((n, i) => this.tone({ f: 196 * 2 ** (n / 12), to: 196 * 2 ** ((n - (i === 3 ? 2 : 0)) / 12), at: i * 0.24, len: i === 3 ? 0.8 : 0.22, gain: 0.27, type: 'sawtooth', attack: 0.02 })) }

  // --- The band: walking bass, brushes, and fingers snapping on two and four
  play() {
    if (!this.ctx || this.timer) return
    this.beatAt = this.ctx.currentTime + 0.1
    this.beatN = 0
    this.timer = window.setInterval(() => this.ahead(), 90)
  }
  stop() { clearInterval(this.timer); this.timer = 0 }
  private ahead() {
    const { ctx, band } = this
    if (!ctx || document.hidden) { if (ctx) this.beatAt = Math.max(this.beatAt, ctx.currentTime + 0.1); return }
    while (this.beatAt < ctx.currentTime + 0.3) {
      const at = Math.max(0, this.beatAt - ctx.currentTime), n = this.beatN++, f = 55 * 2 ** (WALK[n % WALK.length] / 12)
      this.tone({ f, to: f * 0.995, at, len: BEAT * 0.95, gain: 0.5, type: 'triangle', attack: 0.008 }, band)
      this.tone({ f: f * 2, at, len: 0.12, gain: 0.12, attack: 0.003 }, band)
      this.hiss({ at: at + BEAT * 0.66, len: 0.05, gain: 0.05, from: 8000, type: 'highpass' }, band)
      this.hiss({ at, len: 0.07, gain: 0.04, from: 6500, type: 'highpass' }, band)
      if (n % 2) { this.hiss({ at, len: 0.02, gain: 0.34, from: 2100, q: 2.4, attack: 0.001 }, band); this.hiss({ at: at + 0.01, len: 0.09, gain: 0.05, from: 1600, q: 1 }, band) }
      this.beatAt += BEAT
    }
  }
}
