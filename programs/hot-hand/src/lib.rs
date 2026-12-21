//! Hot Hand: two players, a bet each, one live coin price and three cards a round.
//!
//! The bets stay on Solana, in a `Duel` that no rollup ever touches. When a rival accepts, a `Table`
//! is made for this one match and moved to MagicBlock's Private Ephemeral Rollup, where the whole
//! match is played. Each player also gets a `Pick` there that only their browser can read: the card
//! they locked waits in it until both have chosen. When the match is over the table comes back, and
//! the same transaction pays the winner.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_lang::{derive_program_address, InstructionData};
use ephemeral_rollups_sdk::access_control::instructions::CreateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG,
    TX_MESSAGE_FLAG,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::consts::{
    DELEGATION_PROGRAM_ID, EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID,
};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::crank::hydra::{
    ephemeral as hydra, find_ephemeral_crank_pda, CreateArgs,
};
use ephemeral_rollups_sdk::ephem::{CallHandler, MagicIntentBundleBuilder};
use ephemeral_rollups_sdk::pda::MAGIC_FEE_VAULT_TAG;
use ephemeral_rollups_sdk::vrf::consts::program_identity_pubkey;
use ephemeral_rollups_sdk::vrf::instructions::{
    create_request_randomness_ix_const, RequestRandomnessParams,
};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;
use ephemeral_rollups_sdk::{ActionArgs, ShortAccountMeta};
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use solana_sha256_hasher::hashv;

pub mod oracle;
pub mod rules;

use rules::{Card, Match, Phase};

declare_id!("HsapXhzDH9xagDUGFTXAFKXNUfGpDxjaKDpdU2tfiw7U");

pub const DUEL: &[u8] = b"duel";
pub const TABLE: &[u8] = b"table";
pub const PICK: &[u8] = b"pick";

/// The smallest bet, in lamports. Solana refuses to pay less than this to an empty wallet.
pub const MIN_STAKE: u64 = 1_000_000;
/// The biggest bet: one SOL.
pub const MAX_STAKE: u64 = 1_000_000_000;
/// Stands for "any coin": the rollup draws one when both players are there.
pub const RANDOM_COIN: u8 = 255;
/// When a match hasn't come back from the rollup this many seconds after it was accepted, both
/// players can have their bets back.
pub const REFUND_AFTER: i64 = 3_600;

/// Both players have this many seconds to turn up, counted from the first one who does.
const START_SECS: i64 = 60;
/// A match starts at a price no older than this.
const FRESH_SECS: i64 = 5;
/// Randomness that hasn't come after this many seconds may be asked for again.
const ASK_AGAIN: i64 = 2;
/// A finished match stays on the rollup this long, so that both browsers get to see how it ended.
const LINGER_SECS: i64 = 3;

/// Rollup slots between two ticks of the crank, about half a second.
const CRANK_SLOTS: u64 = 50;
/// Enough ticks for ten minutes. A match takes less than four, and ends its own crank.
const CRANK_TICKS: u64 = 1_200;
/// Lamports a table brings along for its crank and its payout. What is left goes back.
pub const TABLE_FUND: u64 = 200_000;
/// Lamports a pick brings along to pay for its permission on the rollup.
pub const PICK_FUND: u64 =
    ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32);
/// What paying out may cost in compute.
const SETTLE_UNITS: u32 = 100_000;

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&ID);

/// Every table goes to this rollup: MagicBlock's private one on devnet, which runs in a TEE and only
/// shows an account to the keys its permission lists. Whoever runs a rollup decides what comes back
/// from it, so a player must not be able to choose one of their own.
#[cfg(not(feature = "local"))]
pub const ROLLUP: Pubkey = pubkey!("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
/// A rollup on your own machine.
#[cfg(feature = "local")]
pub const ROLLUP: Pubkey = pubkey!("mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev");

/// Where this rollup collects its fees.
pub const FEE_VAULT: Pubkey = Pubkey::new_from_array(
    derive_program_address(
        &[MAGIC_FEE_VAULT_TAG, ROLLUP.as_array()],
        DELEGATION_PROGRAM_ID.as_array(),
    )
    .0,
);

/// Randomness must come from this queue: anyone can make a queue of their own and choose its numbers.
#[cfg(not(feature = "local"))]
pub const QUEUE: Pubkey = ephemeral_rollups_sdk::vrf::consts::DEFAULT_EPHEMERAL_QUEUE;
/// A rollup on your own machine answers on the test queue.
#[cfg(feature = "local")]
pub const QUEUE: Pubkey = ephemeral_rollups_sdk::vrf::consts::DEFAULT_EPHEMERAL_TEST_QUEUE;

fn now() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp)
}

