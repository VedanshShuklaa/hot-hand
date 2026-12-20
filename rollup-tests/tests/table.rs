//! Plays matches on the rollup.

mod world;

use anchor_lang::{prelude::Pubkey, system_program};
use hot_hand::{
    accounts, crank_address, instruction, oracle,
    rules::{Card, End, Match, Phase, DOLLAR},
    Refused, RANDOM_COIN,
};
use world::*;

#[test]
fn a_match_starts_when_both_players_are_there() {
    let mut w = World::accepted();
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Wait);
    w.ready(1).unwrap();
    w.go(5, PRICE);
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Wait, "one of them isn't there yet");
    w.ready(0).unwrap();
    w.tick().unwrap();
    assert_eq!(bytes(&w.game()), bytes(&Match::new(w.now, PRICE)));
    assert_eq!(w.ready(0), refused(Refused::NotNow), "it has started");
}

#[test]
fn strangers_have_no_seat() {
    let mut w = World::accepted();
    let stranger = w.stranger.insecure_clone();
    assert_eq!(
        w.act(&stranger, instruction::Ready {}),
        refused(Refused::NoSeat)
    );
    let wallet = w.wallet(0);
    let seat = w.act(&wallet, instruction::Ready {});
    assert_eq!(
        seat,
        refused(Refused::NoSeat),
        "the wallet bets, the browser's key plays"
    );
    let mut w = World::playing();
    let (step, hash) = (w.game().step(), [1; 32]);
    let lock = w.act(&stranger, instruction::Lock { step, hash });
    assert_eq!(lock, refused(Refused::NoSeat));
}

#[test]
fn a_locked_card_stays_hidden_and_is_played_at_the_bell() {
    let mut w = World::playing();
    w.lock(0, Card::Buy, Card::None).unwrap();
    let table = w.state();
    let me = table.game.players[0];
    assert!(me.locked, "the rival can see that a card is down");
    assert_eq!(
        (me.shown, me.cash),
        (Card::None, 100 * DOLLAR),
        "but not which"
    );
    assert_eq!(table.locks[0], w.hash(0, 0, Card::Buy, Card::None));

    assert_eq!(
        w.show(0),
        refused(Refused::NotNow),
        "the rival could still react to it"
    );
    w.lock(1, Card::Hold, Card::None).unwrap();
    w.show(0).unwrap();
    w.show(1).unwrap();
    assert_eq!(w.game().players[0].cash, 100 * DOLLAR, "shown, not played");

    // Both chose early in the first turn, so the bell comes early too. Its price is what counts.
    let price = PRICE + PRICE / 1000;
    w.go(2, price);
    w.tick().unwrap();
    let game = w.game();
    assert_eq!(
        (game.turn, game.players[0].cash, game.players[0].sol),
        (1, 50 * DOLLAR, 50 * DOLLAR)
    );
    assert_eq!(
        game.worth(0),
        100 * DOLLAR,
        "nothing was won before the bell"
    );

    // The coin moves 300 times as fast as the real price in round one.
    w.go(1, price + PRICE / 1000);
    w.tick().unwrap();
    assert!(w.game().worth(0) > 110 * DOLLAR);
    assert_eq!(w.game().worth(1), 100 * DOLLAR);
}

#[test]
fn only_the_locked_card_can_be_shown() {
    let mut w = World::playing();
    w.lock(0, Card::Buy, Card::None).unwrap();
    w.go(9, PRICE);
    for (card, target) in [(Card::Hold, Card::None), (Card::Buy, Card::Sell)] {
        let shown = w.show_as(0, 0, card, target);
        assert_eq!(shown, refused(Refused::NotThatCard), "{card:?}");
    }
    let shown = w.show_as(1, 0, Card::Buy, Card::None);
    assert_eq!(
        shown,
        refused(Refused::NotThatCard),
        "the rival locked nothing"
    );
    w.show(0).unwrap();
}

