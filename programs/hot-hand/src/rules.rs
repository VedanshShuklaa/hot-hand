//! The rules of Hot Hand: one match, two players, whole numbers only.
//!
//! This follows app/src/rules.ts step by step. Both are checked against the same recorded
//! matches (tests/fixtures/matches.json), so a change here needs the same change there.
//!
//! A match moves on at bells. Before a bell each player locks one card, which the other can see
//! happen but not what it is. At the bell both cards flip and take effect at the same price: the
//! first one published at or after the bell, which nobody could know when they chose.

use anchor_lang::prelude::*;

/// Money is stored in hundredths of a cent.
pub const DOLLAR: i64 = 10_000;
/// The coin's value in the match starts at 1.0 and moves faster than the real price.
pub const ONE: i64 = 1_000_000_000;
pub const LOG_SIZE: usize = 16;

const CENT: i64 = DOLLAR / 100;
const START: i64 = 100 * DOLLAR;
const SIZE: i64 = 50 * DOLLAR;
/// What signing the devil's deal costs, and the share of the coin you hold, in percent, that playing his card adds.
const FEE: i64 = DOLLAR;
const INTEREST: i64 = 3;
const ROUNDS: u8 = 4;
const TURNS: u8 = 3;
/// How much faster than the real price the coin moves, by round.
const BOOST: [i64; ROUNDS as usize] = [300, 400, 500, 600];
/// How many times further your coin moves in the ten seconds after you play the devil's card.
const LEVERAGE: i64 = 2;
const TURN_SECS: i64 = 10;
const DEAL_SECS: i64 = 2;
const DRAFT_SECS: i64 = 11;
const SEED_SECS: i64 = 6;
/// Cards can't be locked any more this long before a bell, which leaves the time to show them.
const SHOW_SECS: i64 = 1;
/// When no price has come for this long after a bell, the match is off.
const VOID_SECS: i64 = 60;
/// Both players start with these, and get them again whenever a round's randomness is late.
const OPENING: [Card; 3] = [Card::Sell, Card::Buy, Card::Short];
const POOL: [Card; 5] = [
    Card::AllIn,
    Card::CashOut,
    Card::Short,
    Card::Steal,
    Card::Shield,
];

#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub enum Card {
    #[default]
    None,
    Buy,
    Sell,
    /// Never dealt: anyone may lock it during a turn. It does nothing, and the card on fire burns.
    Stay,
    AllIn,
    CashOut,
    Short,
    Steal,
    Shield,
    Devil,
    Debt,
}

/// Wait: the match hasn't begun. Deal: cards are landing. Turn: the coin is moving. Draft: pick a card. Over: it's done.
#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub enum Phase {
    #[default]
    Wait,
    Deal,
    Turn,
    Draft,
    Over,
}

/// How a match ended. Void: it never got going or prices stopped coming, so nobody wins.
#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub enum End {
    #[default]
    None,
    Points,
    Knockout,
    Void,
}

#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub enum Ev {
    #[default]
    None,
    Round,
    Play,
    Burn,
    Bell,
    RoundEnd,
    Offer,
    Pick,
    BurnOut,
    Over,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default)]
pub struct LogEntry {
    pub kind: Ev,
    pub who: u8,
    pub card: Card,
    pub amount: i64,
    pub taken: Card,
    pub index: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default)]
