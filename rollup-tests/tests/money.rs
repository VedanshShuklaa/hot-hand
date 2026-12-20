//! Everything that can happen to the bets.

mod world;

use hot_hand::{
    oracle,
    rules::{Card, End, Phase},
    Refused, Stage, MAX_STAKE, MIN_STAKE, RANDOM_COIN, REFUND_AFTER, ROLLUP,
};
use solana_keypair::Keypair;
use world::*;

/// What a signature costs.
const FEE: u64 = 5_000;
/// What moving a table to the rollup costs whoever accepts. The real delegation program gives all but
/// 300,000 lamports of it back when the table returns, which this in-process rollup leaves out.
const DEPOSIT: u64 = 3_132_000;

/// What both wallets have when each got this many bets back.
fn after(bets: [u64; 2]) -> [u64; 2] {
    let paid = [FEE, FEE + DEPOSIT];
    [0, 1].map(|who| RICH - STAKE - paid[who] + bets[who] * STAKE)
}
fn both(w: &World) -> [u64; 2] {
    [w.money(0), w.money(1)]
}

#[test]
fn offering_a_duel_locks_the_bet() {
    let mut w = World::new();
    w.create(BTC, STAKE, ANYONE).unwrap();
    let duel = w.read_duel().unwrap();
    assert_eq!(
        (duel.stage, duel.coin, duel.stake),
        (Stage::Open, BTC, STAKE)
    );
    assert_eq!(duel.players, [key(&w.wallets[0]), ANYONE]);
    assert!(w.lamports(w.duel()) > STAKE);
    assert!(w.money(0) < RICH - STAKE);
}

#[test]
fn only_listed_coins_and_sensible_bets_are_taken() {
    let mut w = World::new();
    for coin in [oracle::FEEDS.len() as u8, 100, RANDOM_COIN - 1] {
        assert_eq!(
            w.create(coin, STAKE, ANYONE),
            refused(Refused::Coin),
            "coin {coin}"
        );
    }
    for stake in [0, MIN_STAKE - 1, MAX_STAKE + 1, u64::MAX] {
        assert_eq!(
            w.create(SOL, stake, ANYONE),
            refused(Refused::Stake),
            "{stake}"
        );
    }
    assert_eq!(w.money(0), RICH - 7 * FEE);
    for (id, coin, stake) in [(1, RANDOM_COIN, MIN_STAKE), (2, 4, MAX_STAKE)] {
        w.id = id;
        w.create(coin, stake, ANYONE).unwrap();
    }
}

#[test]
fn a_duel_nobody_accepted_can_be_taken_back() {
    let mut w = World::offered();
    let (creator, stranger) = (w.wallet(0), w.stranger.insecure_clone());
    assert_eq!(
        w.cancel(&stranger),
        failed(WRONG_ADDRESS),
        "by someone else"
    );
    w.cancel(&creator).unwrap();
    assert_eq!(w.money(0), RICH - 2 * FEE, "all of it came back");
    assert!(w.read_duel().is_none());
    assert_eq!(w.accept(SOL, STAKE), failed(MISSING), "too late to accept");
}

#[test]
fn accepting_locks_the_same_bet_and_moves_a_table_to_the_rollup() {
    let mut w = World::offered();
    let before = w.lamports(w.duel());
    w.accept(SOL, STAKE).unwrap();
    assert_eq!(w.lamports(w.duel()), before + STAKE);
    let duel = w.read_duel().unwrap();
    assert_eq!((duel.stage, duel.accepted), (Stage::Playing, NOW));

    let table = w.state();
    let wallets = [key(&w.wallets[0]), key(&w.wallets[1])];
    assert_eq!(
        (table.duel, table.coin, table.wallets),
        (w.duel(), SOL, wallets)
    );
    assert_eq!(table.keys, [key(&w.keys[0]), key(&w.keys[1])]);
    assert_eq!(table.game.phase, Phase::Wait);
    let record = w.svm.get_account(&address(
        ephemeral_rollups_sdk::pda::delegation_record_pda_from_delegated_account(&w.table()),
    ));
    let record = record.expect("the delegation program knows the table").data;
    assert_eq!(
        record[8..40],
        ROLLUP.to_bytes(),
        "and which rollup it is on"
    );
}

