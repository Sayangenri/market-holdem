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
}

#[event]
pub struct Paid {
    pub table: Pubkey,
    pub amounts: [u64; MAX_SEATS],
    pub via_action: bool,
}