pub struct Player {
    pub cash: i64,
    /// Value of the coin held when the index was at `mark`.
    pub sol: i64,
    pub mark: i64,
    pub lev: i64,
    pub short: i64,
    pub short_mark: i64,
    pub shield: bool,
    /// The first card is the one on fire. Cards are packed to the front and the rest is
    /// `Card::None`, and the same goes for every list below.
    pub hand: [Card; 3],
    /// Has chosen for the next bell.
    pub locked: bool,
    /// What that was, once it has been shown, and the card it is aimed at.
    pub shown: Card,
    pub target: Card,
    /// What the devil is owed and has not put on a Debt card yet.
    pub owed: i64,
    /// What the Debt card being dealt or held costs when it burns.
    pub bill: i64,
    /// During the draft: two of the next three cards.
    pub basics: [Card; 2],
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default)]
pub struct Match {
    pub phase: Phase,
    pub round: u8,
    /// How many bells with cards have rung this round. After the last one only a ride is left.
    pub turn: u8,
    /// What comes next happens at the first price published at or after this, in seconds.
    pub bell: i64,
    pub price: i64,
    /// Real price and index when the round began.
    pub anchor: i64,
    pub base: i64,
    pub index: i64,
    pub players: [Player; 2],
    /// The three cards both players pick one from.
    pub offer: [Card; 3],
    pub seed: [u8; 32],
    pub winner: i8,
    pub end: End,
    /// Number of events so far. Event n is at `log[n % LOG_SIZE]`.
    pub seq: u32,
    pub log: [LogEntry; LOG_SIZE],
}

fn mul_div(a: i64, b: i128, c: i64) -> i64 {
    i64::try_from(a as i128 * b / c as i128).unwrap_or(i64::MAX)
}

// --- Lists of cards ---------------------------------------------------------

fn count(cards: &[Card]) -> usize {
    cards.iter().take_while(|c| **c != Card::None).count()
}

fn slot_of(cards: &[Card], card: Card) -> Option<usize> {
    cards
        .iter()
        .position(|c| *c == card)
        .filter(|_| card != Card::None)
}

/// Puts a card in this place and moves the rest along. There must be room for it.
fn insert(cards: &mut [Card], slot: usize, card: Card) {
    cards[slot..].rotate_right(1);
    cards[slot] = card;
}

fn take(cards: &mut [Card], slot: usize) -> Card {
    let card = std::mem::take(&mut cards[slot]);
    cards[slot..].rotate_left(1);
    card
}

impl Player {
    fn new() -> Self {
        Self {
            cash: START,
            mark: ONE,
            lev: 1,
            short_mark: ONE,
            hand: OPENING,
            ..Self::default()
        }
    }

    // --- What things are worth ----------------------------------------------

    fn sol_value(&self, index: i64) -> i64 {
        let factor = self.mark as i128 + self.lev as i128 * (index as i128 - self.mark as i128);
        let now = if factor <= 0 {
            0
        } else {
            mul_div(self.sol, factor, self.mark)
        };
        if self.shield {
            now.max(self.sol)
        } else {
            now
        }
    }

    fn short_value(&self, index: i64) -> i64 {
        let factor = 2 * self.short_mark as i128 - index as i128;
        if factor <= 0 {
            0
        } else {
            mul_div(self.short, factor, self.short_mark)
        }
    }

    // --- Moving money -------------------------------------------------------

    /// Re-values the coin at today's index so the amount can be changed.
    fn settle(&mut self, index: i64) {
        self.sol = self.sol_value(index);
        self.mark = index;
    }

    /// A shield and the devil's leverage both last until the next bell.
    fn end_turn(&mut self, index: i64) {
        self.settle(index);
        self.shield = false;
        self.lev = 1;
    }

    fn unlock(&mut self) {
        self.locked = false;
        self.shown = Card::None;
        self.target = Card::None;
    }

    fn charge(&mut self, index: i64, amount: i64) {
        self.settle(index);
        let cash = amount.min(self.cash);
        self.cash -= cash;
        self.sol = (self.sol - (amount - cash)).max(0);
    }

    fn buy(&mut self, limit: i64) -> i64 {
        let amount = limit.min(self.cash);
        self.cash -= amount;
        self.sol += amount;
        amount
    }

    fn sell(&mut self, limit: i64) -> i64 {
        let amount = limit.min(self.sol);
        self.sol -= amount;
        self.cash += amount;
        amount
    }

