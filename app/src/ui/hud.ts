/** The page on top of the drawing: lettering that changes, and real buttons for everything you can press. */
import './style.css'
import type { Box, Layout } from '../stage/layout'
import { Ticker } from './ticker'

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}

export interface Button { label: string; press: () => void }
/** A few options, one of which is chosen. */
export interface Choice { label: string; options: readonly string[]; chosen: number; choose: (i: number) => void }
/** A list of things with something to do about each, such as duels you could accept. */
export interface List { title: string; rows: { text: string; button: Button }[] }
/** A few words with buttons under them, over whatever is on screen. */
export interface Sheet {
  big: string
  small?: string
  /** Like a betting slip: a line of options for each choice. */
  slip?: Choice[]
  lists?: List[]
  /** The first one stands out. */
  buttons?: Button[]
  /** Something to look at on another page. */
  link?: { label: string; href: string }
  /** On the title screen it sits beside the devil. */
  front?: boolean
}

export interface HitState { box: Box; label: string; on: boolean; seen: boolean }

/** A button lying over something drawn. */
export class Hit {
  readonly button = make('button', 'hit')
  private last = ''
  constructor(parent: HTMLElement, press: () => void, point: (x: number, y: number) => void, leave: () => void) {
    const b = this.button
    b.type = 'button'
    b.hidden = true
    b.addEventListener('click', press)
    b.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') { const r = b.getBoundingClientRect(); point((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1) } })
    b.addEventListener('pointerleave', leave)
    b.addEventListener('focus', () => { if (b.matches(':focus-visible')) point(0, 0) })
    b.addEventListener('blur', leave)
    parent.append(b)
  }
  set({ box, label, on, seen }: HitState) {
    const now = [box.x, box.y, box.w, box.h, label, on, seen].join()
    if (now === this.last) return
    this.last = now
    const b = this.button
    b.hidden = !seen
    Object.assign(b.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` })
    b.setAttribute('aria-label', label)
    b.setAttribute('aria-disabled', String(!on))
  }
}

export class Hud {
  readonly root = make('div')
  /** Opens the settings: sound, and how the price panel draws. */
  private gear = make('button', 'gear', 'Settings')
  private panel = make('div', 'settings')
  readonly ticker = new Ticker()
  private title = make('header', 'title at')
  private round = make('p')
  private purses = ['you', 'rival'].map(name => {
    const box = make('section', `purse ${name} at`), money = make('b'), split = make('span', 'split')
    box.append(make('span', 'who', name === 'you' ? 'You' : 'Rival'), money, split)
    return { box, money, split }
  })
  private hintLine = make('p', 'hint at')
  /** The words of the hint, in a comic caption box. */
  private hintText = make('span')
  private sheet = make('div', 'sheet')
  private big = make('p', 'big')
  private small = make('p')
  private link = make('a', 'link')
  private slip = make('div', 'slip')
  private lists = make('div', 'lists')
  private row = make('div', 'row')
  private said = make('p', 'said')
  /** Locks Stay: nothing is played, and the card on fire burns. */
  readonly stay = make('button', 'press second stay at', 'Stay')
  private text = new Map<Element, string>()

  constructor(parent: HTMLElement) {
    this.root.id = 'game'
    this.title.append(make('h1', '', 'Hot Hand'), this.round, this.gear, this.panel)
    Object.assign(this.link, { target: '_blank', rel: 'noopener' })
    this.gear.type = 'button'
    this.gear.setAttribute('aria-expanded', 'false')
    this.panel.hidden = true
    this.panel.setAttribute('role', 'group')
    this.panel.setAttribute('aria-label', 'Settings')
    this.gear.addEventListener('click', () => this.openSettings(this.panel.hidden === true))
    // A press anywhere else, or Escape, puts the settings away.
    // That press only closes them: it must not also play a card.
    let swallow = false
    this.root.addEventListener('pointerdown', e => {
      const target = (e as PointerEvent).target as Node | null
      swallow = !this.panel.hidden && !!target && !this.panel.contains(target) && !this.gear.contains(target)
      if (swallow) this.openSettings(false)
    })
    this.root.addEventListener('click', e => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault() } }, true)
    globalThis.addEventListener?.('keydown', e => { if ((e as KeyboardEvent).key === 'Escape' && !this.panel.hidden) { this.openSettings(false); this.gear.focus() } })
    this.stay.type = 'button'
    this.stay.hidden = true
    this.stay.setAttribute('aria-label', 'Stay: play nothing, and the card on fire burns')
    this.said.setAttribute('role', 'status')
    this.sheet.append(this.big, this.small, this.slip, this.lists, this.row, this.link)
    this.hintLine.append(this.hintText)
    this.root.append(this.title, this.purses[1].box, this.purses[0].box, this.hintLine, this.stay, this.ticker.root, this.sheet, this.said)
    parent.append(this.root)
  }

  /** Only touches the page when the words really change. */
  private write(e: Element, text: string) {
    if (this.text.get(e) === text) return
    this.text.set(e, text)
    e.textContent = text
  }

  place(l: Layout) {
    this.root.style.setProperty('--s', l.s.toFixed(4))
    this.root.classList.toggle('wide', l.wide)
    const boxes: [HTMLElement, Box][] = [[this.title, l.title], [this.purses[0].box, l.myMoney], [this.purses[1].box, l.rivalMoney], [this.hintLine, l.hint], [this.stay, l.stay]]
    for (const [e, b] of boxes) Object.assign(e.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` })
    this.ticker.place(l.ticker)
    this.ticker.redraw()
    // On a phone it fits into the place of your cards, so your money above them stays in view.
    this.sheet.style.paddingBottom = `${l.wide ? l.h * 0.07 : 13 * l.s}px`
  }

  setRound(text: string) { this.write(this.round, text) }
  setPurse(side: number, money: string, split: string) { this.write(this.purses[side].money, money); this.write(this.purses[side].split, split) }
  showStay(on: boolean) { this.stay.hidden = !on }
  setHint(text: string, urgent = false) { this.write(this.hintText, text); this.hintLine.classList.toggle('urgent', urgent) }
  /** 1 while a purse grows, -1 while it shrinks, 0 while it holds still. */
  setTrend(side: number, trend: -1 | 0 | 1) {
    const box = this.purses[side].box
    box.classList.toggle('up', trend > 0)
    box.classList.toggle('down', trend < 0)
  }
  /** Tells screen readers about something that only shows as a picture. */
  say(text: string) { this.write(this.said, text) }
  showPlaying(on: boolean) {
    if (!on) { this.showStay(false); this.openSettings(false) }
    for (const e of [this.purses[0].box, this.purses[1].box, this.hintLine, this.title, this.ticker.root]) e.hidden = !on
  }
  openSettings(open: boolean) {
    this.panel.hidden = !open
    this.gear.setAttribute('aria-expanded', String(open))
  }
  /** Fills the settings with a line of options for each choice. It can change while open. */
  setSettings(choices: Choice[]) {
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key
    this.panel.replaceChildren(...choices.map(c => this.choice(c)))
    if (focused) this.panel.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus()
  }
  private choice({ label, options, chosen, choose }: Choice) {
    const group = make('div', 'choice'), chips = make('div', 'chips')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', label)
    chips.append(...options.map((option, i) => {
      const chip = make('button', 'chip', option)
      chip.type = 'button'
      chip.dataset.key = `${label} ${option}`
      chip.setAttribute('aria-pressed', String(i === chosen))
      chip.addEventListener('click', () => choose(i))
      return chip
    }))
    group.append(make('span', 'label', label), chips)
    return group
  }
  showSheet(sheet: Sheet | null) {
    this.sheet.hidden = !sheet
    if (!sheet) return
    const { big, small = '', slip = [], lists = [], buttons = [], link, front = false } = sheet
    // The sheet is made again, so the keyboard has to find its place again too.
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key
    this.sheet.classList.toggle('front', front)
    this.sheet.classList.toggle('long', slip.length + lists.length > 0)
    this.write(this.big, big)
    this.write(this.small, small)
    this.small.hidden = !small
    const button = (b: Button, className: string, key: string) => {
      const e = make('button', className, b.label)
      e.type = 'button'
      e.dataset.key = key
      e.addEventListener('click', () => b.press())
      return e
    }
    this.slip.hidden = !slip.length
    this.slip.replaceChildren(...slip.map(c => this.choice(c)))
    this.lists.hidden = !lists.length
    this.lists.replaceChildren(...lists.map(({ title, rows }) => {
      const box = make('section', 'list'), items = make('ul')
      items.append(...rows.map(({ text, button: b }, i) => { const item = make('li'); item.append(make('span', '', text), button(b, 'small', `${title} ${i} ${b.label}`)); return item }))
      box.append(make('h2', '', title), items)
      return box
    }))
    this.row.replaceChildren(...buttons.map((b, i) => button(b, i ? 'press second' : 'press', `button ${b.label}`)))
    this.link.hidden = !link
    if (link) { this.write(this.link, link.label); this.link.href = link.href }
    if (focused) this.sheet.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus()
  }
}