#[ephemeral]
#[program]
pub mod hot_hand {
    use super::*;

    // --- On Solana: the bets -------------------------------------------------

    /// Offers a duel and puts down the first bet. `key` is the key the player's browser plays with.
    /// `invite` is the key in the link for a friend, or zero when anyone may accept.
    pub fn create(
        ctx: Context<Create>,
        id: u64,
        coin: u8,
        stake: u64,
        key: Pubkey,
        invite: Pubkey,
    ) -> Result<()> {
        let listed = (coin as usize) < oracle::FEEDS.len() || coin == RANDOM_COIN;
        require!(listed, Refused::Coin);
        require!((MIN_STAKE..=MAX_STAKE).contains(&stake), Refused::Stake);
        let a = ctx.accounts;
        bet(
            &a.creator,
            &a.duel.to_account_info(),
            &a.system_program,
            stake,
        )?;
        a.duel.set_inner(Duel {
            stage: Stage::Open,
            bump: ctx.bumps.duel,
            coin,
            id,
            stake,
            players: [a.creator.key(), Pubkey::default()],
            key,
            invite,
            accepted: 0,
        });
        Ok(())
    }

    /// Takes back a duel that nobody has accepted, with the bet.
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        require!(ctx.accounts.duel.stage == Stage::Open, Refused::Taken);
        Ok(())
    }

    /// Accepts a duel with the same bet, and moves a new table for it to the rollup. The coin and
    /// the bet are what the player saw, in case the duel isn't what it was any more.
    pub fn accept(ctx: Context<Accept>, coin: u8, stake: u64, key: Pubkey) -> Result<()> {
        let a = ctx.accounts;
        require!(a.duel.stage == Stage::Open, Refused::Taken);
        let same = a.duel.coin == coin && a.duel.stake == stake;
        require!(same, Refused::Changed);
        let invited = a.duel.invite == Pubkey::default() || a.duel.invite == a.invite.key();
        require!(invited, Refused::NotInvited);

        bet(
            &a.rival,
            &a.duel.to_account_info(),
            &a.system_program,
            stake,
        )?;
        bet(&a.rival, &a.table, &a.system_program, TABLE_FUND)?;
        bet(&a.rival, &a.pick0, &a.system_program, PICK_FUND)?;
        bet(&a.rival, &a.pick1, &a.system_program, PICK_FUND)?;
        a.duel.stage = Stage::Playing;
        a.duel.players[1] = a.rival.key();
        a.duel.accepted = now()?;

        let table = Table {
            duel: a.duel.key(),
            bump: ctx.bumps.table,
            coin,
            wallets: a.duel.players,
            keys: [a.duel.key, key],
            ready: [false; 2],
            since: 0,
            asked: 0,
            over: 0,
            game: Match::default(),
        };
        table.try_serialize(&mut &mut a.table.try_borrow_mut_data()?[..])?;
        let config = || DelegateConfig {
            validator: Some(ROLLUP),
            ..Default::default()
        };
        let place = a.table.key();
        for (who, (pick, bump)) in [(&a.pick0, ctx.bumps.pick0), (&a.pick1, ctx.bumps.pick1)]
            .into_iter()
            .enumerate()
        {
            let pick_data = Pick {
                table: place,
                bump,
                who: who as u8,
                key: table.keys[who],
                step: 0,
                card: Card::None,
                target: Card::None,
                at: 0,
            };
            pick_data.try_serialize(&mut &mut pick.try_borrow_mut_data()?[..])?;
        }
        a.delegate_table(&a.rival, &[TABLE, table.duel.as_ref()], config())?;
        a.delegate_pick0(&a.rival, &[PICK, place.as_ref(), &[0]], config())?;
        a.delegate_pick1(&a.rival, &[PICK, place.as_ref(), &[1]], config())?;
        Ok(())
    }

    /// Pays out a finished match. The rollup calls this when the table comes back, and anyone else
    /// may: the result can only come from the match's own table.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.table.game.phase == Phase::Over, Refused::NotOver);
        match a.duel.stage {
            Stage::Playing => match a.table.game.winner {
                0 => a.duel.pay(&a.creator, 2)?,
                1 => a.duel.pay(&a.rival, 2)?,
                _ => {
                    a.duel.pay(&a.creator, 1)?;
                    a.duel.pay(&a.rival, 1)?;
                }
            },
            // The bets are back already, so this only clears up.
            Stage::Refunded => {}
            Stage::Open => return err!(Refused::NotNow),
        }
        Ok(())
    }

    /// Gives both bets back when a match has been gone for an hour and no result came back.
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.duel.stage == Stage::Playing, Refused::NotNow);
        require!(now()? >= a.duel.accepted + REFUND_AFTER, Refused::NotNow);
        let table = Table::try_deserialize(&mut &a.table.try_borrow_data()?[..])?;
        require!(table.game.phase != Phase::Over, Refused::Over);
        a.duel.pay(&a.creator, 1)?;
        a.duel.pay(&a.rival, 1)?;
        a.duel.stage = Stage::Refunded;
        Ok(())
    }

    // --- On the rollup: the match --------------------------------------------

    /// Says a player is at the table, and makes their pick private: from here on only their browser
    /// can read it. The match starts with the first tick after both are there.
    pub fn ready(ctx: Context<Ready>) -> Result<()> {
        let a = ctx.accounts;
        let who = a.pick.who as usize;
        require!(a.table.keys[who] == a.player.key(), Refused::NoSeat);
        let made = *a.permission.owner == PERMISSION_PROGRAM_ID && !a.permission.data_is_empty();
        if !made {
            let place = a.table.key();
            let seeds: &[&[u8]] = &[PICK, place.as_ref(), &[a.pick.who], &[a.pick.bump]];
            CreateEphemeralPermissionCpi {
                payer: a.pick.to_account_info(),
                permissioned_account: a.pick.to_account_info(),
                permission: a.permission.to_account_info(),
                vault: a.vault.to_account_info(),
                magic_program: a.magic_program.to_account_info(),
                permission_program: a.permission_program.to_account_info(),
                args: EphemeralMembersArgs {
                    is_private: true,
                    members: vec![Member {
                        flags: TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG,
                        pubkey: a.player.key(),
                    }],
                },
            }
            .invoke_signed(&[seeds])?;
        }
        let table = &mut a.table;
        require!(table.game.phase == Phase::Wait, Refused::NotNow);
        table.ready[who] = true;
        if table.since == 0 {
            table.since = now()?;
        }
        Ok(())
    }

    /// Locks a card for the bell numbered `step`. It goes into the player's private pick, where the
    /// rival can't read it; the table only learns that they have locked. The first tick after both
    /// have locked, or just before the bell, turns both cards over. A lock can be changed until then.
    pub fn lock(ctx: Context<Lock>, step: u8, card: Card, target: Card) -> Result<()> {
        let a = ctx.accounts;
        // Without its permission a pick is public, and the card would be out in the open.
        let private = *a.permission.owner == PERMISSION_PROGRAM_ID && !a.permission.data_is_empty();
        require!(private, Refused::NotPrivate);
        let pick = &mut a.pick;
        pick.step = step;
        pick.card = card;
        pick.target = target;
        pick.at = now()?;
        Ok(())
    }

    /// Brings the match up to date. Anyone may call it; it only does what is due.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        let now = now()?;
        let table = &mut ctx.accounts.table;
        // Without a price nothing moves on, and the rules call a match off that waits too long.
        let price = oracle::read(&ctx.accounts.feed);
        let (price, at) = price.unwrap_or((table.game.price, 0));
        if table.game.phase != Phase::Wait {
            table.take([&ctx.accounts.pick0, &ctx.accounts.pick1], now);
            table.game.advance(now, price, at);
        } else if table.ready == [true; 2] && table.coin != RANDOM_COIN && now - at <= FRESH_SECS {
            table.game = Match::new(now, price);
        } else if table.since > 0 && now >= table.since + START_SECS {
            table.game.call_off();
        }
        if table.game.phase == Phase::Over && table.over == 0 {
            table.over = now;
        }
        Ok(())
    }

    /// Asks for randomness if the match is waiting for some: the cards of the next round, or the
    /// coin. Anyone may call it.
    pub fn roll(ctx: Context<Roll>) -> Result<()> {
        let now = now()?;
        let table = &mut ctx.accounts.table;
        let Some(what) = table.wants() else {
            return Ok(());
        };
        if now < table.asked + ASK_AGAIN {
            return Ok(());
        }
        table.asked = now;
        let request = RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: ID,
            callback_discriminator: instruction::Deal::DISCRIMINATOR.to_vec(),
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: table.key(),
                is_signer: false,
                is_writable: true,
            }]),
            caller_seed: hashv(&[table.key().as_ref(), &[what]]).to_bytes(),
            callback_args: Some(vec![what]),
        };
        let request = create_request_randomness_ix_const(request, PROGRAM_IDENTITY);
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &request)?;
        Ok(())
    }

    /// The randomness arrives. An answer to anything but the present question changes nothing.
    pub fn deal(ctx: Context<Deal>, randomness: [u8; 32], what: u8) -> Result<()> {
        let table = &mut ctx.accounts.table;
        if table.wants() != Some(what) {
            return Ok(());
        }
        if what == RANDOM_COIN {
            let roll = u16::from_le_bytes([randomness[0], randomness[1]]);
            table.coin = (roll as usize % oracle::FEEDS.len()) as u8;
        } else {
            table.game.deal(randomness, now()?);
        }
        Ok(())
    }

    /// Schedules ticks, so that the match goes on, ends and pays out even if both browsers are
    /// closed. Anyone may call it, once a match, as soon as the coin is known.
    pub fn wind(ctx: Context<Wind>) -> Result<()> {
        let a = ctx.accounts;
        let table = &a.table;
        let feed = oracle::FEEDS.get(table.coin as usize);
        let feed = feed.ok_or(Refused::NotNow)?.to_bytes();
        require!(table.game.phase != Phase::Over, Refused::NotNow);
        let me = table.key().to_bytes();
        let finish = [
            SchedMeta::writable(me),
            SchedMeta::writable(a.crank.key().to_bytes()),
            SchedMeta::writable(EPHEMERAL_VAULT_ID.to_bytes()),
            SchedMeta::writable(FEE_VAULT.to_bytes()),
            SchedMeta::readonly(hydra_api::ephemeral::ID.to_bytes()),
            SchedMeta::readonly(ID.to_bytes()),
            SchedMeta::readonly(MAGIC_PROGRAM_ID.to_bytes()),
            SchedMeta::writable(ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID.to_bytes()),
        ];
        hydra::create(
            &table.to_account_info(),
            &a.crank,
            &a.vault,
            &a.magic_program,
            &CreateArgs {
                seed: CRANK_SEED,
                // Only the table itself can end it, which `finish` does.
                authority: me,
                start_slot: Clock::get()?.slot + CRANK_SLOTS,
                interval_slots: CRANK_SLOTS,
                remaining: CRANK_TICKS,
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[
                    ScheduledIx {
                        program_id: ID.to_bytes(),
                        metas: &[
                            SchedMeta::writable(me),
                            SchedMeta::readonly(feed),
                            SchedMeta::readonly(pick_address(&table.key(), 0).to_bytes()),
                            SchedMeta::readonly(pick_address(&table.key(), 1).to_bytes()),
                        ],
                        data: &instruction::Tick {}.data(),
                    },
                    ScheduledIx {
                        program_id: ID.to_bytes(),
                        metas: &finish,
                        data: &instruction::Finish {}.data(),
                    },
                ],
            },
            &[&[TABLE, table.duel.as_ref(), &[table.bump]]],
        )?;
        Ok(())
    }

    /// Sends a finished match back to Solana and has it paid out there. Does nothing while the
    /// match is going on. Anyone may call it.
    pub fn finish(ctx: Context<Finish>) -> Result<()> {
        let a = ctx.accounts;
        let table = Table::try_deserialize(&mut &a.table.try_borrow_data()?[..])?;
        if table.over == 0 || now()? < table.over + LINGER_SECS {
            return Ok(());
        }
        let seeds: &[&[&[u8]]] = &[&[TABLE, table.duel.as_ref(), &[table.bump]]];
        let me = a.table.to_account_info();
        if *a.crank.owner == crank_program() {
            hydra::cancel(&me, &a.crank, &me, &a.vault, &a.magic_program, seeds)?;
        }
        let [creator, rival] = table.wallets;
        let touched = [table.duel, a.table.key(), creator, rival];
        let settle = CallHandler {
            destination_program: ID,
            accounts: touched
                .map(|key| ShortAccountMeta {
                    pubkey: key.to_bytes().into(),
                    is_writable: true,
                })
                .to_vec(),
            args: ActionArgs::new(instruction::Settle {}.data()),
            escrow_authority: me.clone(),
            compute_units: SETTLE_UNITS,
        };
        MagicIntentBundleBuilder::new(
            me.clone(),
            a.magic_context.to_account_info(),
            a.magic_program.to_account_info(),
        )
        .magic_fee_vault(a.magic_fee_vault.to_account_info())
        .commit_and_undelegate(&[me])
        .add_post_undelegate_actions([settle])
        .build_and_invoke_signed(seeds)?;
        Ok(())
    }
}