    /// What a card does to the money of whoever plays it. Returns how much it moved.
    fn trade(&mut self, card: Card, index: i64) -> i64 {
        match card {
            Card::Buy => self.buy(SIZE),
            Card::AllIn => self.buy(self.cash),
            Card::Devil => {
                self.lev = LEVERAGE;
                let amount = self.buy(self.cash);
                // Everything you hold now moves twice as far, so you borrowed as much again, and pay interest on it.
                self.owed += mul_div(self.sol, INTEREST as i128, 100);
                amount
            }
            Card::Sell => self.sell(SIZE),
            Card::CashOut => self.sell(self.sol),
            Card::Shield => {
                self.shield = true;
                0
            }
            Card::Short => {
                let amount = SIZE.min(self.cash);
                self.cash -= amount;
                self.short = self.short_value(index) + amount;
                self.short_mark = index;
                amount
            }
            Card::None | Card::Stay | Card::Steal | Card::Debt => 0,
        }
    }
}

impl Match {
    pub fn new(now: i64, price: i64) -> Self {
        Self {
            phase: Phase::Deal,
            bell: now + DEAL_SECS,
            price,
            anchor: price,
            base: ONE,
            index: ONE,
            players: [Player::new(), Player::new()],
            winner: -1,
            ..Self::default()
        }
    }

    pub fn worth(&self, who: usize) -> i64 {
        let p = &self.players[who];
        p.cash + p.sol_value(self.index) + p.short_value(self.index)
    }

    // --- Time ---------------------------------------------------------------

    fn write(&mut self, kind: Ev, who: usize, card: Card, amount: i64, taken: Card) {
        let entry = LogEntry {
            kind,
            who: who as u8,
            card,
            amount,
            taken,
            index: self.index,
        };
        self.log[self.seq as usize % LOG_SIZE] = entry;
        self.seq += 1;
    }

    fn note(&mut self, kind: Ev) {
        self.write(kind, 0, Card::None, 0, Card::None);
    }

    /// Two bytes of the round's randomness: three for each player, then two for the offer.
    fn roll(&self, slot: usize) -> usize {
        u16::from_le_bytes([self.seed[slot * 2], self.seed[slot * 2 + 1]]) as usize
    }

    /// Burns the first card.
    fn burn(&mut self, who: usize) {
        let index = self.index;
        let p = &mut self.players[who];
        let card = take(&mut p.hand, 0);
        let fee = if card == Card::Debt { std::mem::take(&mut p.bill) } else { 0 };
        if fee > 0 {
            p.charge(index, fee);
        }
        self.write(Ev::Burn, who, card, fee, Card::None);
    }

    fn finish(&mut self, end: End) {
        let gap = match end {
            End::Void => 0,
            _ => self.worth(0) - self.worth(1),
        };
        self.phase = Phase::Over;
        self.end = end;
        self.winner = match gap.signum() {
            1 => 0,
            -1 => 1,
            _ => -1,
        };
        let who = self.winner.max(0) as usize;
        self.write(Ev::Over, who, Card::None, 0, Card::None);
    }

    /// Ends the match with no winner.
    pub fn call_off(&mut self) {
        self.finish(End::Void);
    }

    /// Ends the match at once if anyone has nothing left.
    fn check_knockout(&mut self) {
        if self.phase != Phase::Over && (self.worth(0) < CENT || self.worth(1) < CENT) {
            self.finish(End::Knockout);
        }
    }

    fn set_price(&mut self, price: i64) {
        self.price = price;
        if self.phase != Phase::Turn {
            return;
        }
        let anchor = self.anchor as i128;
        let moved = anchor + BOOST[self.round as usize] as i128 * (price as i128 - anchor);
        self.index = mul_div(self.base, moved.max(0), self.anchor).max(self.base / 100);
        for who in 0..2 {
            let p = &mut self.players[who];
            if p.lev > 1 && p.sol > 0 && p.sol_value(self.index) == 0 {
                let lost = std::mem::take(&mut p.sol);
                self.write(Ev::BurnOut, who, Card::Devil, lost, Card::None);
            }
        }
        self.check_knockout();
    }

    fn start_round(&mut self, at: i64) {
        self.phase = Phase::Turn;
        self.turn = 0;
        self.anchor = self.price;
        self.base = self.index;
        self.bell = at + TURN_SECS;
        self.note(Ev::Round);
    }