#[test]
fn a_duel_is_accepted_once() {
    let mut w = World::accepted();
    let stranger = w.stranger.insecure_clone();
    assert!(w.accept_as(&stranger, None, SOL, STAKE).is_err());
    let creator = w.wallet(0);
    assert_eq!(
        w.cancel(&creator),
        refused(Refused::Taken),
        "and can't be taken back"
    );
    assert_eq!(w.lamports(key(&stranger)), RICH - FEE);
}

#[test]
fn the_bet_and_the_coin_must_be_what_the_rival_saw() {
    let mut w = World::offered();
    assert_eq!(w.accept(BTC, STAKE), refused(Refused::Changed));
    assert_eq!(w.accept(SOL, STAKE - 1), refused(Refused::Changed));
    // The same duel again, but for much more.
    let creator = w.wallet(0);
    w.cancel(&creator).unwrap();
    w.create(SOL, MAX_STAKE, ANYONE).unwrap();
    assert_eq!(w.accept(SOL, STAKE), refused(Refused::Changed));
    assert_eq!(w.money(1), RICH - 3 * FEE);
}

#[test]
fn a_duel_for_a_friend_needs_the_key_in_the_link() {
    let mut w = World::new();
    let (invite, other) = (Keypair::new(), Keypair::new());
    w.create(SOL, STAKE, key(&invite)).unwrap();
    let rival = w.wallet(1);
    assert_eq!(w.accept(SOL, STAKE), refused(Refused::NotInvited));
    let wrong = w.accept_as(&rival, Some(&other), SOL, STAKE);
    assert_eq!(wrong, refused(Refused::NotInvited));
    w.accept_as(&rival, Some(&invite), SOL, STAKE).unwrap();
}

#[test]
fn money_sent_to_the_table_beforehand_does_not_stop_anyone_from_accepting() {
    let mut w = World::offered();
    let table = address(w.table());
    w.svm.airdrop(&table, 1_000_000).unwrap();
    w.accept(SOL, STAKE).unwrap();
}

#[test]
fn both_players_may_be_the_same_wallet() {
    let mut w = World::offered();
    w.wallets[1] = w.wallet(0);
    w.accept(SOL, STAKE).unwrap();
    w.ready(0).unwrap();
    w.ready(1).unwrap();
    w.tick().unwrap();
    w.end(PRICE);
    w.finish().unwrap();
    assert_eq!(w.money(0), RICH - 2 * FEE - DEPOSIT, "everything came back");
}

#[test]
fn the_winner_gets_both_bets_when_the_table_comes_back() {
    let mut w = World::won();
    w.finish().unwrap();
    assert_eq!(both(&w), after([2, 0]));
    assert!(
        w.read_duel().is_none() && w.table_on_solana().is_none(),
        "nothing is left behind"
    );
}

#[test]
fn the_second_player_can_win_too() {
    let mut w = World::playing();
    w.choose(1, Card::Buy, Card::None);
    w.bell();
    w.end(PRICE + PRICE / 1000);
    w.finish().unwrap();
    assert_eq!(both(&w), after([0, 2]));
}

#[test]
fn a_draw_gives_both_bets_back() {
    let mut w = World::drawn();
    w.finish().unwrap();
    assert_eq!(both(&w), after([1, 1]));
}

#[test]
fn a_rival_who_never_turns_up_costs_nothing() {
    let mut w = World::accepted();
    w.ready(1).unwrap();
    w.go(59, PRICE);
    w.tick().unwrap();
    assert_eq!(w.game().phase, Phase::Wait, "a minute isn't over yet");
    w.go(1, PRICE);
    w.tick().unwrap();
    assert_eq!((w.game().end, w.game().winner), (End::Void, -1));
    w.go(3, PRICE);
    w.finish().unwrap();
    assert_eq!(both(&w), after([1, 1]));
}

#[test]
fn nothing_is_paid_before_the_match_is_over() {
    let mut w = World::playing();
    w.finish().unwrap();
    assert_eq!(w.game().phase, Phase::Turn, "still on the rollup");
    assert!(w.settle().is_err(), "the table isn't back on Solana");
    assert_eq!(w.read_duel().unwrap().stage, Stage::Playing);
    // It stays for three more seconds after the end, so that both browsers can see how it ended.
    w.end(PRICE);
    w.go(-1, PRICE);
    w.finish().unwrap();
    assert_eq!(w.game().phase, Phase::Over);
    w.go(1, PRICE);
    w.finish().unwrap();
    assert!(w.read_duel().is_none());
}

