//! Reads the live prices that MagicBlock's oracle keeps on the rollup.

use anchor_lang::prelude::*;

pub const PROGRAM: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

/// The coins a duel can be about, as US dollar prices. A coin's number is its place in this list.
pub const FEEDS: [Pubkey; 5] = [
    pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"), // SOL
    pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"), // BTC
    pubkey!("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"), // ETH
    pubkey!("6ghNHfjf5YP1aKtpAfdHK1KrtKEm5Ww6SaDffDTxf5xX"), // XRP
    pubkey!("BYcDWZKZcGo8y3252xkK9ZrLoRoeMFaixWD6SoeW12fs"), // BNB
];

/// Where a Pyth price update keeps these, once it is marked as fully verified.
const VERIFIED: usize = 40;
const PRICE: usize = 73;
const PUBLISHED: usize = 93;
const FULL: u8 = 1;

/// The price and the second it was published in. Callers must have checked the account's address
/// and owner, and decide for themselves whether the price is recent enough.
pub fn read(feed: &AccountInfo) -> Option<(i64, i64)> {
    let data = feed.try_borrow_data().ok()?;
    if data.len() < PUBLISHED + 8 || data[VERIFIED] != FULL {
        return None;
    }
    let number = |at: usize| i64::from_le_bytes(data[at..at + 8].try_into().unwrap());
    Some((number(PRICE), number(PUBLISHED))).filter(|(price, _)| *price > 0)
}
