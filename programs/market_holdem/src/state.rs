use anchor_lang::prelude::*;

use crate::tokens::DECK_SIZE;

pub const TABLE_SEED: &[u8] = b"table";
pub const HAND_SEED: &[u8] = b"hand";
pub const VAULT_SEED: &[u8] = b"vault";

pub const MAX_SEATS: usize = 4;
pub const HAND_SIZE: usize = 3;
/// Buy-in is split into this many betting units; the ante is 1 unit. The worst case a player can
/// put in is ante + round 1 (4 × 1) + rounds 2–3 (4 × 2 each) = 21 units, so 24 always covers it.
pub const BUY_IN_UNITS: u64 = 24;
pub const MIN_BUY_IN: u64 = 10_000_000; // 0.01 SOL — keeps the vault above the system rent floor
pub const MAX_BUY_IN: u64 = 10_000_000_000; // 10 devnet SOL
/// A host may cancel a non-full table at any time; anyone may cancel it after this many seconds.
pub const CANCEL_TIMEOUT_SECS: i64 = 10 * 60;
/// VRF requests become purgeable ~2 minutes after creation; after ~2.5 min at ~10 ms ER slots we
/// allow a re-request with a new nonce (late callbacks for the old nonce are rejected).
pub const VRF_RETRY_SLOTS: u64 = 15_000;
/// Turn length in ER slots (~10 ms each on devnet-tee → 30 s).
pub const TURN_SLOTS: u64 = 3_000;
/// Hydra tick interval in ER slots (~1 s).
pub const TICK_INTERVAL_SLOTS: u64 = 100;
/// Hydra iterations: 1 h of 1 s ticks. `settle` cancels the crank long before that.
pub const TICK_ITERATIONS: u64 = 3_600;
/// Extra lamports the table carries onto the ER: it is the delegated payer of the settle intent
/// (Base Action fee = 200k CU × 50k µlamports = 10k lamports; see NOTES.md).
pub const SETTLE_RESERVE: u64 = 1_000_000;
/// Compute budget requested for the base-layer payout action.
pub const PAYOUT_ACTION_CU: u32 = 200_000;
/// Escrow index of the table's Magic Action escrow (as in the magic-actions example).
pub const ACTION_ESCROW_INDEX: u8 = 255;
/// Longest minimum hand length a table may ask for (the Hydra crank runs for an hour).
pub const MAX_MARKET_SECS: u32 = 30 * 60;
/// A started game that has not settled this long after `start_game` (VRF never answered, the
/// crank stopped, or the price feeds went stale) may be voided by anyone: every seat gets its
/// full buy-in back. Longer than any real hand: 30 min market + 3 rounds of 30 s turns + margin.
pub const VOID_AFTER_SECS: i64 = 60 * 60;
/// Demo tables: virtual credits only. Every seat starts with the same 24 credits; no tokens or
/// SOL move for the stakes.
pub const DEMO_BUY_IN: u64 = 24_000_000;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Phase {
    /// Seats filling on the base layer.
    Waiting,
    /// Delegated; permissions + VRF deal in progress, then start prices are snapshotted.
    Dealing,
    Betting,
    Showdown,
    Settled,
    Cancelled,
    /// Betting is over with ≥2 seats live, but the hand's minimum length has not passed: the
    /// market keeps moving until `showdown_at`, then the tick (or `settle`) moves to Showdown.
    /// Appended last so existing tables keep their discriminants.
    MarketRun,
}

#[account]
#[derive(InitSpace)]
pub struct Table {
    pub table_id: u64,
    pub host: Pubkey,
    pub buy_in: u64,
    /// Betting unit in lamports (buy_in / BUY_IN_UNITS).
    pub unit: u64,
    pub created_at: i64,
    pub seats: [Pubkey; MAX_SEATS],
    pub seat_count: u8,
    pub phase: Phase,

    // --- deal ---
    /// Bumped on every VRF request; the callback must echo it.
    pub vrf_nonce: u8,
    pub vrf_pending: bool,
    pub vrf_request_slot: u64,
    /// Set by the VRF callback once hands are written.
    pub dealt: bool,
    /// Bit i set ⇔ TOKENS[i] is in someone's hand. Public by design (the UI marks "someone holds
    /// this"); it reveals *which* tokens are in play, never *who* holds them.
    pub dealt_mask: u32,
    pub start_prices: [i64; DECK_SIZE],
    pub start_expos: [i32; DECK_SIZE],
    pub start_slot: u64,

    // --- betting ---
    pub betting_round: u8,
    pub dealer: u8,
    pub pot: u64,
    pub current_bet: u64,
    pub raises: u8,
    pub round_contrib: [u64; MAX_SEATS],
    pub total_contrib: [u64; MAX_SEATS],
    /// Bit s set ⇔ seat s folded.
    pub folded: u8,
    /// Bit s set ⇔ seat s has acted since the last bet/raise in this round.
    pub acted: u8,
    pub to_act: u8,
    pub last_aggressor: u8,
    pub turn_deadline_slot: u64,
    pub action_count: u32,

    // --- showdown / settlement ---
    pub end_prices: [i64; DECK_SIZE],
    pub scores: [i64; MAX_SEATS],
    /// Bit s set ⇔ seat s shares the pot.
    pub winners: u8,
    pub crank: Pubkey,
    pub ticks: u64,
    /// ER validator the table and hands are delegated to (selects the magic fee vault).
    pub validator: Pubkey,

    pub bump: u8,
    pub vault_bump: u8,
    /// Minimum hand length in seconds, counted from `open_betting` (chosen by the host).
    pub market_secs: u32,
    /// Unix time (ER clock) before which the hand cannot reach showdown with ≥2 seats live.
    pub showdown_at: i64,
    /// What the table is played for: `Pubkey::default()` = devnet SOL, `escrow::DEMO_CREDITS`
    /// = virtual demo credits (nothing is escrowed), anything else = the SPL mint of a token
    /// table (USDC, see `escrow.rs`). Appended fields: tables from older versions don't decode.
    pub token_mint: Pubkey,
    /// Unix time of `start_game` (0 before). Starts the `VOID_AFTER_SECS` clock.
    pub started_at: i64,
    /// Set by `settle` when the game was voided and every seat refunded in full.
    pub voided: bool,
    /// Token tables: the CHIP mint, and CHIP base units per betting unit (1 CHIP).
    pub chip_mint: Pubkey,
    pub chip_unit: u64,
    /// Token tables: CHIP base units each seat has moved from its stack into the pot so far.
    /// `act` moves the acting seat's contribution; `pay_chips` catches up antes and timeouts.
    pub chips_in: [u64; MAX_SEATS],
}

impl Table {
    /// Wallet of the seat to act (default pubkey when nobody is to act).
    pub fn to_act_player(&self) -> Pubkey {
        self.seats.get(self.to_act as usize).copied().unwrap_or_default()
    }

    pub fn seat_of(&self, player: &Pubkey) -> Option<usize> {
        self.seats[..self.seat_count as usize].iter().position(|s| s == player)
    }
}

/// One per seated player. Private to its owner on the TEE until showdown.
#[account]
#[derive(InitSpace)]
pub struct Hand {
    pub table: Pubkey,
    pub player: Pubkey,
    pub seat: u8,
    /// Indexes into `TOKENS`.
    pub tokens: [u8; 3],
    pub dealt: bool,
    pub revealed: bool,
    pub bump: u8,
}
