/** Enough of a browser for the drawing code to run in a test. Import this before anything that draws. */

/** Takes every call and does nothing, apart from what it is given. */
const hollow = (known: object = {}) => new Proxy(known, { get: (o, key) => (key in o ? Reflect.get(o, key) : () => {}) })

export class FakeElement {
  hidden = false
  className = ''
  textContent = ''
  width = 0
  height = 0
  children: FakeElement[] = []
  style = { setProperty() {} }
  classList = { toggle() {} }
  private heard: Record<string, (event: object) => void> = {}
  private named: Record<string, string> = {}
  append(...more: FakeElement[]) { this.children.push(...more) }
  addEventListener(kind: string, hear: (event: object) => void) { this.heard[kind] = hear }
  setAttribute(name: string, value: string) { this.named[name] = value }
  getAttribute(name: string) { return this.named[name] }
  matches() { return false }
  getContext(kind: string) {
    if (kind !== '2d') return null
    const pen = { font: '10px', measureText: (text: string) => ({ width: text.length * parseFloat(/[\d.e-]+(?=px)/.exec(pen.font)![0]) * 0.5 }), createRadialGradient: () => hollow(), createLinearGradient: () => hollow() }
    return hollow(pen)
  }
  press() { this.heard.click?.({}) }
}

Object.assign(globalThis, {
  document: { body: new FakeElement(), hidden: false, createElement: () => new FakeElement() },
  Path2D: class { constructor() { return hollow() } },
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  /** A browser only writes it down. A test should fail. */
  reportError(e: unknown) { throw e },
})
