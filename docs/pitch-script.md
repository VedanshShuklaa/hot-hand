# Hot Hand: pitch script

A pitch in your own voice over the deck at https://claude.ai/artifact/NFDimKt6k5CAoSNSs4cRra: 313 words, about 1:36 at a brisk 200 words a minute. Time it once out loud. Each slide's speaker notes hold its line.

Change slides on the first word of each line. The devil stays on the slides: his art and his three speech bubbles.

| Slide | Say | Seconds |
| --- | --- | --- |
| Cover | Hot Hand is a card duel on a live coin price, played for a real bet in SOL. | 5 |
| Everyone trades alone | Markets are the biggest game on earth, and everyone plays them alone, staring at a chart. | 5 |
| Two players, one live coin | Hot Hand turns trading into a duel. Two players pick a coin and lock the same bet in SOL. Each gets a hundred dollars of play money, and after four rounds the richer one takes both bets. | 11 |
| A card every ten seconds | Every ten seconds both players lock a card face down: Buy, Sell or Short. At the bell they flip together and fill at the same oracle price, so nobody peeks and nobody gets a better price. | 11 |
| Devil 2x doubles everything | Between rounds, the devil offers his own card, Devil 2x. Play it and you go all in, so your coin moves twice as far until the next bell. It costs a dollar to sign and three percent interest. | 12 |
| The fine print | The bets stay on Solana, held by the Hot Hand program. Only the match moves to a MagicBlock Ephemeral Rollup. Every card there is a transaction, signed by a session key in the browser, so your wallet pops up just once. MagicBlock's oracle sets the prices and its VRF deals the cards. When the match ends, one Magic Action brings the table back to Solana and pays the winner. | 21 |
| Face down, in public | Everything on the rollup is public, so how does a card stay face down? Your browser sends only its SHA-256 hash, mixed with a secret salt, so nobody can work the card out by hashing every option. Once both players have locked, each browser sends its card and salt, and the program hashes them again. If they don't match the lock, the card is refused. | 20 |
| Live on devnet | It's live on devnet. In one test match the rollup ran four hundred and sixty-four transactions, and the payout landed seven seconds after the end, without either player signing. | 9 |
| Your move | Let's play one for real. | 2 |

If you run long, drop "MagicBlock's oracle sets the prices and its VRF deals the cards." The slide still says it.

If someone asks what stops a player from never showing their card once they have seen the rival's: a lock that is never shown burns two cards.

## Where the numbers come from

The proof slide quotes the 0.05 SOL test match that `pnpm duel:devnet` played on Solana devnet on 2026-12-21, against program [HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U](https://explorer.solana.com/address/HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U?cluster=devnet).

- 464: the match table [67wpvM9X…4JJC](https://explorer.solana.com/address/67wpvM9XYJmxcC8UVxjFhMdWPecj84FtmKSc8NBT4JJC?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app) received 481 rollup transactions in the 182 seconds between the accept and the payout, and 464 of them succeeded. Most of the 17 failures were retries of the closing call.
- 0.1 s: cards locked in about 100 ms on the devnet rollup.
- 7 s: the [payout transaction](https://explorer.solana.com/tx/2SPkoFpcbarTMMZrb3mv5zYPLvfLfs78if8eNjBQ7cuNXCey4rq1AbcBjofD6SH9cyhsUaAW6GLnBRzyBKknGLe?cluster=devnet) landed 7 seconds after the match ended. Its only signer and fee payer is MagicBlock's validator MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57; neither player signed it. Its logs run the delegation program's undelegation, then Hot Hand's `Settle`, which moved the duel account's 0.1 SOL pot to the winner.
- The hash and salt on the "Face down, in public." slide are an example: the real SHA-256 of a Buy lock on the test match's table, with a made-up salt.
