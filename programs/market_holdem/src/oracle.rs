//! MagicBlock Pricing Oracle reader.
//!
//! Feed accounts are `PriceUpdateV3` (owner `PriCems…`, discriminator `FEED_DISCRIMINATOR`), whose
//! body is the Pyth receiver `PriceUpdateV2` layout. We mirror the borsh layout instead of pulling
//! in `pyth-solana-receiver-sdk`, and check — per the MagicBlock skill's consumer checklist —
//! key, owner, discriminator, stored feed id, `posted_slot > 0`, positive price, exponent sanity
//! and upstream publish-time freshness.
use anchor_lang::prelude::*;

use crate::errors::HoldemError;
use crate::tokens::TOKENS;

pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/// real-time-pricing-oracle `wire.rs` FEED_DISCRIMINATOR.
pub const FEED_DISCRIMINATOR: [u8; 8] = [234, 161, 14, 36, 172, 239, 15, 232];
/// Feeds update every 50–200 ms; anything older than this is rejected.
pub const MAX_PRICE_AGE_SECS: i64 = 30;
/// Tolerated clock skew between the oracle's publish time and the ER clock.
pub const MAX_FUTURE_SECS: i64 = 5;

#[derive(AnchorDeserialize)]
pub enum VerificationLevelRaw {
    Partial { num_signatures: u8 },
    Full,
}

#[derive(AnchorDeserialize)]
pub struct PriceFeedMessageRaw {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prev_publish_time: i64,
    pub ema_price: i64,
    pub ema_conf: u64,
}

#[derive(AnchorDeserialize)]
pub struct PriceUpdateV3Raw {
    pub write_authority: Pubkey,
    pub verification_level: VerificationLevelRaw,
    pub price_message: PriceFeedMessageRaw,
    pub posted_slot: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OraclePrice {
    pub price: i64,
    pub exponent: i32,
    pub publish_time: i64,
}

/// Validate raw account parts. Split from `read_price` so it is unit-testable without an
/// `AccountInfo`.
pub fn parse_price(
    token_index: usize,
    key: &Pubkey,
    owner: &Pubkey,
    data: &[u8],
    now: i64,
) -> Result<OraclePrice> {
    let token = TOKENS.get(token_index).ok_or(HoldemError::BadFeed)?;
    require_keys_eq!(*key, token.feed, HoldemError::BadFeed);
    require_keys_eq!(*owner, ORACLE_PROGRAM_ID, HoldemError::BadFeed);
    require!(data.len() >= 8 + 125 && data[..8] == FEED_DISCRIMINATOR, HoldemError::BadFeed);
    let mut body = &data[8..];
    let upd = PriceUpdateV3Raw::deserialize(&mut body).map_err(|_| error!(HoldemError::BadFeed))?;
    require!(upd.price_message.feed_id == key.to_bytes(), HoldemError::BadFeed);
    require!(upd.posted_slot > 0, HoldemError::BadFeed);
    // The account stores the decimals count as a positive number (see NOTES.md).
    require!(upd.price_message.exponent == -token.exponent, HoldemError::BadFeed);
    require!(upd.price_message.price > 0, HoldemError::BadPrice);
    let age = now
        .checked_sub(upd.price_message.publish_time)
        .ok_or(HoldemError::Overflow)?;
    require!(age <= MAX_PRICE_AGE_SECS && age >= -MAX_FUTURE_SECS, HoldemError::StalePrice);
    Ok(OraclePrice {
        price: upd.price_message.price,
        exponent: token.exponent,
        publish_time: upd.price_message.publish_time,
    })
}

pub fn read_price(token_index: usize, feed: &AccountInfo, now: i64) -> Result<OraclePrice> {
    let data = feed.try_borrow_data()?;
    parse_price(token_index, feed.key, feed.owner, &data, now)
}

/// Read one feed per dealt token. `feeds` must list the dealt tokens' feed accounts in ascending
/// token-index order — exactly one per set bit of `dealt_mask`.
pub fn read_dealt_prices(dealt_mask: u32, feeds: &[AccountInfo], now: i64) -> Result<Vec<(usize, OraclePrice)>> {
    let indexes: Vec<usize> = (0..TOKENS.len()).filter(|i| dealt_mask & (1 << i) != 0).collect();
    require!(indexes.len() == feeds.len(), HoldemError::BadFeedList);
    indexes
        .into_iter()
        .zip(feeds.iter())
        .map(|(i, f)| read_price(i, f, now).map(|p| (i, p)))
        .collect()
}

#[cfg(test)]
pub mod test_fixtures {
    use super::*;