#[test]
fn a_copied_lock_is_worth_nothing() {
    let mut w = World::playing();
    w.lock(0, Card::Buy, Card::None).unwrap();
    let (step, hash) = (0, w.state().locks[0]);
    let rival = w.browser(1);
    w.act(&rival, instruction::Lock { step, hash }).unwrap();
    w.show(0).unwrap();
    // Now the salt is out too, but it only fits the first player.
    let salt = [1; 32];
    let (card, target) = (Card::Buy, Card::None);
    let data = instruction::Show {
        step,
        card,
        target,
        salt,
    };
    assert_eq!(w.act(&rival, data), refused(Refused::NotThatCard));
}

#[test]
fn a_call_meant_for_one_turn_cannot_land_in_the_next() {
    let mut w = World::playing();
    w.lock(0, Card::Buy, Card::None).unwrap();
    w.go(10, PRICE);
    w.tick().unwrap();
    assert_eq!(w.game().step(), 1);
    assert_eq!(w.show(0), refused(Refused::WrongTurn));
    let player = w.browser(1);
    let (step, hash) = (0, [1; 32]);
    let late = w.act(&player, instruction::Lock { step, hash });
    assert_eq!(late, refused(Refused::WrongTurn));
}

#[test]
fn locks_close_before_the_bell_and_cannot_be_changed() {
    let mut w = World::playing();
    w.lock(0, Card::Buy, Card::None).unwrap();
    assert_eq!(w.lock(0, Card::Hold, Card::None), refused(Refused::NotNow));
    w.go(9, PRICE);
    assert_eq!(w.lock(1, Card::Buy, Card::None), refused(Refused::NotNow));
}

#[test]
fn only_the_price_of_the_right_coin_counts() {
    let mut w = World::playing();
    let stranger = w.stranger.insecure_clone();
    let before = bytes(&w.game());
    w.price = PRICE * 2;
    let copy = Pubkey::new_from_array([9; 32]);
    w.report(copy, oracle::PROGRAM, w.now);
    for feed in [copy, oracle::FEEDS[1]] {
        let tick = w.tick_with(feed);
        assert_eq!(w.on_rollup(&stranger, &[tick]), refused(Refused::WrongCoin));
    }
    let feed = oracle::FEEDS[0];
    w.report(feed, system_program::ID, w.now);
    let tick = w.tick_with(feed);
    assert_eq!(w.on_rollup(&stranger, &[tick]), failed(WRONG_OWNER));
    assert_eq!(bytes(&w.game()), before);

    let mut w = World::accepted_for(BTC);
    let tick = w.tick_with(oracle::FEEDS[0]);
    assert_eq!(w.on_rollup(&stranger, &[tick]), refused(Refused::WrongCoin));
    let tick = w.tick_with(oracle::FEEDS[1]);
    w.on_rollup(&stranger, &[tick]).unwrap();
}

#[test]
fn a_match_does_not_start_on_an_old_price() {
    let mut w = World::accepted();
    w.ready(0).unwrap();
    w.ready(1).unwrap();
    w.report(oracle::FEEDS[0], oracle::PROGRAM, NOW - 6);
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Wait);
    w.report(oracle::FEEDS[0], oracle::PROGRAM, NOW - 5);
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Deal);
}

#[test]
fn a_bell_waits_for_a_price_from_after_it() {
    let mut w = World::playing();
    let bell = w.game().bell;
    w.go(10, PRICE);
    w.report(oracle::FEEDS[0], oracle::PROGRAM, bell - 1);
    w.tick().unwrap();
    assert_eq!(w.game().turn, 0, "both players could have seen that price");
    w.report(oracle::FEEDS[0], oracle::PROGRAM, bell);
    w.tick().unwrap();
    assert_eq!(w.game().turn, 1);
}

