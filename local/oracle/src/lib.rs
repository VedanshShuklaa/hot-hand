//! Stands in for MagicBlock's price oracle on a local validator. It checks nothing, so it must never be used anywhere else.

use solana_account_info::AccountInfo;
use solana_program_entrypoint::{entrypoint, ProgramResult};
use solana_pubkey::Pubkey;

entrypoint!(write);

/// Copies the instruction data into the first account.
fn write(_: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    accounts[0].try_borrow_mut_data()?[..data.len()].copy_from_slice(data);
    Ok(())
}
