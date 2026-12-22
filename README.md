# Hot Hand

A card duel for two players on a live coin price, played for a real bet. Both players agree on a coin (SOL, BTC, ETH, XRP or BNB, or a random one) and lock the same bet in SOL. Inside the match each starts with $100 of play money. Every ten seconds both lock one card face down: Buy, Sell, a special card picked between rounds, or Stay, which plays nothing and lets the card on fire burn. Every round deals Buy and Sell, so a hand is never dead. At the bell both cards turn over and fill at the same price. After four rounds the richer portfolio takes both bets. The play money only decides who wins.

It runs on Solana devnet only. Nothing here uses real money.

Play it at https://hot-hand-rust.vercel.app, or watch the pitch and a full match at https://youtu.be/IwbK_PJKjrY.

## How it uses MagicBlock

- **Bets stay on Solana.** The program holds both bets in the duel's account. When the second player locks their bet, the match table is delegated to MagicBlock's Private Ephemeral Rollup on devnet (`devnet-tee`, validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`), which runs inside a TEE. The program accepts no other rollup, because whoever runs the rollup decides what comes back from it.
- **Every card is a transaction on the rollup.** A key made by the browser signs the cards, so the wallet is asked only to lock the bet. On a local rollup a card lands in about 5 ms.
- **Prices come from MagicBlock's price oracle on the rollup.** The program reads the price inside the transaction that rings each bell, and a bell only rings on a price published at or after it.
- **Cards stay hidden until the bell.** Each player gets a `Pick` account on the private rollup, with a permission whose only member is their browser's key. A locked card goes into it, so the rival, and anyone else, can't read it; to a stranger even the lock transaction comes back as an empty shell. When both have locked, the transaction that rings the bell reads both picks and turns the cards over together.
- **The browser logs in to the private rollup.** It answers a challenge with its key and gets a token, and the rollup only shows that key the accounts its permissions allow.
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

That starts a Solana validator, a rollup and the randomness service, and copies the live prices of the five coins into them. It never touches devnet or your own wallet. The local rollup has no private permissions, so cards are not hidden there, and this mode has not been tested since the switch to the private rollup. When it says it is ready, use another terminal:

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

Deploying takes a refundable deposit of about 3.4 SOL. A player needs a Solana wallet in the browser (Phantom, Solflare or Backpack) set to devnet, with the bet plus about 0.002 SOL to offer a duel, or the bet plus about 0.02 SOL to accept one. Accepting pays about 0.015 SOL of storage for the table and the two picks; all but about 0.004 SOL of it comes back after the match.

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

## On devnet

Eight real matches have been played on devnet with 0.05 SOL a side. In all of them the rival never read one of the 240 locked cards, a lock reached the rollup in about 0.1 s, and the winner was paid about 9 s after the match ended, in a transaction signed only by the private rollup's validator. The match in the video was paid out in [this transaction](https://explorer.solana.com/tx/2quSrVweEE1WsgXvcK8MJ5AAqi2wAAJzBtBzsDiuSpUjYcGP1JNmPhhUCF1Shzdc7q6iTEHNzB9ceM5Xz7EoQdLG?cluster=devnet): its logs show the table coming back from the rollup (`ProcessUndelegation`) and then `Settle`.

The program is `HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U`. To play a match between two bots on devnet and print what each side and a stranger can read, give it two throwaway keypair files with at least 2 devnet SOL each:

```sh
cd app
DEBUG=1 KEY0=a.json KEY1=b.json pnpm duel:devnet
```

## What it trusts

- MagicBlock's private rollup runs the match. Its operator could change a result, as with any rollup, and the TEE is what keeps the picks private. The program accepts only that validator, so a player can't bring a rollup of their own.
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