#[test]
fn a_match_without_prices_is_called_off() {
    for broken in [false, true] {
        let mut w = World::playing();
        let bell = w.game().bell;
        w.go(10 + 59, PRICE);
        w.report(oracle::FEEDS[0], oracle::PROGRAM, bell - 1);
        if broken {
            // The oracle no longer vouches for the price, or it makes no sense.
            w.price = 0;
            w.report(oracle::FEEDS[0], oracle::PROGRAM, w.now);
        }
        w.tick().unwrap();
        assert_eq!(w.game().phase, Phase::Turn);
        w.now += 1;
        let now = w.now;
        let mut clock = w.svm.get_sysvar::<solana_clock::Clock>();
        clock.unix_timestamp = now;
        w.svm.set_sysvar(&clock);
        w.tick().unwrap();
        assert_eq!((w.game().end, w.game().winner), (End::Void, -1));
    }
}

#[test]
fn randomness_deals_the_next_hands() {
    let mut w = World::drafting();
    w.roll(0).unwrap();
    w.roll(1).unwrap();
    assert_eq!(w.game().offer, [Card::None; 3]);
    assert_eq!(w.answers(), 1, "both browsers ask, one request goes out");
    let game = w.game();
    assert!(game.offer.iter().all(|c| *c != Card::None));
    assert_eq!(game.offer[2], Card::Devil);
    w.roll(0).unwrap();
    assert_eq!(w.answers(), 0, "nothing left to ask for");

    w.lock(0, Card::Devil, Card::None).unwrap();
    w.lock(1, game.offer[1], Card::None).unwrap();
    assert_eq!(
        w.game().players[0].shown,
        Card::None,
        "picks are hidden too"
    );
    w.show(0).unwrap();
    w.show(1).unwrap();
    w.bell();
    let after = w.game();
    assert_eq!((after.phase, after.round), (Phase::Deal, 1));
    assert!(after.players[0].hand.contains(&Card::Devil));
    assert!(after.players[1].hand.contains(&game.offer[1]));
}

#[test]
fn a_request_that_got_lost_can_be_repeated() {
    let mut w = World::drafting();
    w.roll(0).unwrap();
    w.go(1, PRICE);
    w.roll(0).unwrap();
    w.go(1, PRICE);
    w.roll(0).unwrap();
    w.svm.set_vrf_randomness(Some([7; 32]));
    assert_eq!(w.answers(), 2, "asked again after two seconds");
    assert_eq!(w.game().seed, [7; 32], "and the second answer does no harm");
}

#[test]
fn an_answer_for_another_round_is_ignored() {
    let mut w = World::drafting();
    w.roll(0).unwrap();
    // The answer takes so long that the match has gone on without it.
    for _ in 0..2 {
        w.bell();
    }
    while w.game().phase == Phase::Turn {
        w.bell();
    }
    assert_eq!((w.game().phase, w.game().round), (Phase::Draft, 1));
    assert_eq!(w.answers(), 1);
    assert_eq!(w.game().offer, [Card::None; 3]);
}

#[test]
fn only_the_randomness_service_can_deal() {
    let mut w = World::drafting();
    let stranger = w.stranger.insecure_clone();
    let accounts = accounts::Deal {
        vrf_program_identity: key(&stranger),
        table: w.table(),
    };
    let (randomness, what) = ([1; 32], 0);
    let deal = ix(instruction::Deal { randomness, what }, accounts);
    assert_eq!(w.on_rollup(&stranger, &[deal]), failed(WRONG_ADDRESS));
    assert_eq!(w.game().offer, [Card::None; 3]);
}

#[test]
fn a_random_coin_is_drawn_once_both_players_are_there() {
    let mut w = World::accepted_for(RANDOM_COIN);
    w.ready(0).unwrap();
    w.roll(0).unwrap();
    assert_eq!(
        w.answers(),
        0,
        "knowing the coin early would let one of them back out"
    );
    w.ready(1).unwrap();
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Wait, "no coin, no match");
    assert_eq!(
        w.wind(),
        refused(Refused::NotNow),
        "and no ticks to schedule"
    );
    w.svm.set_vrf_randomness(Some([3; 32]));
    w.roll(0).unwrap();
    assert_eq!(w.answers(), 1);
    let coin = w.state().coin;
    assert_eq!(coin as usize, 0x0303 % 5);
    w.roll(0).unwrap();
    assert_eq!(w.answers(), 0, "it is drawn once");
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Deal);
}