    /// The bell: both cards flip and take effect together.
    fn flip(&mut self, at: i64) {
        let index = self.index;
        for p in &mut self.players {
            p.end_turn(index);
            // Cards leave the hands before anyone steals, so a card that is being played can't be taken.
            if let Some(slot) = slot_of(&p.hand, p.shown) {
                take(&mut p.hand, slot);
            }
        }
        // Staying or showing nothing costs the burning card, and a lock that was never shown costs one more.
        let mut burns = self.players.map(|p| match (p.shown, p.locked) {
            (Card::None, true) => 2,
            (Card::None, false) | (Card::Stay, _) => 1,
            _ => 0,
        });
        let slots = [0, 1].map(|who: usize| {
            let p = &self.players[who];
            let wanted = if p.shown == Card::Steal {
                p.target
            } else {
                Card::None
            };
            slot_of(&self.players[1 - who].hand, wanted)
        });
        let mut taken = [Card::None; 2];
        for who in 0..2 {
            let Some(slot) = slots[who] else { continue };
            if slot < burns[1 - who] {
                burns[1 - who] -= 1;
            }
            taken[who] = take(&mut self.players[1 - who].hand, slot);
        }
        for who in 0..2 {
            let p = &mut self.players[who];
            let card = p.shown;
            if taken[who] != Card::None {
                let end = count(&p.hand);
                let debt = end > 0 && p.hand[end - 1] == Card::Debt;
                insert(&mut p.hand, end - debt as usize, taken[who]);
            }
            if card != Card::None {
                let amount = p.trade(card, index);
                self.write(Ev::Play, who, card, amount, taken[who]);
            }
        }
        for who in 0..2 {
            for _ in 0..burns[who].min(count(&self.players[who].hand)) {
                self.burn(who);
            }
            self.players[who].unlock();
        }
        self.turn += 1;
        self.bell = at + TURN_SECS;
        self.note(Ev::Bell);
        self.check_knockout();
    }

    fn end_round(&mut self, at: i64) {
        let index = self.index;
        for who in 0..2 {
            self.players[who].end_turn(index);
            for _ in 0..count(&self.players[who].hand) {
                self.burn(who);
            }
            let p = &mut self.players[who];
            p.cash += p.short_value(index);
            p.short = 0;
        }
        self.note(Ev::RoundEnd);
        if self.round == ROUNDS - 1 {
            for p in &mut self.players {
                let owed = std::mem::take(&mut p.owed);
                p.charge(index, owed);
            }
            return self.finish(End::Points);
        }
        self.phase = Phase::Draft;
        self.bell = at + SEED_SECS;
        self.check_knockout();
    }

    fn deal_hands(&mut self, at: i64) {
        for who in 0..2 {
            let place = self.roll(who * 3 + 2);
            let first = self.offer[0];
            let p = &mut self.players[who];
            p.hand = OPENING;
            if first != Card::None {
                let card = if p.shown == Card::None {
                    first
                } else {
                    p.shown
                };
                let places = if p.basics[1] == Card::Debt { 2 } else { 3 };
                if card == Card::Devil {
                    p.owed += FEE;
                }
                p.hand = [p.basics[0], p.basics[1], Card::None];
                insert(&mut p.hand, place % places, card);
                self.write(Ev::Pick, who, card, 0, Card::None);
            }
            let p = &mut self.players[who];
            p.basics = Default::default();
            p.unlock();
        }
        self.phase = Phase::Deal;
        self.round += 1;
        self.turn = 0;
        self.offer = Default::default();
        self.bell = at + DEAL_SECS;
    }

    /// Brings the match up to date. Anyone may call this at any time; it only does what is due.
    /// `at` is when the price was published. Each price moves the match on by one step at most.
    pub fn advance(&mut self, now: i64, price: i64, at: i64) {
        if self.phase == Phase::Wait || self.phase == Phase::Over {
            return;
        }
        self.set_price(price);
        if self.phase == Phase::Over {
            return;
        }
        if now < self.bell || at < self.bell {
            if now >= self.bell + VOID_SECS {
                self.call_off();
            }
            return;
        }
        match self.phase {
            Phase::Deal => self.start_round(at),
            Phase::Draft => self.deal_hands(at),
            _ if self.turn < TURNS => self.flip(at),
            _ => self.end_round(at),
        }
    }