    /// Build a 144-byte `PriceUpdateV3` account body like the live oracle writes it.
    pub fn feed_data(token_index: usize, price: i64, publish_time: i64, posted_slot: u64) -> Vec<u8> {
        let token = &TOKENS[token_index];
        let mut d = Vec::with_capacity(144);
        d.extend_from_slice(&FEED_DISCRIMINATOR);
        d.extend_from_slice(&[7u8; 32]); // write authority
        d.push(1); // VerificationLevel::Full
        d.extend_from_slice(&token.feed.to_bytes());
        d.extend_from_slice(&price.to_le_bytes());
        d.extend_from_slice(&0u64.to_le_bytes()); // conf
        d.extend_from_slice(&(-token.exponent).to_le_bytes());
        d.extend_from_slice(&publish_time.to_le_bytes());
        d.extend_from_slice(&(publish_time - 1).to_le_bytes());
        d.extend_from_slice(&price.to_le_bytes()); // ema
        d.extend_from_slice(&0u64.to_le_bytes());
        d.extend_from_slice(&posted_slot.to_le_bytes());
        d.extend_from_slice(&(publish_time * 1000).to_le_bytes());
        d.resize(144, 0);
        d
    }
}

#[cfg(test)]
mod tests {
    use super::test_fixtures::feed_data;
    use super::*;

    const NOW: i64 = 1_800_000_000;

    #[test]
    fn feed_pdas_match_lazer_ids() {
        for t in TOKENS.iter() {
            let (pda, _) = Pubkey::find_program_address(
                &[b"price_feed", b"pyth-lazer", t.lazer_id.to_string().as_bytes()],
                &ORACLE_PROGRAM_ID,
            );
            assert_eq!(pda, t.feed, "{}", t.symbol);
        }
    }

    #[test]
    fn accepts_fresh_feed() {
        let p = parse_price(0, &TOKENS[0].feed, &ORACLE_PROGRAM_ID, &feed_data(0, 5_988_602_800, NOW, 9), NOW).unwrap();
        assert_eq!(p, OraclePrice { price: 5_988_602_800, exponent: -8, publish_time: NOW });
        // BONK has a -10 list exponent / +10 stored decimals
        let p = parse_price(3, &TOKENS[3].feed, &ORACLE_PROGRAM_ID, &feed_data(3, 20_447, NOW, 9), NOW).unwrap();
        assert_eq!(p.exponent, -10);
    }

    #[test]
    fn rejects_bad_feeds() {
        let good = feed_data(0, 100, NOW, 9);
        let owner = ORACLE_PROGRAM_ID;
        // wrong key for the token
        assert!(parse_price(0, &TOKENS[1].feed, &owner, &good, NOW).is_err());
        // wrong owner
        assert!(parse_price(0, &TOKENS[0].feed, &Pubkey::default(), &good, NOW).is_err());
        // stale
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &good, NOW + MAX_PRICE_AGE_SECS + 1).is_err());
        // from the future
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &good, NOW - MAX_FUTURE_SECS - 1).is_err());
        // zero price / never posted placeholder
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &feed_data(0, 0, NOW, 9), NOW).is_err());
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &feed_data(0, 100, NOW, 0), NOW).is_err());
        // wrong discriminator
        let mut bad = good.clone();
        bad[0] ^= 1;
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &bad, NOW).is_err());
        // feed id inside the account must equal the account key
        let mut bad = good.clone();
        bad[41] ^= 1;
        assert!(parse_price(0, &TOKENS[0].feed, &owner, &bad, NOW).is_err());
    }
}