#[test]
fn every_coin_can_be_drawn() {
    let mut drawn = [false; 5];
    for n in 0..5 {
        let mut w = World::accepted_for(RANDOM_COIN);
        w.ready(0).unwrap();
        w.ready(1).unwrap();
        let mut seed = [0; 32];
        seed[0] = n;
        w.svm.set_vrf_randomness(Some(seed));
        w.roll(0).unwrap();
        w.answers();
        drawn[w.state().coin as usize] = true;
    }
    assert_eq!(drawn, [true; 5]);
}

#[test]
fn a_crank_plays_the_match_to_its_end_and_pays_when_nobody_does() {
    let mut w = World::started();
    w.wind().unwrap();
    assert!(w.wind().is_err(), "one crank a match");
    assert!(w.turn_the_crank().is_err(), "not due yet");
    let crank = address(crank_address(&w.table()));
    let there = |w: &World| {
        let target = magicsvm::TransactionTarget::Ephemeral;
        w.svm
            .get_account_for(target, &crank)
            .is_some_and(|a| !a.data.is_empty())
    };
    assert!(there(&w));
    let mut turns = 0;
    while w.read_duel().is_some() {
        w.go(1, PRICE);
        w.slots();
        w.turn_the_crank().unwrap();
        turns += 1;
        assert!(turns < 400, "it never ended: {:?}", w.game().phase);
    }
    assert!(!there(&w), "and then it stops");
    // A draw, so everyone has their bet back.
    assert!(w.money(0) > RICH - STAKE / 10 && w.money(1) > RICH - STAKE / 10);
}

/// Whole matches of random moves, checked against the rules running outside the program.
#[test]
fn whole_matches_follow_the_rules() {
    let mut state = 11u64;
    let mut below = move |n: u64| {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (state >> 33) % n
    };
    for number in 0..2 {
        let mut w = World::started();
        let mut expected = Match::new(w.now, w.price);
        while expected.phase != Phase::Over {
            let price = w.price + (below(20_001) as i64 - 10_000) * 400;
            w.go(below(4) as i64, price);
            let who = below(2) as usize;
            let label = format!(
                "match {number}, {:?}, event {}",
                expected.phase, expected.seq
            );
            match below(6) {
                0 | 1 => {
                    let (me, rival) = (&expected.players[who], &expected.players[1 - who]);
                    let from = if expected.phase == Phase::Draft {
                        expected.offer
                    } else {
                        me.hand
                    };
                    let card = from[below(3) as usize];
                    let target = rival.hand[below(3) as usize];
                    let ok = expected.lock(who, w.now);
                    assert_eq!(w.lock(who, card, target).is_ok(), ok, "{label}");
                }
                2 | 3 if w.locked[who].is_some_and(|(step, ..)| step == expected.step()) => {
                    let (_, card, target) = w.locked[who].unwrap();
                    let ok = expected.show(who, card, target, w.now);
                    assert_eq!(w.show(who).is_ok(), ok, "{label}");
                }
                4 => {
                    let seed = std::array::from_fn(|_| below(256) as u8);
                    w.svm.set_vrf_randomness(Some(seed));
                    w.roll(who).unwrap();
                    if w.answers() > 0 {
                        assert!(expected.deal(seed, w.now), "{label}");
                    }
                }
                _ => {
                    w.tick().unwrap();
                    expected.advance(w.now, price, w.now);
                }
            }
            assert_eq!(bytes(&w.game()), bytes(&expected), "{label}");
        }
        w.go(3, w.price);
        let before = [w.money(0), w.money(1)];
        w.finish().unwrap();
        if expected.winner >= 0 {
            let winner = expected.winner as usize;
            assert!(w.money(winner) >= before[winner] + 2 * STAKE);
        }
    }
}
