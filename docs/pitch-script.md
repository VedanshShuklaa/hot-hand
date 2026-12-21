# Hot Hand: pitch script

A pitch in your own voice over the deck at https://claude.ai/artifact/NFDimKt6k5CAoSNSs4cRra: 316 words, about 1:35 at a brisk 200 words a minute. Time it once out loud. Each slide's speaker notes hold its line.

Change slides on the first word of each line. The devil stays on the slides: his art and his three speech bubbles.

| Slide | Say | Seconds |
| --- | --- | --- |
| Cover | Hot Hand is a card duel on a live coin price, played for a real bet in SOL. | 5 |
| Everyone trades alone | Markets are the biggest game on earth, and everyone plays them alone, staring at a chart. | 5 |
| Two players, one live coin | Hot Hand turns trading into a duel. Two players pick a coin and lock the same bet in SOL. Each gets a hundred dollars of play money, and after four rounds the richer one takes both bets. | 11 |
| A card every ten seconds | Every ten seconds both players lock a card face down: Buy, Sell or Short. At the bell they flip together and fill at the same oracle price, so nobody peeks and nobody gets a better price. | 11 |
| Devil 2x doubles everything | Between rounds, the devil offers his own card, Devil 2x. Play it and you go all in, so your coin moves twice as far until the next bell. It costs a dollar to sign and three percent interest. | 12 |
| The fine print | The bets stay on Solana, held by the Hot Hand program. Only the match moves to MagicBlock's private rollup. Every card there is a transaction, signed by a session key in the browser, so your wallet pops up just once. MagicBlock's oracle sets the prices and its VRF deals the cards. When the match ends, one Magic Action brings the table back to Solana and pays the winner. | 21 |
| Face down, in private | Every card lives on MagicBlock's Private Ephemeral Rollup, which runs inside a secure enclave. When I lock a card, it goes into a private account that only my browser's key can read. My rival can't see it, and neither can anyone else: even the transaction comes back empty to them. Once we've both locked, the program turns both cards over at the same moment. | 20 |
| Live on devnet | It's live on devnet. In eight real matches on the private rollup, the rival never read a single card, and the payout landed about nine seconds after the end, without either player signing. | 9 |
| Your move | Let's play one for real. | 2 |

If you run long, drop "MagicBlock's oracle sets the prices and its VRF deals the cards." The slide still says it.

If someone asks who can see a locked card: only the key that locked it. The rollup runs in a TEE, and its permission program lists that one key as the only reader. A rival or a stranger who asks gets nothing, and the lock transaction comes back as an empty shell with no accounts, instructions or logs.

## Where the numbers come from

The proof slide quotes eight 0.05 SOL matches that `DEBUG=1 pnpm duel:devnet` played on Solana devnet on 2026-12-21, against program [HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U](https://explorer.solana.com/address/HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U?cluster=devnet) on MagicBlock's private rollup (validator MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo).

- 0 of 240: after each of the 240 locks, the bot match read the pick back three ways. The owner's key read the card; the rival's key and a stranger's logged-in key got nothing, and the stranger got the lock transaction with no accounts, instructions or logs.
- 0.1 s: the median lock took 124 ms to land, and 9 in 10 took under 241 ms.
- 9 s: the payout landed 8.5 seconds after the match ended in seven of the eight matches, and 10.2 in the other. In one of them, the [payout transaction](https://explorer.solana.com/tx/4T9LgGdPTHjk2rzPjoKXy4i8Ww5PYXb46kkrXNZzViavUXRyrn3uJLsNijyUSNG9ZcWFx4YsW3DN1g46jMH45DCE?cluster=devnet) has one signer, MagicBlock's private validator; neither player signed it. Its logs run the delegation program's undelegation, then Hot Hand's `Settle`.
