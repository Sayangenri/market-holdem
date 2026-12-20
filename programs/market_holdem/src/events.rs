use anchor_lang::prelude::*;

use crate::betting::Action;
use crate::state::MAX_SEATS;
use crate::tokens::DECK_SIZE;

#[event]
pub struct TableCreated {
    pub table: Pubkey,
    pub table_id: u64,
    pub host: Pubkey,
    pub buy_in: u64,
}

#[event]
pub struct Joined {
    pub table: Pubkey,
    pub player: Pubkey,
    pub seat: u8,
}

#[event]
pub struct GameStarted {
    pub table: Pubkey,
}

#[event]
pub struct DealRequested {
    pub table: Pubkey,
    pub nonce: u8,
}

/// Emitted by the VRF callback. Carries no hand data — only which tokens are in play.
#[event]
pub struct Dealt {
    pub table: Pubkey,
    pub dealt_mask: u32,
}

#[event]
pub struct BettingOpened {
    pub table: Pubkey,
    pub start_prices: [i64; DECK_SIZE],
    pub pot: u64,
    pub to_act: u8,
    pub turn_deadline_slot: u64,
}

#[event]
pub struct TableCancelled {
    pub table: Pubkey,
}

#[event]
pub struct ActionTaken {
    pub table: Pubkey,
    pub seat: u8,
    pub action: Action,
    /// True when the crank applied it because the turn timed out.
    pub timeout: bool,
    pub pot: u64,
    pub current_bet: u64,
    pub to_act: u8,
    pub turn_deadline_slot: u64,
}

#[event]
pub struct RoundAdvanced {
    pub table: Pubkey,
    pub betting_round: u8,
    pub to_act: u8,
}

/// Betting is over; the market keeps moving until `showdown_at` (unix seconds, ER clock).
#[event]
pub struct MarketRunStarted {
    pub table: Pubkey,
    pub showdown_at: i64,
    pub pot: u64,
}

#[event]
pub struct ShowdownReached {
    pub table: Pubkey,
    pub pot: u64,
}

#[event]
pub struct Settled {
    pub table: Pubkey,
    pub end_prices: [i64; DECK_SIZE],
    pub hands: [[u8; 3]; MAX_SEATS],
    pub scores: [i64; MAX_SEATS],
    pub winners: u8,
    pub pot: u64,
    /// The game timed out and every seat was refunded its buy-in.
    pub voided: bool,
}

#[event]
pub struct Paid {
    pub table: Pubkey,
    pub amounts: [u64; MAX_SEATS],
    pub via_action: bool,
}

#[event]
pub struct LeaderboardScore {
    pub table: Pubkey,
    pub seat: u8,
    pub player: Pubkey,
    /// Net profit in lamports, as submitted to SOAR.
    pub score: u64,
}

/// A token table's CHIP was settled on the ER and the USDC each seat may claim was fixed.
#[event]
pub struct ChipsSettled {
    pub table: Pubkey,
    /// CHIP base units in each seat's stack after the pot was paid out.
    pub chips: [u64; MAX_SEATS],
    /// USDC base units each seat may claim with `claim_usdc`.
    pub amounts: [u64; MAX_SEATS],
    /// USDC commission the treasury may claim (seat index 4).
    pub rake: u64,
    pub voided: bool,
}

#[event]
pub struct UsdcClaimed {
    pub table: Pubkey,
    /// 0–3 a seat, 4 the treasury.
    pub seat: u8,
    pub to: Pubkey,
    pub amount: u64,
}

#[event]
pub struct ConfigUpdated {
    pub admin: Pubkey,
    pub paused: bool,
    pub token_mint: Pubkey,
    pub rake_bps: u16,
    pub rake_cap: u64,
    pub treasury: Pubkey,
    pub validator: Pubkey,
    pub chip_mint: Pubkey,
}