/// A table only ever has one crank.
const CRANK_SEED: [u8; 32] = [0; 32];

fn crank_program() -> Pubkey {
    Pubkey::new_from_array(hydra_api::ephemeral::ID.to_bytes())
}

/// Where a player's pick is.
pub fn pick_address(table: &Pubkey, who: u8) -> Pubkey {
    Pubkey::find_program_address(&[PICK, table.as_ref(), &[who]], &ID).0
}

/// The account with a table's scheduled ticks.
pub fn crank_address(table: &Pubkey) -> Pubkey {
    let crank = find_ephemeral_crank_pda(&table.to_bytes(), &CRANK_SEED).0;
    Pubkey::new_from_array(crank.to_bytes())
}

fn bet<'info>(
    from: &Signer<'info>,
    to: &AccountInfo<'info>,
    system: &Program<'info, System>,
    lamports: u64,
) -> Result<()> {
    let accounts = Transfer {
        from: from.to_account_info(),
        to: to.clone(),
    };
    transfer(CpiContext::new(system.key(), accounts), lamports)
}

#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub enum Stage {
    /// Waiting for someone to accept.
    #[default]
    Open,
    Playing,
    /// Both bets are back, but the table isn't yet.
    Refunded,
}

/// An agreement between two wallets, and their money. It never leaves Solana.
#[account]
#[derive(InitSpace)]
pub struct Duel {
    pub stage: Stage,
    pub bump: u8,
    /// Its place in `oracle::FEEDS`, or `RANDOM_COIN`.
    pub coin: u8,
    pub id: u64,
    /// What each player bets, in lamports.
    pub stake: u64,
    /// The wallets of the one who offered the duel and the one who accepted it.
    pub players: [Pubkey; 2],
    /// The key the first player's browser plays with.
    pub key: Pubkey,
    /// Whoever accepts has to sign with this key too. Zero lets anyone in.
    pub invite: Pubkey,
    /// When it was accepted.
    pub accepted: i64,
}