    // --- What players do ----------------------------------------------------

    fn can_play(&self, who: usize, card: Card, target: Card) -> bool {
        let p = &self.players[who];
        if self.phase != Phase::Turn || self.turn >= TURNS {
            return false;
        }
        if card == Card::Stay {
            return true;
        }
        if slot_of(&p.hand, card).is_none() {
            return false;
        }
        let sol = p.sol_value(self.index);
        match card {
            Card::Buy | Card::AllIn | Card::Short => p.cash >= CENT,
            Card::Sell | Card::CashOut => sol >= CENT,
            Card::Devil => p.cash + sol >= CENT,
            Card::Steal => {
                target != Card::Debt && slot_of(&self.players[1 - who].hand, target).is_some()
            }
            Card::Stay | Card::Shield => true,
            Card::None | Card::Debt => false,
        }
    }

    /// Numbers the bells at which cards are played or picked, in order.
    pub fn step(&self) -> u8 {
        let draft = self.phase == Phase::Draft;
        self.round * 4 + if draft { TURNS } else { self.turn }
    }

    fn last_moment(&self, now: i64) -> bool {
        now >= self.bell - SHOW_SECS
    }

    /// Writes down that this player has chosen. What they chose stays with them until they show it.
    pub fn lock(&mut self, who: usize, now: i64) -> bool {
        let p = &self.players[who];
        let open = match self.phase {
            Phase::Draft => !self.needs_cards(),
            Phase::Turn => self.turn < TURNS,
            _ => false,
        };
        if !open || p.locked || self.last_moment(now) {
            return false;
        }
        self.players[who].locked = true;
        // Nobody waits for nothing: these bells end no ride, so they ring soon after both have chosen.
        let early = self.phase == Phase::Draft || self.turn == 0;
        if early && self.players.iter().all(|p| p.locked) {
            self.bell = self.bell.min(now + SHOW_SECS + 1);
        }
        true
    }

    /// Shows a locked card, once the rival can't choose any more. Returns false if it can't be played.
    pub fn show(&mut self, who: usize, card: Card, target: Card, now: i64) -> bool {
        let p = &self.players[who];
        let safe = self.players[1 - who].locked || self.last_moment(now);
        if !p.locked || p.shown != Card::None || !safe {
            return false;
        }
        let allowed = match self.phase {
            Phase::Draft => slot_of(&self.offer, card).is_some(),
            _ => self.can_play(who, card, target),
        };
        if allowed {
            self.players[who].shown = card;
            self.players[who].target = target;
        }
        allowed
    }

    /// True while the draft is waiting for randomness.
    pub fn needs_cards(&self) -> bool {
        self.phase == Phase::Draft && self.offer[0] == Card::None
    }

    /// Delivers the round's randomness: the order of each player's Buy and Sell, and the three cards both pick from. Debt takes Buy's place.
    pub fn deal(&mut self, seed: [u8; 32], now: i64) -> bool {
        if !self.needs_cards() {
            return false;
        }
        self.seed = seed;
        let rolls: [usize; 8] = std::array::from_fn(|slot| self.roll(slot));
        for (who, p) in self.players.iter_mut().enumerate() {
            p.basics = if p.owed > 0 {
                [Card::Sell, Card::Debt]
            } else if rolls[who * 3] % 2 == 1 {
                [Card::Buy, Card::Sell]
            } else {
                [Card::Sell, Card::Buy]
            };
            if p.owed > 0 {
                p.bill = std::mem::take(&mut p.owed);
            }
        }
        let mut pool = POOL;
        let first = take(&mut pool, rolls[6] % 5);
        let second = take(&mut pool, rolls[7] % 4);
        self.offer = [first, second, Card::Devil];
        self.bell = now + DRAFT_SECS;
        self.note(Ev::Offer);
        true
    }
}
