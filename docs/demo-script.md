# Hot Hand: demo script

Two and a half minutes after editing: one real match on Solana devnet for a real bet of 0.1 SOL a side, played from the title screen to the payout, then the payout transaction in Solana Explorer. You narrate it in your own voice, as the player. This follows the pitch in [pitch-script.md](pitch-script.md).

## Before you record

- Open https://hot-hand-rust.vercel.app in a private window and check the title screen loads. Every push to main redeploys it, so don't push while you record.
- Two players, two wallets. Window A is you, and it is the one you record. Window B is your friend, best a real person on another machine, or a second browser profile with its own wallet extension. A real opponent makes the bell flips worth watching.
- Both wallets on Solana devnet, each holding at least 0.15 SOL: the 0.1 bet plus rent and fees. Your friend's side puts down 0.015 SOL of storage when accepting. Use https://faucet.solana.com or send from a funded devnet wallet.
- Bet slip settings: Coin SOL, Bet 0.1 SOL, Against "A friend". The pot is then 0.2 SOL, the same number as on the deck.
- Play one practice match first, so the hand and the draft aren't new on camera.
- Screen: 1920 by 1080, browser zoom 100%, bookmarks bar hidden, notifications off, the wallet extension pinned so its window opens in shot. Record the whole screen, so the wallet popup is in the take.
- Record Window B as well, or at least its accept, so you can cut to it.

## The run

Video time is after editing. Real time is roughly how long each part takes live, so you know what to speed up.

| Video | Real | Do | Voice-over |
| --- | --- | --- | --- |
| 0:00 | 5 s | Window A on the title screen. Cursor still. | "I'm playing a friend for real SOL, on devnet." |
| 0:06 | 30 s, play at 2x | Click "Play for a bet". Pick your wallet under "Which wallet?" and approve the connection. On the bet slip choose SOL, 0.1 SOL and "A friend", then "Lock the bet", and approve in the wallet. | "I pick a coin and a stake: a tenth of a SOL, on SOL. My wallet signs once, and the bet goes into the program on Solana." |
| 0:20 | 40 s, play at 2.5x | "Waiting for your friend": click "Copy link" and send it. Cut to Window B: it opens the link, reads "A friend bets 0.1 SOL on SOL.", clicks "Lock the same bet" and approves. Cut back to A. | "I send my friend the link. They match the bet, so both bets are locked on Solana, and the table moves to MagicBlock's private rollup." |
| 0:36 | 5 s | "Getting the SOL price", then round 1 is dealt. | Nothing. Let the deal play. |
| 0:40 | 40 s, full speed, trim dead air | Round 1. The hint reads "Think SOL goes up? Lock Buy." Lock Buy, or whatever you believe. Your friend's card waits face down. At the bell both cards flip and fill, and the line rides: gain in green, loss in red. Play your other cards on the next turns. | "Every ten seconds we each lock a card. I lock Buy, and my friend can't see it: it sits in a private account on MagicBlock's private rollup that only my browser can read. (Bell.) Both cards flip and fill at the same oracle price. The coin runs three hundred times faster than the real one." |
| 1:10 | 15 s | The draft: "Pick one card for round 2." The devil holds up two specials and his own Devil 2x. Pick Devil 2x. | "Between rounds the devil offers three cards: two specials and his own, Devil 2x. I take his." |
| 1:20 | 2 min, play at 4x, back to 1x for the last bell | Rounds 2 to 4. Play Devil 2x on a turn you believe in. Let the speed hints show ("SOL now moves 400 times faster."). Put a small "4x" in a corner while it runs fast. | "In round two I play it and go all in, so my coin moves twice as far until the next bell. Each round the coin runs faster: four hundred times, then five hundred, then six hundred. Last bell." |
| 1:50 | 15 s | The end: "You win!" or "You lose". "Solana is paying out now." The pot flies, "+0.2 SOL", then "Paid out on Solana in N seconds." | If you win: "I win. The table goes back to Solana, and the pot lands in my wallet by itself, N seconds later." If you lose: "My friend takes this one. The table goes back to Solana, and the pot lands in their wallet by itself, N seconds later." |
| 2:05 | 40 s, cut tight | Click "See your wallet on Solana". The payout is the newest transaction in the history; open it. Zoom in on three things: the first account row, marked fee payer and signer, is MTEWGuqx…3xzo, MagicBlock's private rollup validator; the program logs show "Instruction: ProcessUndelegation" and then "Instruction: Settle"; the balance changes show the duel account down about 0.2 SOL and the winner up about 0.2 SOL. | "Here's the payout on Solana Explorer. Its only signer is MagicBlock's private rollup validator. It brings the table back from the rollup and runs Settle, which moves point two SOL from the duel into the winner's wallet." |

The payout shows up in both players' histories, because both wallets are accounts in it, so "See your wallet on Solana" leads to it whether you win or lose. The validator's full address is MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo. Explorer shows the payout as a V1 transaction; that is normal.

## More proof, if you have the seconds

- The bet itself: the first account of the `Settle` instruction is the duel account. Its history is three transactions on Solana: your bet, your friend's bet and the payout. The waiting screen's "See your bet on Solana" link opens the same page.
- The match itself is private: it ran on MagicBlock's private rollup, where each locked card sat in an account only that player's browser could read. That is why there is no public page listing its cards.
- The program: https://explorer.solana.com/address/HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U?cluster=devnet

## If something goes wrong

- The payout hasn't landed after about 30 seconds: the end screen offers "Pay out now". Anyone can call settle, and the program still pays whoever the match says won. Press it and sign. The receipt then shows your wallet as the signer, so change the last voice-over to "I settled it myself. Anyone can, and the program still decides who gets paid."
- Your friend never accepts: "Take the bet back" cancels the bet and returns it.
- The wallet popup opens off screen: pin the extension and record the whole screen, not the tab.

## Editing

- Speed: 2x to 2.5x for wallets and waiting, full speed for round 1 and the draft, 4x for rounds 2 to 4 with the last bell at full speed, full speed for the payout and the explorer.
- Keep the game's sound under the voice and cut on the bells.
- In the explorer, crop in on the rows instead of scrolling around the page.
