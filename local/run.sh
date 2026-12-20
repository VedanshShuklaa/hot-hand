#!/usr/bin/env bash
# Runs everything the game needs on this machine: a Solana validator, a rollup, the randomness
# service and the live prices of the five coins, copied from MagicBlock's devnet.
# Ctrl+C stops all of it. Nothing here touches devnet or your own wallet: the page and pnpm duel:local
# use throwaway wallets with play money.
#
# Needs: npm install -g @magicblock-labs/ephemeral-validator
set -euo pipefail
cd "$(dirname "$0")/.."
out=$PWD/target/local
solana=http://127.0.0.1:8899
rollup=http://127.0.0.1:7799
# SOL, BTC, ETH, XRP and BNB, in the order of app/src/match/coins.ts
feeds="ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu 71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr 5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG 6ghNHfjf5YP1aKtpAfdHK1KrtKEm5Ww6SaDffDTxf5xX BYcDWZKZcGo8y3252xkK9ZrLoRoeMFaixWD6SoeW12fs"
oracle=PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd

up() {
  for _ in $(seq 120); do
    curl -s -m 2 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$2" | grep -q '"ok"' && { echo "$1 is up at $2"; return; }
    sleep 0.5
  done
  echo "$1 did not start. Its log is in $out" >&2
  exit 1
}

mkdir -p "$out"
cargo build-sbf --manifest-path programs/hot-hand/Cargo.toml --features local --sbf-out-dir "$out"
cargo build-sbf --manifest-path local/oracle/Cargo.toml --sbf-out-dir "$out"
[ -f "$out/wallet.json" ] || solana-keygen new --no-bip39-passphrase --silent --outfile "$out/wallet.json"
# Each price account starts as a recorded SOL price. The copier overwrites it within a second.
accounts=()
for feed in $feeds; do
  printf '{"pubkey":"%s","account":{"lamports":10000000,"data":["%s","base64"],"owner":"%s","executable":false,"rentEpoch":0,"space":134}}' \
    $feed "$(base64 < rollup-tests/fixtures/feed.bin | tr -d '\n')" $oracle > "$out/feed-$feed.json"
  accounts+=(--account $feed "$out/feed-$feed.json")
done

# Each service runs inside a small wrapper, so the wrapper's own children are stopped too.
trap 'trap - EXIT; for job in $(jobs -p); do pkill -TERM -P "$job" 2>/dev/null; kill "$job" 2>/dev/null; done; wait' EXIT INT TERM
mb-test-validator --rpc-port 8899 --ledger "$out/ledger" --reset --quiet \
  --bpf-program HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U "$out/hot_hand.so" \
  --bpf-program eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf rollup-tests/fixtures/hydra_ephemeral.so \
  --bpf-program $oracle "$out/oracle.so" \
  "${accounts[@]}" > "$out/solana.log" 2>&1 &
up Solana $solana
# Programs loaded at start can only be called from the next slots on, and the rollup calls one at once.
until [ "$(solana slot --url $solana 2>/dev/null || echo 0)" -ge 8 ]; do sleep 0.5; done
# The rollup keeps its accounts and its unfinished commits between runs. They belong to the Solana that was just reset.
rm -rf "$out/rollup"
ephemeral-validator --no-tui --listen 127.0.0.1:7799 --storage "$out/rollup" --reset \
  --remotes $solana --remotes ws://127.0.0.1:8900 > "$out/rollup.log" 2>&1 &
up "The rollup" $rollup
vrf-oracle --rpc-url $rollup --websocket-url ws://127.0.0.1:7800 > "$out/randomness.log" 2>&1 &

cd app
solana airdrop 100 "$out/wallet.json" --url $solana --keypair "$out/wallet.json" > /dev/null
bun sim/prices.ts $solana "$out/wallet.json" > "$out/prices.log" 2>&1 &
echo "Ready. In another terminal: cd app && pnpm local, or pnpm duel:local for two bots"
wait
