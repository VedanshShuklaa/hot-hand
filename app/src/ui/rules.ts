/**
 * How to play: a few pages over the title screen. The words take their numbers from the rules, and the cards are
 * drawn by the same code as the cards on the table, so the pages say what the game does.
 */
import { drawCard } from '../art/cards'
import { Card, RULES } from '../rules'
import { NAMES, TITLES, dollars } from './words'

/** A card on a page, with more than the card itself has room to say. */
interface Shown { card: Card; text: string }
interface RulePage { title: string; points: string[]; cards?: Shown[] }

const size = dollars(RULES.size), boost = RULES.boost

export const PAGES: readonly RulePage[] = [
  {
    title: 'How it works',
    points: [
      'Two players lock the same bet in SOL, or play a free practice match.',
      `You both start with ${dollars(RULES.start)} of play money. After ${RULES.rounds} rounds, whoever has more, cash and coin together, takes both bets.`,
      `Pick a coin, or let the game draw one. Its price is real, but it moves ${boost[0]} times as far in round one, up to ${boost.at(-1)} times in the last round.`,
      `Every ${RULES.turnSecs} seconds you both lock one card, face down. At the bell both cards turn over and fill at the same price.`,
      `A round is ${RULES.turns} bells with cards, then ${RULES.turnSecs} more seconds with no card while your money rides the line.`,
    ],
  },
  {
    title: 'Your cards',
    points: [
      'In round one you both get Sell, Buy and Short. Later rounds bring Buy and Sell again, plus the card you pick.',
      'The card on the left is on fire. Let a bell pass without playing a card, and it burns.',
      'Cards still in your hand when the round ends burn too.',
    ],
    cards: [
      { card: Card.Buy, text: `Puts ${size} of your cash into the coin, or all your cash if you have less.` },
      { card: Card.Sell, text: `Takes ${size} out of the coin, or all of it if you hold less.` },
      { card: Card.Short, text: `Bets ${size} that the coin falls. It gains when the coin falls, loses when it rises, and closes when the round ends.` },
      { card: Card.Stay, text: "Not a card in your hand: lock it at any bell to pass. Your rival can't tell, and your card on fire burns." },
    ],
  },
  {
    title: 'Special cards',
    points: [
      'Before every round after the first, the devil offers you both the same three cards: two specials and his own.',
      'You each pick one in secret, and the picks turn over together.',
      "Both hands are face up all game. You see your rival's cards, just not the one they locked.",
    ],
    cards: [
      { card: Card.AllIn, text: 'Puts all your cash into the coin.' },
      { card: Card.CashOut, text: 'Takes everything out of the coin.' },
      { card: Card.Steal, text: 'Takes the card you name from your rival. You can play it from the next bell. It misses if they play that card at the same bell.' },
      { card: Card.Shield, text: "Your coin can't lose value until the next bell." },
    ],
  },
  {
    title: "The devil's card",
    points: [
      `Picking it costs ${dollars(RULES.fee)}, whether you play it or not.`,
      `Playing it puts all your cash in, and until the next bell your coin moves ${RULES.leverage === 2 ? 'twice' : `${RULES.leverage} times`} as far, up or down. It also adds ${RULES.interest}% of the coin you hold to what you owe.`,
      'If the doubled coin halves before the next bell, it is wiped out.',
    ],
    cards: [
      { card: Card.Devil, text: 'A big swing, for a price. It can be stolen, and whoever plays it pays the interest.' },
      { card: Card.Debt, text: "Takes your Buy's place the round after you pick the devil's card. It can't be played. When it burns, you pay what you owe." },
    ],
  },
  {
    title: 'Winning',
    points: [
      `After round ${RULES.rounds}, the richer player takes both bets. An exact tie gives both bets back.`,
      'If anyone is worth less than a cent, the match ends at once and the richer player wins.',
      `If no price comes for ${RULES.voidSecs} seconds, the match is called off and both bets go back.`,
      'The bets wait in the game on Solana. The match runs on a MagicBlock Ephemeral Rollup, and the winner is paid on Solana by itself.',
    ],
  },
]

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}

/** The pages, one at a time, with Back and Next. Escape or a click outside closes them. */
export class RulesView {
  private root = make('div', 'rules')
  private heading = make('h2')
  private count = make('span', 'count')
  private body = make('div', 'body')
  private back = make('button', 'press second', 'Back')
  private next = make('button', 'press', 'Next')
  private dots = make('div', 'dots')
  private page = 0
  private built = new Map<number, HTMLElement>()
  /** What had the keyboard before the pages opened, so it gets it back. */
  private before: HTMLElement | null = null

  constructor(parent: HTMLElement) {
    const panel = make('section', 'panel'), head = make('header'), foot = make('footer'), close = make('button', 'close', '×')
    for (const b of [this.back, this.next, close]) b.type = 'button'
    close.setAttribute('aria-label', 'Close')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-label', 'How to play')
    head.append(this.heading, this.count, close)
    foot.append(this.back, this.dots, this.next)
    this.dots.append(...PAGES.map(() => make('i')))
    panel.append(head, this.body, foot)
    this.root.append(panel)
    this.root.hidden = true
    close.addEventListener('click', () => this.close())
    this.back.addEventListener('click', () => this.go(this.page - 1))
    this.next.addEventListener('click', () => (this.page === PAGES.length - 1 ? this.close() : this.go(this.page + 1)))
    this.root.addEventListener('click', e => { if (e.target === this.root) this.close() })
    this.root.addEventListener('keydown', e => {
      if (e.key === 'Escape') this.close()
      else if (e.key === 'ArrowRight') this.go(this.page + 1)
      else if (e.key === 'ArrowLeft') this.go(this.page - 1)
    })
    parent.append(this.root)
  }

  open() {
    this.before = document.activeElement as HTMLElement | null
    this.root.hidden = false
    this.go(0)
    this.next.focus()
  }

  close() {
    this.root.hidden = true
    this.before?.focus()
  }

  private go(i: number) {
    if (i < 0 || i >= PAGES.length) return
    this.page = i
    this.heading.textContent = PAGES[i].title
    this.count.textContent = `${i + 1} of ${PAGES.length}`
    this.body.replaceChildren(this.build(i))
    this.body.scrollTop = 0
    this.back.disabled = i === 0
    this.next.textContent = i === PAGES.length - 1 ? 'Got it' : 'Next'
    ;[...this.dots.children].forEach((dot, j) => dot.classList.toggle('on', j === i))
  }

  /** A page is made the first time it is shown. */
  private build(i: number) {
    const made = this.built.get(i)
    if (made) return made
    const { points, cards = [] } = PAGES[i], page = make('div'), list = make('ul', 'points'), grid = make('div', 'cards')
    list.append(...points.map(p => make('li', '', p)))
    // Sharp on any screen: drawn at the screen's own pixels and shown smaller.
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    grid.append(...cards.map(({ card, text }) => {
      const item = make('div', 'card'), words = make('p'), name = TITLES[card] ?? NAMES[card], art = drawCard(card, 150 * ratio, 207 * ratio)
      art.setAttribute('role', 'img')
      art.setAttribute('aria-label', `The ${name} card`)
      words.append(make('b', '', name), make('span', '', text))
      item.append(art, words)
      return item
    }))
    page.append(list)
    if (cards.length) page.append(grid)
    this.built.set(i, page)
    return page
  }
}