/// Puts a finished table on Solana without paying out, as when the payout fails there.
fn came_back_unpaid(mut w: World) -> World {
    let table = address(w.table());
    w.svm.undelegate_account(table);
    let (state, owner) = w.table_on_solana().unwrap();
    assert_eq!(
        (state.game.phase, owner),
        (Phase::Over, address(hot_hand::ID))
    );
    w
}

#[test]
fn a_table_that_came_back_early_pays_nobody() {
    let mut w = World::playing();
    let table = address(w.table());
    w.svm.undelegate_account(table);
    assert_eq!(w.settle(), refused(Refused::NotOver));
}

#[test]
fn anyone_can_pay_out_a_match_that_came_back_unpaid_but_only_once() {
    let mut w = came_back_unpaid(World::won());
    w.settle().unwrap();
    assert_eq!(both(&w), after([2, 0]));
    assert_eq!(w.settle(), failed(MISSING), "there is nothing left to pay");
    assert!(w.refund().is_err());
    assert_eq!(both(&w), after([2, 0]));
}

#[test]
fn the_money_only_goes_to_the_two_wallets_of_the_duel() {
    let mut w = came_back_unpaid(World::won());
    let stranger = key(&w.stranger);
    let right = || w.settle_accounts();
    let mut swapped = right();
    std::mem::swap(&mut swapped.creator, &mut swapped.rival);
    let mut creator = right();
    creator.creator = stranger;
    let mut rival = right();
    rival.rival = stranger;
    for accounts in [swapped, creator, rival] {
        assert_eq!(w.settle_with(accounts), failed(WRONG_ADDRESS));
    }
}

#[test]
fn the_result_of_another_match_does_not_count() {
    // The first player wins one match and starts another, then pays out the second with the first.
    let mut w = came_back_unpaid(World::won());
    let won = w.table();
    w.id += 1;
    w.keys = [Keypair::new(), Keypair::new()];
    w.create(SOL, MAX_STAKE, ANYONE).unwrap();
    w.accept(SOL, MAX_STAKE).unwrap();
    let mut accounts = w.settle_accounts();
    accounts.table = won;
    assert_eq!(w.settle_with(accounts), failed(WRONG_SEEDS));
    assert_eq!(w.read_duel().unwrap().stage, Stage::Playing);
}

#[test]
fn a_match_that_never_comes_back_is_refunded_after_an_hour() {
    let mut w = World::playing();
    let before = both(&w);
    w.go(NOW + REFUND_AFTER - 1 - w.now, PRICE);
    assert_eq!(w.refund(), refused(Refused::NotNow), "not before");
    w.go(1, PRICE);
    w.refund().unwrap();
    assert_eq!(both(&w), before.map(|was| was + STAKE));
    assert_eq!(w.refund(), refused(Refused::NotNow), "and only once");

    // When the rollup is back after all, the table still goes home, and nobody is paid again.
    w.tick().unwrap();
    w.end(PRICE + PRICE / 100);
    w.finish().unwrap();
    assert!(w.read_duel().is_none() && w.table_on_solana().is_none());
    assert_eq!(both(&w), after([1, 1]));
}

#[test]
fn a_loser_cannot_wait_for_a_refund() {
    // The result is back on Solana but hasn't been paid out.
    let mut w = came_back_unpaid(World::won());
    w.go(REFUND_AFTER, PRICE);
    assert_eq!(w.refund(), refused(Refused::Over));
    w.settle().unwrap();
    assert_eq!(both(&w), after([2, 0]));

    // The rollup has sent the result, but not yet given the table back.
    let mut w = World::won();
    let table = address(w.table());
    w.svm.commit_account(table);
    w.go(REFUND_AFTER, PRICE);
    assert_eq!(w.refund(), refused(Refused::Over));
}

#[test]
fn a_refund_needs_the_table_of_the_duel() {
    let mut w = World::won();
    let unfinished = w.duel();
    w.id += 1;
    w.keys = [Keypair::new(), Keypair::new()];
    w.create(SOL, STAKE, ANYONE).unwrap();
    w.accept(SOL, STAKE).unwrap();
    let other = w.table();
    w.go(REFUND_AFTER, PRICE);
    let stranger = w.stranger.insecure_clone();
    let accounts = hot_hand::accounts::Refund {
        duel: unfinished,
        table: other,
        creator: key(&w.wallets[0]),
        rival: key(&w.wallets[1]),
    };
    let refund = ix(hot_hand::instruction::Refund {}, accounts);
    assert_eq!(w.on_solana(&[&stranger], refund), failed(WRONG_SEEDS));
}
