# Hot Hand

A card duel for two players on a live coin price, played for a real bet. Both players agree on a coin (SOL, BTC, ETH, XRP or BNB, or a random one) and lock the same bet in SOL. Inside the match each starts with $100 of play money. Every ten seconds both lock one card face down: Buy, Sell, a special card picked between rounds, or Stay, which plays nothing and lets the card on fire burn. Every round deals Buy and Sell, so a hand is never dead. At the bell both cards turn over and fill at the same price. After four rounds the richer portfolio takes both bets. The play money only decides who wins.

It runs on Solana devnet only. Nothing here uses real money.

## How it uses MagicBlock

- **Bets stay on Solana.** The program holds both bets in the duel's account. When the second player locks their bet, the match table is delegated to MagicBlock's Ephemeral Rollup in Asia (`devnet-as`). The program accepts no other rollup, because whoever runs the rollup decides what comes back from it.
- **Every card is a transaction on the rollup.** A key made by the browser signs the cards, so the wallet is asked only to lock the bet. On a local rollup a card lands in about 5 ms.
- **Prices come from MagicBlock's price oracle on the rollup.** The program reads the price inside the transaction that rings each bell, and a bell only rings on a price published at or after it.
- **Cards stay hidden until the bell.** A player first sends a fingerprint of their card (a hash with a secret salt), then shows the card once both have locked. Nobody can see the other's card, and a card locked but never shown costs two cards.
- **Randomness comes from MagicBlock's VRF.** It deals the cards and draws the coin when the players chose a random one. Each request is bound to its match and round.
- **A crank keeps the match moving** with both tabs closed, and ends it.
- **The payout is one intent.** At the end the table is committed and undelegated together, and an action after the undelegation pays the bets out on Solana. If that action is dropped, anyone can call `settle`, and the money still goes where the match says. If a table never comes back from the rollup, either player can take their bet back after an hour.

## Try it without a chain

You need Node 24 and pnpm.

```sh
pnpm install
cd app
pnpm dev
```

Open the address it prints and press Practice. Practice runs in the page against a bot, on the live price of the coin last chosen on the betting slip. Add `?recorded` to the address to play recorded SOL prices without a network.

## Run everything on your machine

You also need Rust, the Solana CLI with `cargo build-sbf`, Bun, and MagicBlock's validator:

```sh
npm install -g @magicblock-labs/ephemeral-validator
local/run.sh
```

That starts a Solana validator, a rollup and the randomness service, and copies the live prices of the five coins into them. It never touches devnet or your own wallet. When it says it is ready, use another terminal:

```sh
cd app
pnpm local        # the game, with throwaway wallets full of play money: open it in two browser windows
pnpm duel:local   # or watch two bots bet, play a whole match and get paid out
```

## Put it on devnet

The program's address belongs to `target/deploy/hot_hand-keypair.json`. Keep a copy of that file somewhere safe: without it the program can't be deployed to this address again.

```sh
anchor build
solana program deploy target/deploy/hot_hand.so --program-id target/deploy/hot_hand-keypair.json --url devnet
cd app
pnpm build        # the site, in app/dist
```

Deploying takes a refundable deposit of about 3.4 SOL. A player needs a Solana wallet in the browser (Phantom, Solflare or Backpack) set to devnet, with the bet plus about 0.002 SOL to offer a duel, or the bet plus about 0.01 SOL to accept one. Nearly all of that extra comes back after the match.

## Test it

```sh
cd app && pnpm test
```

That covers the rules, the bot, the screen, the betting flow and the connection to the rollup. The program has tests of its own. They replay matches that the browser's rules recorded, then run the built program on a Solana and a rollup that live inside the test:

```sh
anchor build
cargo test -p hot-hand
cargo test --manifest-path rollup-tests/Cargo.toml
```

After changing a rule, change it in both `app/src/rules.ts` and `programs/hot-hand/src/rules.rs`, and run `pnpm record` in `app`. The replay fails at the first step where the two differ.

## What it trusts

- The rollup in Asia runs the match. Its operator could change a result, as with any rollup. The program accepts only that rollup, so a player can't bring one of their own.
- A bot can play for you. Friend links are the main way to play, and only someone with the link can take a friend's bet.

## Where things are

| Folder | What is in it |
| --- | --- |
| `programs/hot-hand` | The program. `rules.rs` is the game, `lib.rs` the bets and transactions, `oracle.rs` the prices |
| `rollup-tests` | Tests of the built program on an in-process rollup |
| `app/src/rules.ts` | The same rules for the browser, step for step |
| `app/src/chain` | Everything that talks to Solana, the rollup and the wallet |
| `app/src/ui` | The betting flow, the words on screen and the page around the game |
| `app/src/stage`, `app/src/art` | What you see: animation, effects and drawings, all made in code |
| `app/sim` | Bot matches for balance, recorded matches for the tests, the local price copier and the two-bot bet |
| `local` | A whole chain on your own machine |