/// Money only moves out of a duel through these two.
trait Pays<'info> {
    fn pay(&self, to: &AccountInfo<'info>, stakes: u64) -> Result<()>;
}

impl<'info> Pays<'info> for Account<'info, Duel> {
    /// Pays one or both bets to a wallet.
    fn pay(&self, to: &AccountInfo<'info>, stakes: u64) -> Result<()> {
        self.sub_lamports(stakes * self.stake)?;
        to.add_lamports(stakes * self.stake)?;
        Ok(())
    }
}

/// One match. It lives on the rollup from the moment the duel is accepted until it is over.
#[account]
#[derive(InitSpace)]
pub struct Table {
    pub duel: Pubkey,
    pub bump: u8,
    /// Its place in `oracle::FEEDS`, or `RANDOM_COIN` until it has been drawn.
    pub coin: u8,
    pub wallets: [Pubkey; 2],
    /// The keys both browsers play with. They can play cards and nothing else.
    pub keys: [Pubkey; 2],
    pub ready: [bool; 2],
    /// When the first player turned up.
    pub since: i64,
    /// When randomness was last asked for.
    pub asked: i64,
    /// When the match was seen to be over.
    pub over: i64,
    pub game: Match,
}

/// A player's card for the next bell. On the rollup only that player's browser can read it.
#[account]
#[derive(InitSpace)]
pub struct Pick {
    pub table: Pubkey,
    pub bump: u8,
    pub who: u8,
    /// The key the player's browser plays with. It alone can lock, and read, this pick.
    pub key: Pubkey,
    /// The bell the card is for.
    pub step: u8,
    pub card: Card,
    pub target: Card,
    /// When it was locked. Zero before the first lock.
    pub at: i64,
}

