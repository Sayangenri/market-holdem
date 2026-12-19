//! The deck: real assets priced by the MagicBlock Pricing Oracle.
//!
//! Every feed below was confirmed live and fresh on the devnet TEE ER on 2026-12-19 (see NOTES.md).
//! Feed account = PDA ["price_feed", "pyth-lazer", <lazer id>] under `PriCems…`.
//! `exponent` comes from `pyth_lazer_list.json`, NOT from the account (which stores a positive
//! decimals count); the oracle reader asserts `stored == -exponent` as a sanity check.
use anchor_lang::prelude::*;

pub struct TokenInfo {
    pub symbol: &'static str,
    pub lazer_id: u32,
    pub feed: Pubkey,
    pub exponent: i32,
}

pub const DECK_SIZE: usize = 16;

pub const TOKENS: [TokenInfo; DECK_SIZE] = [
    TokenInfo { symbol: "SOL", lazer_id: 6, feed: pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"), exponent: -8 },
    TokenInfo { symbol: "BTC", lazer_id: 1, feed: pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"), exponent: -8 },
    TokenInfo { symbol: "ETH", lazer_id: 2, feed: pubkey!("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"), exponent: -8 },
    TokenInfo { symbol: "BONK", lazer_id: 9, feed: pubkey!("4WWpu2fva3uZjmZS95fezYFfoydmYi3PU7ApnqG9cYss"), exponent: -10 },
    TokenInfo { symbol: "WIF", lazer_id: 10, feed: pubkey!("Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x"), exponent: -8 },
    TokenInfo { symbol: "JUP", lazer_id: 92, feed: pubkey!("G2kZYbT2e2qig54RH8FY6G5ihq1QsxTZsNVuAZMV7AW2"), exponent: -8 },
    TokenInfo { symbol: "JTO", lazer_id: 91, feed: pubkey!("G27CrnbG37qfRH15eaXbPtNQ48VagMttoJQBarpRK5nc"), exponent: -8 },
    TokenInfo { symbol: "PYTH", lazer_id: 3, feed: pubkey!("8s2NFDX4KSoFPndkajFmWAjGhG7hhH1qnkLu4EMZqzHF"), exponent: -8 },
    TokenInfo { symbol: "RAY", lazer_id: 54, feed: pubkey!("uXugBZDXUvFnBYF5Yizrf8TqfxsgnKBXWEEDZRC3ZtY"), exponent: -8 },
    TokenInfo { symbol: "POPCAT", lazer_id: 130, feed: pubkey!("AuiyyRtjbTfrnoALr48n8yzXTNYN96Q2Rrh9bBirLHdc"), exponent: -8 },
    TokenInfo { symbol: "TRUMP", lazer_id: 203, feed: pubkey!("C2UFtZHYkcNR6a1Z7chMd82UwYDZZN2SNVhSFoiksCKZ"), exponent: -8 },
    TokenInfo { symbol: "HYPE", lazer_id: 110, feed: pubkey!("CxEkVoCUwSAprvAhdWRPH63JeioQVNDtyZYEMRXuLu6x"), exponent: -8 },
    TokenInfo { symbol: "SUI", lazer_id: 11, feed: pubkey!("5WLZBMYdJ9PyNLEVxUumz9XZ11446L6dEPHGkPGehJ2j"), exponent: -8 },
    TokenInfo { symbol: "DOGE", lazer_id: 13, feed: pubkey!("Gi5NTTpv9bzBQTgjKyqczJPtSbH1ojebLFgRrP3JKZYZ"), exponent: -8 },
    TokenInfo { symbol: "PENGU", lazer_id: 97, feed: pubkey!("4guYu7di8tSfFgt7hWntxr2v4ZJLf6yp4X8Dq7ECEbqW"), exponent: -8 },
    TokenInfo { symbol: "RENDER", lazer_id: 34, feed: pubkey!("HZFAA9ddj39Wicd1fY3TFy5fQSQvLy5867UVVLZg8CC4"), exponent: -8 },
];
