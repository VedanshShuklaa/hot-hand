# Hot Hand: design brief for critique

Hot Hand is a two-player card duel played on a live crypto price, for a real bet. It is being built for MagicBlock's Solana Blitz v11 hackathon (theme: "Play the Market: Entertainment Finance"), which ends around 22 December 2026. The aims are a game anyone understands in seconds, a flashy demo, real use of MagicBlock, and as much skill as possible in a short match. Please critique the design: what is unclear, unfair, boring, exploitable or too luck-driven, and what you would change. A list of ideas already tried and rejected is at the end.

## The match in one paragraph

Two players each lock the same bet in SOL and agree on a coin (SOL, BTC, ETH, XRP or BNB), or let the game draw one at random. Inside the match each starts with $100 of play money. Over four rounds they play cards that buy, sell or bet against the coin. Every ten seconds both lock one card face down; at the bell both turn over and fill at the same price. After four rounds whoever has more money takes both bets. The play money only decides the winner.

## Money and the coin

- Each player starts with $100 cash and no coin. A player's worth is cash, plus the value of the coin they hold, plus the value of any open bet on a fall.
- The coin in the match follows the real price but moves much faster: 300 times as far as the real price in round one, then 400, 500 and 600 times in rounds two to four. Without this a $50 position would move by cents (SOL moves about 0.035% in 30 seconds). The boost is measured from the price when each round begins, and the coin's value can't fall below 1% of where the round started.
- Trades fill at the first oracle price published at or after the bell, which nobody could know when they chose.

## Time

- A round has three bells with cards, ten seconds apart, then a last ten-second ride with no card, then the round ends.
- The first bell of a round rings about two seconds after both players have locked (at most ten seconds).
- Locking closes one second before each bell.
- Between rounds there is a short pick (below). A whole match takes about three minutes.

## Cards and hands

Both players can see each other's hands at all times, but not which card the other has locked.

- **Round one** gives both players the same hand: Sell, Buy, Short.
- **Rounds two to four:** each player gets Buy and Sell again, in a random order, plus one card they pick (below).
- **The card on the left is on fire.** If you don't play a card at a bell, the card on fire burns and is gone. Played cards leave your hand. Cards still in hand when the round ends burn.
- **Stay** is never dealt. In any turn either player may lock Stay instead of a card. It looks like any other lock to the rival, plays nothing, and the card on fire burns. So a hand is never dead: there is always a legal move, and passing always costs something.
- A card that is locked but never revealed costs two cards (this stops a player from waiting to see the rival's card and then backing out).

### The cards

| Card | What it does |
|---|---|
| Buy | Puts $50 of cash into the coin (or all your cash, if less) |
| Sell | Takes $50 out of the coin (or all of it, if less) |
| Stay (not a card) | Nothing; the card on fire burns |
| All in | Puts all your cash into the coin |
| Cash out | Takes everything out of the coin |
| Short | Bets $50 of cash that the coin falls. It gains when the coin falls and loses when it rises, and it closes when the round ends |
| Steal | Takes a card you name from the rival's hand. You can use it from the next bell. It misses if the rival plays that card at the same bell. Debt can't be stolen |
| Shield | Your coin can't lose value until the next bell |
| Devil's card | See below |
| Debt | Can't be played. It burns last, and costs you what you owe the devil |

### The pick between rounds

Before rounds two to four, randomness (MagicBlock VRF) offers both players the same three cards: two special cards drawn from All in, Cash out, Short, Steal and Shield, and always the devil's card. Each player picks one in secret; the picks turn over together. Not picking takes the first card offered. If the randomness doesn't arrive within about six seconds, both get round one's hand (Sell, Buy, Short) and nobody picks.

### The devil's card

- Picking it costs $1 whether or not you play it.
- Playing it puts all your cash into the coin, and for that turn (until the next bell) everything you hold in the coin moves twice as far, up or down. Doubling your coin means borrowing as much again, so playing it also adds 3% of the coin you then hold to what you owe.
- If the doubled coin falls far enough within that turn (the coin halving), it is wiped out.
- The round after you pick it, Debt takes the place of your Buy. When Debt burns it charges what you owe. A deal picked for the last round is paid when the match ends.
- The devil's card can be stolen; whoever plays it pays the interest, and the one who picked it paid the $1.

## How a match ends

- After round four, the player worth more wins both bets. An exact tie is a draw and both bets go back.
- If anyone is worth less than one cent at any moment, the match ends at once (a knockout) and the richer player wins.
- If no price arrives for 60 seconds, the match is called off and both bets go back.

## How it runs on Solana and MagicBlock

- Both bets are held by the program in the duel's account on Solana. When the second player locks their bet, the match table is delegated to a MagicBlock Ephemeral Rollup, where every lock, reveal and bell is a fast transaction (locks confirm in tens of milliseconds).
- A locked card is a salted hash of the table, the bell, the seat, the card and its target. The card itself is revealed only once the rival can't choose any more (after both have locked, or in the last second).
- Prices come from MagicBlock's pricing oracle; the program checks the feed, its freshness and its verified flag.
- Randomness for the picks comes from MagicBlock VRF. A crank rings the bells.
- When the match ends, one Magic Action commits the table, returns it to Solana and pays the winner (or refunds both) in a single step.
- There is also a practice mode against a bot, using the same rules code.

## What bot simulations say (thousands of bot matches on recorded SOL prices)

- Turns where a player has no playable card: 11.6% with the old Hold card; about 5.5% with the current hand (and Stay is always available).
- A bot that matches the rival's position when ahead and goes the other way when behind beats a random player about 56% of the time. A search bot that tries every choice on sampled futures beats it only about 51%.
- About two decisions in three change the win chance by less than 2 points. The likely cause: over ten seconds the price is close to a coin flip, so every card only changes how much risk you carry, and risk only matters late in a lopsided match.
- A player $20 to $45 behind before the last round goes on to win about 12% of the time. The devil's card barely helps as a comeback (about 9.4% against 9.9% without it, in an earlier test). Taking the devil's card every round loses (about 40% against a player who never takes it).
- Knockouts end about 3% of matches, mostly through the devil's card.

## Ideas already tried and rejected

- Trading fees: they hit both players the same and kill momentum.
- Leverage on falls (a devil's card for betting down): this is meant to be a spot market, not futures; Short already covers falls.
- Stay earning a cut of what the rival trades at the same bell: judged annoying.
- Changing the devil's card to last until the round ends, only for a player $5 or more behind, unstealable and without the $1 fee: tested in simulation (comebacks rose from about 12% to 14%) but not wanted.
- Shortening rides where both players hold the same position: saves little time and makes bells uneven.

## Questions for the critique

1. How would you make skill decide more of the result, every turn, without fees or anything that feels like a chore?
2. Is there a moment in the match where a player has nothing meaningful to decide, or knows they can't win anymore? How would you remove it?
3. Is the devil's card worth keeping as it is? What would make it a real, readable gamble?
4. Is any rule hard to understand in a few seconds, or open to abuse?
5. What would make the match more exciting to watch in a two-minute demo video?