impl Table {
    /// Takes the cards locked in both picks. A lock counts from the moment it was made, and both
    /// cards are turned over once neither player can choose any more.
    fn take(&mut self, picks: [&Pick; 2], now: i64) {
        let step = self.game.step();
        for (who, pick) in picks.iter().enumerate() {
            if pick.at > 0 && pick.step == step && !self.game.players[who].locked {
                self.game.lock(who, pick.at);
            }
        }
        for (who, pick) in picks.iter().enumerate() {
            let player = &self.game.players[who];
            if pick.step == step && player.locked && player.shown == Card::None {
                self.game.show(who, pick.card, pick.target, now);
            }
        }
    }

    /// What randomness is needed for now: the cards after this round, or the coin.
    fn wants(&self) -> Option<u8> {
        let drawing = self.game.phase == Phase::Wait && self.ready == [true; 2];
        if drawing && self.coin == RANDOM_COIN {
            return Some(RANDOM_COIN);
        }
        self.game.needs_cards().then_some(self.game.round)
    }
}

#[error_code]
pub enum Refused {
    #[msg("That bet is too small or too big")]
    Stake,
    #[msg("That coin isn't on the list")]
    Coin,
    #[msg("Someone has accepted this duel already")]
    Taken,
    #[msg("This duel isn't the one you looked at")]
    Changed,
    #[msg("This duel is for a friend who has the link")]
    NotInvited,
    #[msg("You have no seat at this table")]
    NoSeat,
    #[msg("That isn't allowed right now")]
    NotNow,
    #[msg("That was meant for another turn")]
    WrongTurn,
    #[msg("Your pick isn't private yet")]
    NotPrivate,
    #[msg("That is the price of another coin")]
    WrongCoin,
    #[msg("The match isn't over")]
    NotOver,
    #[msg("The match is over, so it has to be paid out")]
    Over,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct Create<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        init, payer = creator, space = 8 + Duel::INIT_SPACE,
        seeds = [DUEL, creator.key().as_ref(), &id.to_le_bytes()], bump
    )]
    pub duel: Account<'info, Duel>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut, address = duel.players[0])]
    pub creator: Signer<'info>,
    #[account(mut, close = creator)]
    pub duel: Account<'info, Duel>,
}

