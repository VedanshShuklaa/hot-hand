//! An in-process Solana and rollup with the built program on both. Build it first:
//! `cargo build-sbf --manifest-path programs/hot-hand/Cargo.toml --features local --sbf-out-dir target/local`
#![allow(dead_code)]

use anchor_lang::{
    error::ErrorCode, prelude::Pubkey, system_program, AccountDeserialize, InstructionData,
    ToAccountMetas,
};
use ephemeral_rollups_sdk::{
    consts::{DELEGATION_PROGRAM_ID, EPHEMERAL_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID},
    pda::{
        delegate_buffer_pda_from_delegated_account_and_owner_program,
        delegation_metadata_pda_from_delegated_account,
        delegation_record_pda_from_delegated_account,
    },
    vrf::consts::VRF_PROGRAM_ID,
};
use hot_hand::{
    accounts, crank_address, fingerprint, instruction, oracle,
    rules::{Card, Match, Phase},
    Duel, Refused, Table, DUEL, FEE_VAULT, QUEUE, ROLLUP, TABLE,
};
use magicsvm::{MagicSVM, TransactionTarget};
use solana_account::Account;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{error::InstructionError, AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use solana_transaction_error::TransactionError;

const PROGRAM: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/local/hot_hand.so");
const HYDRA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/hydra_ephemeral.so");
/// The price account as it was on the devnet rollup.
const FEED: &[u8] = include_bytes!("../../fixtures/feed.bin");
const SLOT_HASHES: Pubkey = Pubkey::from_str_const("SysvarS1otHashes111111111111111111111111111");
const INSTRUCTIONS: Pubkey = Pubkey::from_str_const("Sysvar1nstructions1111111111111111111111111");

pub const SOL: u8 = 0;
pub const BTC: u8 = 1;
pub const STAKE: u64 = 50_000_000;
pub const RICH: u64 = 5_000_000_000;
pub const ANYONE: Pubkey = Pubkey::new_from_array([0; 32]);
pub const NOW: i64 = 1_797_353_640;
pub const PRICE: i64 = 5_558_195_782;

pub type Sent = Result<(), TransactionError>;

pub fn address(key: Pubkey) -> Address {
    Address::new_from_array(key.to_bytes())
}

pub fn key(signer: &Keypair) -> Pubkey {
    Pubkey::new_from_array(signer.pubkey().to_bytes())
}

pub fn ix(data: impl InstructionData, accounts: impl ToAccountMetas) -> Instruction {
    let accounts = accounts.to_account_metas(None).into_iter();
    Instruction {
        program_id: address(hot_hand::ID),
        accounts: accounts
            .map(|m| AccountMeta {
                pubkey: address(m.pubkey),
                is_signer: m.is_signer,
                is_writable: m.is_writable,
            })
            .collect(),
        data: data.data(),
    }
}

pub fn failed(code: u32) -> Sent {
    let error = InstructionError::Custom(code);
    Err(TransactionError::InstructionError(0, error))
}

pub fn refused(why: Refused) -> Sent {
    failed(why.into())
}

/// The account isn't the one the program insists on.
pub const WRONG_ADDRESS: u32 = ErrorCode::ConstraintAddress as u32;
pub const WRONG_OWNER: u32 = ErrorCode::ConstraintOwner as u32;
pub const WRONG_SEEDS: u32 = ErrorCode::ConstraintSeeds as u32;
pub const MISSING: u32 = ErrorCode::AccountNotInitialized as u32;

pub struct World {
    pub svm: MagicSVM,
    /// With 5 SOL each.
    pub wallets: [Keypair; 2],
    /// Keys a browser would make: never funded, never seen before.
    pub keys: [Keypair; 2],
    /// Someone else, also with 5 SOL.
    pub stranger: Keypair,
    pub id: u64,
    pub now: i64,
    pub price: i64,
    /// What each player has locked, for showing it later.
    pub locked: [Option<(u8, Card, Card)>; 2],
}

impl World {
    /// Nobody has made a duel yet.
    pub fn new() -> Self {
        let mut svm = MagicSVM::new();
        assert_eq!(svm.validator_identity(), address(ROLLUP));
        for (id, file) in [
            (address(hot_hand::ID), PROGRAM),
            (hydra_api::ephemeral::ID, HYDRA),
        ] {
            svm.add_program_from_file(id, file)
                .unwrap_or_else(|e| panic!("{file}: {e}. Build it first, see world/mod.rs."));
        }
        let mut w = Self {
            svm,
            wallets: [Keypair::new(), Keypair::new()],
            keys: [Keypair::new(), Keypair::new()],
            stranger: Keypair::new(),
            id: 7,
            now: NOW,
            price: PRICE,
            locked: [None; 2],
        };
        for who in [&w.wallets[0], &w.wallets[1], &w.stranger] {
            w.svm.airdrop(&who.pubkey(), RICH).unwrap();
        }
        w.go(0, PRICE);
        w
    }

    /// A duel about SOL that anyone may accept.
    pub fn offered() -> Self {
        let mut w = Self::new();
        w.create(SOL, STAKE, ANYONE).unwrap();
        w
    }

    /// Both bets are down and the table is on the rollup.
    pub fn accepted_for(coin: u8) -> Self {
        let mut w = Self::new();
        w.create(coin, STAKE, ANYONE).unwrap();
        w.accept(coin, STAKE).unwrap();
        w
    }

    pub fn accepted() -> Self {
        Self::accepted_for(SOL)
    }

    /// The cards are landing.
    pub fn started() -> Self {
        let mut w = Self::accepted();
        w.ready(0).unwrap();
        w.ready(1).unwrap();
        w.tick().unwrap();
        assert_eq!(w.game().phase, Phase::Deal);
        w
    }

    /// The first turn is running.
    pub fn playing() -> Self {
        let mut w = Self::started();
        w.go(2, PRICE);
        w.tick().unwrap();
        assert_eq!(w.game().phase, Phase::Turn);
        w
    }

    /// Nobody played a card in the first round, and the next hands are about to be dealt.
    pub fn drafting() -> Self {
        let mut w = Self::playing();
        while w.game().phase == Phase::Turn {
            w.bell();
        }
        assert_eq!(w.game().phase, Phase::Draft);
        w
    }

    /// The match is over on the rollup, long enough ago to be sent back. The first player bought
    /// before the coin rose.
    pub fn won() -> Self {
        let mut w = Self::playing();
        w.choose(0, Card::Buy, Card::None);
        w.bell();
        w.end(PRICE + PRICE / 1000);
        assert_eq!(w.game().winner, 0);
        w
    }

    pub fn drawn() -> Self {
        let mut w = Self::playing();
        w.end(PRICE);
        assert_eq!(w.game().winner, -1);
        w
    }

    // --- Time -----------------------------------------------------------------

    /// Lets time pass, with the oracle reporting this price for every coin at the end of it.
    pub fn go(&mut self, seconds: i64, price: i64) {
        self.now += seconds;
        self.price = price;
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = self.now;
        self.svm.set_sysvar(&clock);
        for feed in oracle::FEEDS {
            self.report(feed, oracle::PROGRAM, self.now);
        }
    }

    pub fn report(&mut self, feed: Pubkey, owner: Pubkey, published: i64) {
        let mut data = FEED.to_vec();
        data[73..81].copy_from_slice(&self.price.to_le_bytes());
        data[93..101].copy_from_slice(&published.to_le_bytes());
        let account = Account {
            lamports: 1_000_000_000,
            data,
            owner: address(owner),
            executable: false,
            rent_epoch: 0,
        };
        self.svm.set_account(address(feed), account).unwrap();
    }

    /// Goes to the next bell and rings it.
    pub fn bell(&mut self) {
        let wait = self.game().bell - self.now;
        self.go(wait, self.price);
        self.tick().unwrap();
    }

    /// Plays on at this price, with nobody doing anything, until the match is over and may be sent back.
    pub fn end(&mut self, price: i64) {
        self.price = price;
        while self.game().phase != Phase::Over {
            self.bell();
        }
        self.go(3, price);
    }

    // --- Sending --------------------------------------------------------------

    pub fn send_to(
        &mut self,
        target: TransactionTarget,
        signers: &[&Keypair],
        ixs: &[Instruction],
    ) -> Sent {
        self.svm.expire_blockhash_for(target);
        let message = Message::new(ixs, Some(&signers[0].pubkey()));
        let tx = Transaction::new(signers, message, self.svm.latest_blockhash_for(target));
        match self.svm.send_transaction_to(target, tx) {
            Ok(_) => Ok(()),
            Err(failed) => Err(failed.err),
        }
    }

    pub fn on_solana(&mut self, signers: &[&Keypair], it: Instruction) -> Sent {
        self.send_to(TransactionTarget::Base, signers, &[it])
    }

    pub fn on_rollup(&mut self, signer: &Keypair, ixs: &[Instruction]) -> Sent {
        self.send_to(TransactionTarget::Ephemeral, &[signer], ixs)
    }

    pub fn wallet(&self, who: usize) -> Keypair {
        self.wallets[who].insecure_clone()
    }

    pub fn browser(&self, who: usize) -> Keypair {
        self.keys[who].insecure_clone()
    }

    // --- The duel, on Solana --------------------------------------------------

    pub fn duel_at(&self, id: u64) -> Pubkey {
        let creator = key(&self.wallets[0]);
        let seeds = [DUEL, creator.as_ref(), &id.to_le_bytes()];
        Pubkey::find_program_address(&seeds, &hot_hand::ID).0
    }

    pub fn duel(&self) -> Pubkey {
        self.duel_at(self.id)
    }

    pub fn table(&self) -> Pubkey {
        let seeds = [TABLE, &self.duel().to_bytes()];
        Pubkey::find_program_address(&seeds, &hot_hand::ID).0
    }

    pub fn create(&mut self, coin: u8, stake: u64, invite: Pubkey) -> Sent {
        let creator = self.wallet(0);
        let data = instruction::Create {
            id: self.id,
            coin,
            stake,
            key: key(&self.keys[0]),
            invite,
        };
        let accounts = accounts::Create {
            creator: key(&creator),
            duel: self.duel(),
            system_program: system_program::ID,
        };
        self.on_solana(&[&creator], ix(data, accounts))
    }

    pub fn accept(&mut self, coin: u8, stake: u64) -> Sent {
        let rival = self.wallet(1);
        self.accept_as(&rival, None, coin, stake)
    }

    pub fn accept_as(
        &mut self,
        rival: &Keypair,
        invite: Option<&Keypair>,
        coin: u8,
        stake: u64,
    ) -> Sent {
        let table = self.table();
        let data = instruction::Accept {
            coin,
            stake,
            key: key(&self.keys[1]),
        };
        let accounts = accounts::Accept {
            rival: key(rival),
            invite: key(invite.unwrap_or(rival)),
            duel: self.duel(),
            buffer_table: delegate_buffer_pda_from_delegated_account_and_owner_program(
                &table,
                &hot_hand::ID,
            ),
            delegation_record_table: delegation_record_pda_from_delegated_account(&table),
            delegation_metadata_table: delegation_metadata_pda_from_delegated_account(&table),
            table,
            system_program: system_program::ID,
            owner_program: hot_hand::ID,
            delegation_program: DELEGATION_PROGRAM_ID,
        };
        let mut signers = vec![rival];
        signers.extend(invite);
        self.on_solana(&signers, ix(data, accounts))
    }

    pub fn cancel(&mut self, by: &Keypair) -> Sent {
        let accounts = accounts::Cancel {
            creator: key(by),
            duel: self.duel(),
        };
        self.on_solana(&[by], ix(instruction::Cancel {}, accounts))
    }

    pub fn settle_accounts(&self) -> accounts::Settle {
        accounts::Settle {
            duel: self.duel(),
            table: self.table(),
            creator: key(&self.wallets[0]),
            rival: key(&self.wallets[1]),
        }
    }

    pub fn settle(&mut self) -> Sent {
        let accounts = self.settle_accounts();
        self.settle_with(accounts)
    }

    pub fn settle_with(&mut self, accounts: accounts::Settle) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.on_solana(&[&stranger], ix(instruction::Settle {}, accounts))
    }

    pub fn refund(&mut self) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let accounts = accounts::Refund {
            duel: self.duel(),
            table: self.table(),
            creator: key(&self.wallets[0]),
            rival: key(&self.wallets[1]),
        };
        self.on_solana(&[&stranger], ix(instruction::Refund {}, accounts))
    }

    /// What is in an account on Solana.
    pub fn lamports(&self, of: Pubkey) -> u64 {
        self.svm.get_balance(&address(of)).unwrap_or(0)
    }

    pub fn money(&self, who: usize) -> u64 {
        self.lamports(key(&self.wallets[who]))
    }

    pub fn read_duel(&self) -> Option<Duel> {
        let account = self.svm.get_account(&address(self.duel()))?;
        Duel::try_deserialize(&mut account.data.as_slice()).ok()
    }

    /// The table as Solana has it, and who owns it there.
    pub fn table_on_solana(&self) -> Option<(Table, Address)> {
        let target = TransactionTarget::Base;
        let account = self.svm.get_account_for(target, &address(self.table()))?;
        let table = Table::try_deserialize(&mut account.data.as_slice()).ok()?;
        Some((table, account.owner))
    }

    // --- The match, on the rollup ---------------------------------------------

    pub fn act(&mut self, player: &Keypair, data: impl InstructionData) -> Sent {
        let accounts = accounts::Act {
            player: key(player),
            table: self.table(),
        };
        self.on_rollup(player, &[ix(data, accounts)])
    }

    pub fn ready(&mut self, who: usize) -> Sent {
        let player = self.browser(who);
        self.act(&player, instruction::Ready {})
    }

    pub fn hash(&self, step: u8, who: usize, card: Card, target: Card) -> [u8; 32] {
        fingerprint(&self.table(), step, who, card, target, &[who as u8 + 1; 32])
    }

    pub fn lock(&mut self, who: usize, card: Card, target: Card) -> Sent {
        let step = self.game().step();
        let hash = self.hash(step, who, card, target);
        let player = self.browser(who);
        self.act(&player, instruction::Lock { step, hash })?;
        self.locked[who] = Some((step, card, target));
        Ok(())
    }

    /// Shows what this player locked last.
    pub fn show(&mut self, who: usize) -> Sent {
        let (step, card, target) = self.locked[who].expect("locked something");
        self.show_as(who, step, card, target)
    }

    pub fn show_as(&mut self, who: usize, step: u8, card: Card, target: Card) -> Sent {
        let player = self.browser(who);
        let salt = [who as u8 + 1; 32];
        let data = instruction::Show {
            step,
            card,
            target,
            salt,
        };
        self.act(&player, data)
    }

    /// Locks a card now and shows it in the last second before the bell.
    pub fn choose(&mut self, who: usize, card: Card, target: Card) {
        self.lock(who, card, target).unwrap();
        let wait = self.game().bell - 1 - self.now;
        self.go(wait, self.price);
        self.show(who).unwrap();
    }

    pub fn tick_with(&self, feed: Pubkey) -> Instruction {
        let accounts = accounts::Tick {
            table: self.table(),
            feed,
        };
        ix(instruction::Tick {}, accounts)
    }

    pub fn tick(&mut self) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let coin = self.state().coin as usize;
        let feed = oracle::FEEDS.get(coin).unwrap_or(&oracle::FEEDS[0]);
        self.on_rollup(&stranger, &[self.tick_with(*feed)])
    }

    pub fn roll(&mut self, who: usize) -> Sent {
        let player = self.browser(who);
        let accounts = accounts::Roll {
            payer: key(&player),
            table: self.table(),
            oracle_queue: QUEUE,
            program_identity: Pubkey::find_program_address(&[b"identity"], &hot_hand::ID).0,
            vrf_program: VRF_PROGRAM_ID,
            slot_hashes: SLOT_HASHES,
            system_program: system_program::ID,
        };
        self.on_rollup(&player, &[ix(instruction::Roll {}, accounts)])
    }

    /// Lets a slot pass, in which the randomness service answers. Returns how many answers came.
    pub fn answers(&mut self) -> usize {
        let slot = self.svm.get_sysvar::<Clock>().slot;
        let results = self.svm.warp_to_slot(slot + 1);
        for result in &results {
            if let Err(failed) = result {
                panic!("{:?}: {:#?}", failed.err, failed.meta.logs);
            }
        }
        results.len()
    }

    pub fn wind(&mut self) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let accounts = accounts::Wind {
            table: self.table(),
            crank: crank_address(&self.table()),
            vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
            hydra: Pubkey::new_from_array(hydra_api::ephemeral::ID.to_bytes()),
        };
        self.on_rollup(&stranger, &[ix(instruction::Wind {}, accounts)])
    }

    /// Exactly what a cranker sends when the next tick is due.
    pub fn turn_the_crank(&mut self) -> Sent {
        let cranker = self.stranger.insecure_clone();
        let trigger = Instruction {
            program_id: hydra_api::ephemeral::ID,
            accounts: vec![
                AccountMeta::new(address(crank_address(&self.table())), false),
                AccountMeta::new(cranker.pubkey(), true),
                AccountMeta::new_readonly(address(INSTRUCTIONS), false),
            ],
            data: vec![hydra_api::ix::TRIGGER],
        };
        let tick = self.tick_with(oracle::FEEDS[self.state().coin as usize]);
        self.on_rollup(&cranker, &[trigger, tick, self.finish_ix()])
    }

    /// Lets half a second of rollup slots pass.
    pub fn slots(&mut self) {
        let slot = self.svm.ephemeral().get_sysvar::<Clock>().slot;
        self.svm.warp_to_slot(slot + 50);
    }

    pub fn finish_ix(&self) -> Instruction {
        let accounts = accounts::Finish {
            table: self.table(),
            crank: crank_address(&self.table()),
            vault: EPHEMERAL_VAULT_ID,
            magic_fee_vault: FEE_VAULT,
            hydra: Pubkey::new_from_array(hydra_api::ephemeral::ID.to_bytes()),
            program: hot_hand::ID,
            magic_program: MAGIC_PROGRAM_ID,
            magic_context: MAGIC_CONTEXT_ID,
        };
        ix(instruction::Finish {}, accounts)
    }

    pub fn finish(&mut self) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.on_rollup(&stranger, &[self.finish_ix()])
    }

    pub fn state(&self) -> Table {
        let target = TransactionTarget::Ephemeral;
        let account = self.svm.get_account_for(target, &address(self.table()));
        let account = account.expect("the table is on the rollup");
        Table::try_deserialize(&mut account.data.as_slice()).unwrap()
    }

    pub fn game(&self) -> Match {
        self.state().game
    }
}

pub fn bytes(m: &Match) -> Vec<u8> {
    anchor_lang::prelude::borsh::to_vec(m).unwrap()
}
