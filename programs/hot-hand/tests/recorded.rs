//! Runs the matches written by `pnpm record` in app/ on this program's rules. The numbers have to
//! be the same after every step, and the browser's reader is kept in step with the stored bytes.

use anchor_lang::{prelude::Pubkey, AccountSerialize};
use hot_hand::rules::{Card, Match, LOG_SIZE};
use hot_hand::{fingerprint, Duel, Stage, Table};
use serde_json::Value;

const MATCHES: &str = include_str!("fixtures/matches.json");
const FINGERPRINT: &str = "08d62b1d43e72a4aa9e5375b8af5f87a68ed62721d23802c466336a3d0fba145";
const CARDS: [Card; 11] = [
    Card::None,
    Card::Buy,
    Card::Sell,
    Card::Stay,
    Card::AllIn,
    Card::CashOut,
    Card::Short,
    Card::Steal,
    Card::Shield,
    Card::Devil,
    Card::Debt,
];

struct Step {
    what: String,
    args: Vec<i64>,
    /// Whether the move was allowed.
    ok: bool,
    /// The whole match afterwards, as a flat list of numbers.
    then: Vec<i64>,
}

struct Recorded {
    start: Match,
    steps: Vec<Step>,
}

fn numbers(list: &[Value]) -> Vec<i64> {
    list.iter().map(|n| n.as_i64().unwrap()).collect()
}

fn matches() -> Vec<Recorded> {
    let all: Vec<Value> = serde_json::from_str(MATCHES).unwrap();
    let list = |v: &Value| v.as_array().unwrap().clone();
    let step = |s: &Value| {
        let words = list(&s["do"]);
        Step {
            what: words[0].as_str().unwrap().into(),
            args: numbers(&words[1..]),
            ok: s["ok"].as_bool().unwrap(),
            then: numbers(&list(&s["then"])),
        }
    };
    let recorded = |m: &Value| {
        let start = numbers(&list(&m["start"]));
        Recorded {
            start: Match::new(start[0], start[1]),
            steps: list(&m["steps"]).iter().map(step).collect(),
        }
    };
    all.iter().map(recorded).collect()
}

impl Step {
    fn run(&self, m: &mut Match) -> bool {
        let args = &self.args;
        let card = |n: usize| CARDS[args[n] as usize];
        match self.what.as_str() {
            "advance" => {
                m.advance(args[0], args[1], args[2]);
                true
            }
            "lock" => m.lock(args[1] as usize, args[0]),
            "show" => m.show(args[1] as usize, card(2), card(3), args[0]),
            "deal" => {
                let seed: Vec<u8> = args[1..].iter().map(|b| *b as u8).collect();
                m.deal(seed.try_into().unwrap(), args[0])
            }
            other => panic!("unknown step {other}"),
        }
    }
}

/// The whole match as a flat list of numbers, in the order the recorder writes them.
fn flat(m: &Match, from: u32) -> Vec<i64> {
    let cards = |list: &[Card]| list.iter().map(|c| *c as i64).collect::<Vec<_>>();
    let mut out = vec![
        m.phase as i64,
        m.round as i64,
        m.turn as i64,
        m.bell,
        m.price,
        m.anchor,
        m.base,
        m.index,
    ];
    out.extend(cards(&m.offer));
    out.extend([m.winner as i64, m.end as i64, m.seq as i64]);
    for p in &m.players {
        out.extend([
            p.cash,
            p.sol,
            p.mark,
            p.lev,
            p.short,
            p.short_mark,
            p.shield as i64,
        ]);
        out.extend(cards(&p.hand));
        out.extend([
            p.locked as i64,
            p.shown as i64,
            p.target as i64,
            p.owed,
            p.bill,
        ]);
        out.extend(cards(&p.basics));
    }
    let oldest = m.seq.saturating_sub(LOG_SIZE as u32).max(from);
    for seq in oldest..m.seq {
        let e = &m.log[seq as usize % LOG_SIZE];
        out.extend([
            e.kind as i64,
            e.who as i64,
            e.card as i64,
            e.amount,
            e.taken as i64,
            e.index,
        ]);
    }
    out
}

#[test]
fn every_step_matches_the_recording() {
    for (n, recorded) in matches().iter().enumerate() {
        let mut m = recorded.start;
        for (i, step) in recorded.steps.iter().enumerate() {
            let label = format!("match {n}, step {i}: {}", step.what);
            let from = m.seq;
            assert_eq!(step.run(&mut m), step.ok, "{label}");
            assert_eq!(flat(&m, from), step.then, "{label}");
        }
    }
}

/// app/tests/chain.test.ts expects the same bytes from the browser.
#[test]
fn a_locked_card_has_the_fingerprint_the_browser_makes() {
    let table = Pubkey::new_from_array([7; 32]);
    let hash = fingerprint(&table, 9, 1, Card::Steal, Card::Sell, &[3; 32]);
    let hex: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();
    assert_eq!(hex, FINGERPRINT);
}

/// Tables as the rollup stores them, which is what app/tests/chain.test.ts reads back.
#[test]
fn the_browser_is_tested_on_the_current_layout() {
    let mut lines = vec![];
    for (n, recorded) in matches().iter().enumerate().take(6) {
        let mut game = recorded.start;
        for (i, step) in recorded.steps.iter().enumerate() {
            step.run(&mut game);
            let last = i + 1 == recorded.steps.len();
            if i % 9 != 0 && !last {
                continue;
            }
            let key = |n: u8| Pubkey::new_from_array([n; 32]);
            let table = Table {
                duel: key(9),
                bump: 254,
                coin: n as u8 % 5,
                wallets: [key(1), key(2)],
                keys: [key(3), key(4)],
                ready: [true, i % 2 == 0],
                locks: [[5; 32], [6; 32]],
                since: 1_797_000_001,
                asked: 1_797_000_002,
                over: 1_797_000_003,
                game,
            };
            let mut bytes = vec![];
            table.try_serialize(&mut bytes).unwrap();
            let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
            lines.push(format!(
                "{{\"match\":{n},\"step\":{i},\"bytes\":\"{hex}\"}}"
            ));
        }
    }
    keep("tables.json", format!("[\n{}\n]\n", lines.join(",\n")));
}

#[test]
fn and_on_the_current_layout_of_a_duel() {
    let key = |n: u8| Pubkey::new_from_array([n; 32]);
    let duel = Duel {
        stage: Stage::Playing,
        bump: 253,
        coin: 255,
        id: 1_797_000_000_123,
        stake: 50_000_000,
        players: [key(1), key(2)],
        key: key(3),
        invite: key(4),
        accepted: 1_797_000_004,
    };
    let mut bytes = vec![];
    duel.try_serialize(&mut bytes).unwrap();
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    keep("duel.json", format!("\"{hex}\"\n"));
}

/// Compares this with the stored fixture, or stores it when the tests run with WRITE=1.
fn keep(name: &str, now: String) {
    let file = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    if std::env::var("WRITE").is_ok() {
        std::fs::write(&file, &now).unwrap();
    }
    let kept = std::fs::read_to_string(&file).unwrap_or_default();
    assert!(kept == now, "{name} is out of date: run again with WRITE=1");
}