#[delegate]
#[derive(Accounts)]
pub struct Accept<'info> {
    #[account(mut)]
    pub rival: Signer<'info>,
    /// The key from the link. When anyone may accept, this can be the player's own wallet.
    pub invite: Signer<'info>,
    #[account(mut)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: made here, filled in by the instruction and moved to the rollup.
    #[account(
        init, del, payer = rival, space = 8 + Table::INIT_SPACE, owner = crate::ID,
        seeds = [TABLE, duel.key().as_ref()], bump
    )]
    pub table: UncheckedAccount<'info>,
    /// CHECK: made here, filled in by the instruction and moved to the rollup.
    #[account(
        init, del, payer = rival, space = 8 + Pick::INIT_SPACE, owner = crate::ID,
        seeds = [PICK, table.key().as_ref(), &[0]], bump
    )]
    pub pick0: UncheckedAccount<'info>,
    /// CHECK: made here, filled in by the instruction and moved to the rollup.
    #[account(
        init, del, payer = rival, space = 8 + Pick::INIT_SPACE, owner = crate::ID,
        seeds = [PICK, table.key().as_ref(), &[1]], bump
    )]
    pub pick1: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, close = creator)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, close = rival, seeds = [TABLE, duel.key().as_ref()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: one of the duel's two wallets.
    #[account(mut, address = duel.players[0])]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: one of the duel's two wallets.
    #[account(mut, address = duel.players[1])]
    pub rival: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: found by its seeds. While it is on the rollup the delegation program owns it, and it
    /// holds what the rollup last sent back.
    #[account(seeds = [TABLE, duel.key().as_ref()], bump)]
    pub table: UncheckedAccount<'info>,
    /// CHECK: one of the duel's two wallets.
    #[account(mut, address = duel.players[0])]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: one of the duel's two wallets.
    #[account(mut, address = duel.players[1])]
    pub rival: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Ready<'info> {
    pub player: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    /// The player's own pick. It pays for its permission.
    #[account(mut, seeds = [PICK, table.key().as_ref(), &[pick.who]], bump = pick.bump)]
    pub pick: Box<Account<'info, Pick>>,
    /// CHECK: the permission program checks the address.
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Lock<'info> {
    pub player: Signer<'info>,
    #[account(mut, constraint = pick.key == player.key() @ Refused::NoSeat)]
    pub pick: Box<Account<'info, Pick>>,
    /// CHECK: read by the instruction, which needs it to exist.
    #[account(address = EphemeralPermission::find_pda(&pick.key()).0)]
    pub permission: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Tick<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the owner is fixed, the address has to be the coin's, and the contents are checked
    /// when read. Before the coin is drawn its price isn't used.
    #[account(
        owner = oracle::PROGRAM,
        constraint = table.coin == RANDOM_COIN
            || oracle::FEEDS.get(table.coin as usize) == Some(feed.key) @ Refused::WrongCoin
    )]
    pub feed: UncheckedAccount<'info>,
    #[account(seeds = [PICK, table.key().as_ref(), &[0]], bump = pick0.bump)]
    pub pick0: Box<Account<'info, Pick>>,
    #[account(seeds = [PICK, table.key().as_ref(), &[1]], bump = pick1.bump)]
    pub pick1: Box<Account<'info, Pick>>,
}

#[vrf]
#[derive(Accounts)]
pub struct Roll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the address is fixed.
    #[account(mut, address = QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct Deal<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
}

#[derive(Accounts)]
pub struct Wind<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the crank program derives the address from the table.
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(address = crank_program())]
    pub hydra: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct Finish<'info> {
    /// CHECK: read by the instruction. Anchor must not write to it after it has been sent back.
    #[account(mut, owner = crate::ID)]
    pub table: UncheckedAccount<'info>,
    /// CHECK: the address is derived from the table. It is empty if nobody wound the crank.
    #[account(mut, address = crank_address(table.key))]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(mut, address = FEE_VAULT)]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: the address is fixed.
    #[account(address = crank_program())]
    pub hydra: UncheckedAccount<'info>,
    /// CHECK: this program, which pays out on Solana.
    #[account(address = crate::ID)]
    pub program: UncheckedAccount<'info>,
}
