//! Market Hold'em — poker where the cards are tokens and the market is the dealer.
//!
//! Base layer: `create_table`, `join_table`, `delegate_hand`, `start_game`, `cancel_table`,
//!             `payout` (Magic Action), `claim_payout` (fallback).
//! TEE ER:     `deal` (creates private hand permissions + requests VRF), `callback_deal`,
//!             `open_betting` (snapshots oracle start prices, collects antes, starts the Hydra
//!             crank), `act` (wallet or session key), `tick` (crank only: turn timeouts),
//!             `settle` (scores, reveals, cancels the crank, commit+undelegate + payout action).
//!
//! Patterns follow magicblock-engine-examples (sealed-auction for ER-local permissions,
//! crank-counter for delegation/Hydra, rewards-delegated-vrf for scoped VRF) on
//! ephemeral-rollups-sdk 0.18.2. See NOTES.md for the devnet facts each constant relies on.
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_lang::solana_program::sysvar::SysvarId;
use ephemeral_rollups_sdk::access_control::instructions::{
    CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, PERMISSION_SEED,
    TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};
use ephemeral_rollups_sdk::anchor::{action, commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::crank::hydra::{
    ephemeral as hydra_cpi, find_ephemeral_crank_pda, require_hydra_crank, CreateArgs,
};
use ephemeral_rollups_sdk::ephem::{CallHandler, MagicIntentBundleBuilder};
use ephemeral_rollups_sdk::pda::{ephemeral_balance_pda_from_payer, magic_fee_vault_pda_from_validator};
use ephemeral_rollups_sdk::{ActionArgs, ShortAccountMeta};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephemeral_accounts::rent as ephemeral_rent;
use ephemeral_rollups_sdk::vrf::{
    self as mb_vrf,
    consts::program_identity_pubkey,
    instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
    types::SerializableAccountMeta,
};
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use hydra_api::state::{crank_account_size, region_len_for};
use session_keys::{session_auth_or, Session, SessionError, SessionTokenV2};

pub mod betting;
pub mod deal;
pub mod errors;
pub mod events;
pub mod oracle;
pub mod scoring;
pub mod state;
pub mod tokens;

use betting::{Action, Outcome};
use errors::HoldemError;
use events::*;
use state::*;
use tokens::{DECK_SIZE, TOKENS};

declare_id!("HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ");

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
/// The Hydra `tick` crank schedules one instruction with 2 metas (table writable, instructions
/// sysvar) and an 8-byte Anchor discriminator. The table is pre-funded on base for that crank's
/// ephemeral rent.
pub const TICK_METAS: usize = 2;
pub const TICK_DATA_LEN: usize = 8;

pub fn crank_rent() -> u64 {
    ephemeral_rent(crank_account_size(region_len_for(TICK_METAS, TICK_DATA_LEN)) as u32)
}

pub fn hand_permission_rent() -> u64 {
    ephemeral_rent(EphemeralPermission::size_of(1) as u32)
}

#[ephemeral]
#[program]
pub mod market_holdem {
    use super::*;

    // ------------------------------------------------------------------ base layer

    /// Create a table; the host takes seat 0 and deposits the buy-in into the vault.
    pub fn create_table(ctx: Context<CreateTable>, table_id: u64, buy_in: u64, market_secs: u32) -> Result<()> {
        require!((MIN_BUY_IN..=MAX_BUY_IN).contains(&buy_in), HoldemError::BadBuyIn);
        require!(market_secs <= MAX_MARKET_SECS, HoldemError::BadMarketSecs);
        let host = ctx.accounts.host.key();
        let table_key = ctx.accounts.table.key();

        let t = &mut ctx.accounts.table;
        t.table_id = table_id;
        t.host = host;
        t.buy_in = buy_in;
        t.unit = buy_in / BUY_IN_UNITS;
        t.market_secs = market_secs;
        t.created_at = Clock::get()?.unix_timestamp;
        t.phase = Phase::Waiting;
        t.to_act = u8::MAX;
        t.last_aggressor = u8::MAX;
        t.bump = ctx.bumps.table;
        t.vault_bump = ctx.bumps.vault;

        // The delegated table sponsors the Hydra crank's ephemeral rent on the ER and is the
        // delegated payer of the settle intent (Base Action fee).
        pay(
            &ctx.accounts.host,
            &ctx.accounts.table.to_account_info(),
            crank_rent() + SETTLE_RESERVE,
            &ctx.accounts.system_program,
        )?;
        seat_player(
            &mut ctx.accounts.table,
            &mut ctx.accounts.hand,
            ctx.bumps.hand,
            table_key,
            &ctx.accounts.host,
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.system_program,
        )?;
        emit!(TableCreated { table: table_key, table_id, host, buy_in });
        Ok(())
    }

    /// Take the next free seat and deposit the buy-in.
    pub fn join_table(ctx: Context<JoinTable>) -> Result<()> {
        let table_key = ctx.accounts.table.key();
        seat_player(
            &mut ctx.accounts.table,
            &mut ctx.accounts.hand,
            ctx.bumps.hand,
            table_key,
            &ctx.accounts.player,
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.system_program,
        )
    }

    /// Delegate one seat's `Hand` to the ER validator given as remaining account 0 (the TEE).
    /// Permissionless once the table is full.
    pub fn delegate_hand(ctx: Context<DelegateHand>, seat: u8) -> Result<()> {
        let t = &ctx.accounts.table;
        require!(t.phase == Phase::Waiting, HoldemError::WrongPhase);
        require!(t.seat_count as usize == MAX_SEATS, HoldemError::TableNotFull);
        let player = t.seats[seat as usize];
        let table_key = t.key();
        ctx.accounts.delegate_hand(
            &ctx.accounts.payer,
            &[HAND_SEED, table_key.as_ref(), player.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Once every hand is delegated: move to `Dealing` and delegate the table itself.
    /// Permissionless, so a full table can never be stranded on the base layer.
    pub fn start_game(ctx: Context<StartGame>, table_id: u64) -> Result<()> {
        let table_info = ctx.accounts.table.to_account_info();
        require_keys_eq!(*table_info.owner, crate::ID, HoldemError::WrongPhase);
        let mut t = {
            let data = table_info.try_borrow_data()?;
            Table::try_deserialize(&mut &data[..])?
        };
        require!(t.table_id == table_id, HoldemError::BadAccount);
        require!(t.phase == Phase::Waiting, HoldemError::WrongPhase);
        require!(t.seat_count as usize == MAX_SEATS, HoldemError::TableNotFull);
        let hands = [&ctx.accounts.hand0, &ctx.accounts.hand1, &ctx.accounts.hand2, &ctx.accounts.hand3];
        for (s, hand) in hands.iter().enumerate() {
            let expected = hand_pda(&table_info.key(), &t.seats[s]).0;
            require_keys_eq!(hand.key(), expected, HoldemError::BadAccount);
            require_keys_eq!(*hand.owner, ephemeral_rollups_sdk::cpi::DELEGATION_PROGRAM_ID, HoldemError::HandNotDelegated);
        }
        let validator = ctx.remaining_accounts.first().map(|a| a.key()).ok_or(HoldemError::MissingValidator)?;
        t.validator = validator;
        t.phase = Phase::Dealing;
        {
            let mut data = table_info.try_borrow_mut_data()?;
            let mut out: &mut [u8] = &mut data[..];
            t.try_serialize(&mut out)?;
        }
        ctx.accounts.delegate_table(
            &ctx.accounts.payer,
            &[TABLE_SEED, &table_id.to_le_bytes()],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        emit!(GameStarted { table: table_info.key() });
        Ok(())
    }

    /// Refund everyone if the table never filled. Host: any time while waiting.
    /// Anyone: after `CANCEL_TIMEOUT_SECS`. Remaining accounts: (wallet, hand) per seat, in order.
    pub fn cancel_table<'info>(ctx: Context<'info, CancelTable<'info>>) -> Result<()> {
        let t = &ctx.accounts.table;
        require!(t.phase == Phase::Waiting, HoldemError::WrongPhase);
        let now = Clock::get()?.unix_timestamp;
        require!(
            ctx.accounts.caller.key() == t.host || now >= t.created_at + CANCEL_TIMEOUT_SECS,
            HoldemError::CancelTooEarly
        );
        let n = t.seat_count as usize;
        require!(ctx.remaining_accounts.len() == 2 * n, HoldemError::BadRefundAccounts);
        let table_key = t.key();
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, table_key.as_ref(), &[t.vault_bump]];
        for s in 0..n {
            let wallet = &ctx.remaining_accounts[2 * s];
            let hand = &ctx.remaining_accounts[2 * s + 1];
            require_keys_eq!(wallet.key(), t.seats[s], HoldemError::BadRefundAccounts);
            require_keys_eq!(hand.key(), hand_pda(&table_key, &t.seats[s]).0, HoldemError::BadRefundAccounts);
            transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.key(),
                    Transfer { from: ctx.accounts.vault.to_account_info(), to: wallet.clone() },
                    &[vault_seeds],
                ),
                t.buy_in,
            )?;
            // close the hand, rent (incl. the permission pre-fund) back to its player
            if hand.owner == &crate::ID {
                let lamports = hand.lamports();
                **hand.try_borrow_mut_lamports()? -= lamports;
                **wallet.try_borrow_mut_lamports()? += lamports;
                hand.assign(&anchor_lang::system_program::ID);
                hand.resize(0)?;
            }
        }
        ctx.accounts.table.phase = Phase::Cancelled;
        emit!(TableCancelled { table: table_key });
        Ok(())
    }

    // ------------------------------------------------------------------ ephemeral rollup (TEE)

    /// Make every hand private to its owner (idempotent), then request the VRF deal through the
    /// delegated ephemeral queue. Permissions are created in the same transaction as the request,
    /// so no hand is ever written while readable.
    pub fn deal(ctx: Context<Deal>, client_seed: u8) -> Result<()> {
        let table_key = ctx.accounts.table.key();
        {
            let t = &ctx.accounts.table;
            require!(t.phase == Phase::Dealing, HoldemError::WrongPhase);
            require!(!t.dealt, HoldemError::AlreadyDealt);
            let slot = Clock::get()?.slot;
            require!(
                !t.vrf_pending || slot >= t.vrf_request_slot.saturating_add(VRF_RETRY_SLOTS),
                HoldemError::VrfPending
            );
        }
        let a = &ctx.accounts;
        for (hand, permission) in [
            (&a.hand0, &a.permission0),
            (&a.hand1, &a.permission1),
            (&a.hand2, &a.permission2),
            (&a.hand3, &a.permission3),
        ] {
            create_hand_permission(
                table_key,
                hand,
                permission,
                &a.permission_program,
                &a.ephemeral_vault,
                &a.magic_program,
            )?;
        }

        let nonce = ctx.accounts.table.vrf_nonce.wrapping_add(1);
        let mut metas = vec![SerializableAccountMeta { pubkey: table_key, is_signer: false, is_writable: true }];
        for h in [&a.hand0, &a.hand1, &a.hand2, &a.hand3] {
            metas.push(SerializableAccountMeta { pubkey: h.key(), is_signer: false, is_writable: true });
        }
        let mut caller_seed = [client_seed; 32];
        caller_seed[..8].copy_from_slice(&ctx.accounts.table.table_id.to_le_bytes());
        caller_seed[8] = nonce;
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: instruction::CallbackDeal::DISCRIMINATOR.to_vec(),
                caller_seed,
                accounts_metas: Some(metas),
                callback_args: Some(vec![nonce]),
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        let t = &mut ctx.accounts.table;
        t.vrf_nonce = nonce;
        t.vrf_pending = true;
        t.vrf_request_slot = Clock::get()?.slot;
        emit!(DealRequested { table: table_key, nonce });
        Ok(())
    }

    /// VRF callback (`#[vrf_callback]` checks the scoped VRF identity signer). Shuffles the deck
    /// and writes 3 distinct tokens into each private hand. Idempotent: a stale or duplicate
    /// fulfillment is rejected.
    pub fn callback_deal(ctx: Context<CallbackDeal>, randomness: [u8; 32], nonce: u8) -> Result<()> {
        let t = &mut ctx.accounts.table;
        require!(t.phase == Phase::Dealing && !t.dealt, HoldemError::AlreadyDealt);
        require!(t.vrf_pending && nonce == t.vrf_nonce, HoldemError::StaleVrfCallback);
        let (hands, mask) = deal::deal_hands(&randomness);
        for (s, hand) in [
            &mut ctx.accounts.hand0,
            &mut ctx.accounts.hand1,
            &mut ctx.accounts.hand2,
            &mut ctx.accounts.hand3,
        ]
        .into_iter()
        .enumerate()
        {
            hand.tokens = hands[s];
            hand.dealt = true;
        }
        t.dealt = true;
        t.vrf_pending = false;
        t.dealt_mask = mask;
        emit!(Dealt { table: t.key(), dealt_mask: mask });
        Ok(())
    }

    /// Snapshot the oracle start price of every dealt token, collect antes, open round 1 and start
    /// the Hydra crank that enforces turn timeouts.
    /// Remaining accounts: the dealt tokens' feed accounts in ascending token-index order.
    ///
    /// Kept separate from the VRF callback so the callback stays small (5 accounts) instead of
    /// carrying all 16 feed accounts through the oracle's fulfillment transaction. Permissionless;
    /// clients and bots call it right after `Dealt`.
    pub fn open_betting<'info>(ctx: Context<'info, OpenBetting<'info>>) -> Result<()> {
        let clock = Clock::get()?;
        let table_info = ctx.accounts.table.to_account_info();
        let table_key = table_info.key();
        let (table_id, bump) = (ctx.accounts.table.table_id, ctx.accounts.table.bump);
        require!(ctx.accounts.table.phase == Phase::Dealing, HoldemError::WrongPhase);
        let seed = crank_seed(table_id);
        let (expected, _) = find_ephemeral_crank_pda(&table_key.to_bytes(), &seed);
        require_keys_eq!(ctx.accounts.crank.key(), Pubkey::new_from_array(expected.to_bytes()), HoldemError::BadCrank);
        let (metas, data) = scheduled_tick(&table_key);
        hydra_cpi::create(
            &table_info,
            &ctx.accounts.crank.to_account_info(),
            &ctx.accounts.ephemeral_vault.to_account_info(),
            &ctx.accounts.magic_program.to_account_info(),
            &CreateArgs {
                seed,
                // The table PDA can cancel its crank (in `settle`).
                authority: table_key.to_bytes(),
                start_slot: clock.slot + TICK_INTERVAL_SLOTS,
                interval_slots: TICK_INTERVAL_SLOTS,
                remaining: TICK_ITERATIONS,
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[ScheduledIx { program_id: crate::ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[TABLE_SEED, &table_id.to_le_bytes(), &[bump]]],
        )?;
        let t = &mut ctx.accounts.table;
        t.crank = ctx.accounts.crank.key();
        require!(t.phase == Phase::Dealing, HoldemError::WrongPhase);
        require!(t.dealt, HoldemError::NotDealt);
        let prices = oracle::read_dealt_prices(t.dealt_mask, ctx.remaining_accounts, clock.unix_timestamp)?;
        for (i, p) in prices {
            t.start_prices[i] = p.price;
            t.start_expos[i] = p.exponent;
        }
        // antes: 1 unit from every seat
        for s in 0..MAX_SEATS {
            t.total_contrib[s] = t.unit;
        }
        t.pot = t.unit.checked_mul(MAX_SEATS as u64).ok_or(HoldemError::Overflow)?;
        t.betting_round = 1;
        t.dealer = 0;
        t.current_bet = 0;
        t.raises = 0;
        t.round_contrib = [0; MAX_SEATS];
        t.folded = 0;
        t.acted = 0;
        t.to_act = 1; // left of the dealer
        t.last_aggressor = u8::MAX;
        t.start_slot = clock.slot;
        t.turn_deadline_slot = clock.slot + TURN_SLOTS;
        t.showdown_at = clock.unix_timestamp + t.market_secs as i64;
        t.phase = Phase::Betting;
        emit!(BettingOpened {
            table: table_key,
            start_prices: t.start_prices,
            pot: t.pot,
            to_act: t.to_act,
            turn_deadline_slot: t.turn_deadline_slot,
        });
        Ok(())
    }

    /// Take an action for the seat to act. Signed by that seat's wallet or by a session key the
    /// wallet created for this program (gum SessionTokenV2).
    #[session_auth_or(
        ctx.accounts.table.to_act_player() == ctx.accounts.signer.key(),
        HoldemError::NotYourTurn
    )]
    pub fn act(ctx: Context<Act>, action: Action) -> Result<()> {
        let clock = Clock::get()?;
        let table_key = ctx.accounts.table.key();
        let t = &mut ctx.accounts.table;
        require!(t.phase == Phase::Betting, HoldemError::WrongPhase);
        let seat = t.to_act;
        let outcome = betting::apply(t, action, clock.slot)?;
        betting::hold_for_market(t, clock.unix_timestamp);
        emit_outcome(t, table_key, seat, action, false, outcome);
        Ok(())
    }

    /// Hydra crank only. If the seat to act ran out of time, check for it when free, else fold.
    /// Ends the market run when the hand's minimum length has passed.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        require_hydra_crank(&ctx.accounts.instructions_sysvar.to_account_info(), &ctx.accounts.table.crank, 0)?;
        let clock = Clock::get()?;
        let slot = clock.slot;
        let table_key = ctx.accounts.table.key();
        let t = &mut ctx.accounts.table;
        t.ticks += 1;
        if betting::market_done(t, clock.unix_timestamp) {
            t.phase = Phase::Showdown;
            emit!(ShowdownReached { table: table_key, pot: t.pot });
            return Ok(());
        }
        if t.phase != Phase::Betting || slot < t.turn_deadline_slot {
            return Ok(());
        }
        let seat = t.to_act;
        let action = betting::timeout_action(t);
        let outcome = betting::apply(t, action, slot)?;
        betting::hold_for_market(t, clock.unix_timestamp);
        emit_outcome(t, table_key, seat, action, true, outcome);
        Ok(())
    }

    /// Settle a finished hand. Permissionless (bots and clients call it on `ShowdownReached`):
    /// reads end prices, scores every live hand, reveals all hands, cancels the crank, then
    /// commits + undelegates the table and hands with a post-commit Magic Action that runs
    /// `payout` on the base layer. Remaining accounts: the dealt tokens' feeds in ascending
    /// token-index order (may be empty when only one seat is live).
    ///
    /// Settlement cannot live in `tick`: Hydra forbids the crank PDA in its own scheduled
    /// instruction, so the crank could not be cancelled and would fail every tick after
    /// undelegation.
    pub fn settle<'info>(mut ctx: Context<'info, Settle<'info>>) -> Result<()> {
        let clock = Clock::get()?;
        let table_info = ctx.accounts.table.to_account_info();
        let table_key = table_info.key();
        {
            let t = &ctx.accounts.table;
            // An expired market run settles directly, so settlement never depends on the crank.
            require!(t.phase != Phase::MarketRun || betting::market_done(t, clock.unix_timestamp), HoldemError::MarketRunning);
            require!(
                t.phase == Phase::Showdown || t.phase == Phase::MarketRun,
                HoldemError::WrongPhase
            );
            require_keys_eq!(ctx.accounts.crank.key(), t.crank, HoldemError::BadCrank);
            require_keys_eq!(
                ctx.accounts.magic_fee_vault.key(),
                magic_fee_vault_pda_from_validator(&t.validator),
                HoldemError::BadFeeVault
            );
        }
        let hand_tokens = [
            ctx.accounts.hand0.tokens,
            ctx.accounts.hand1.tokens,
            ctx.accounts.hand2.tokens,
            ctx.accounts.hand3.tokens,
        ];

        // ---- score
        let t = &mut ctx.accounts.table;
        let live = betting::live_mask(t);
        if live.count_ones() > 1 {
            let prices = oracle::read_dealt_prices(t.dealt_mask, ctx.remaining_accounts, clock.unix_timestamp)?;
            for (i, p) in prices {
                require!(p.exponent == t.start_expos[i], HoldemError::BadFeed);
                t.end_prices[i] = p.price;
            }
            for s in 0..MAX_SEATS {
                if live & (1 << s) != 0 {
                    t.scores[s] = scoring::hand_score(&hand_tokens[s], &t.start_prices, &t.end_prices);
                }
            }
            t.winners = scoring::winners(&t.scores, live);
        } else {
            t.winners = live;
        }
        t.phase = Phase::Settled;
        t.to_act = u8::MAX;
        let (table_id, bump, vault_bump, seats, winners, pot) = (t.table_id, t.bump, t.vault_bump, t.seats, t.winners, t.pot);
        emit!(Settled {
            table: table_key,
            end_prices: t.end_prices,
            hands: hand_tokens,
            scores: t.scores,
            winners,
            pot,
        });
        let table_seeds: &[&[u8]] = &[TABLE_SEED, &table_id.to_le_bytes(), &[bump]];
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, table_key.as_ref(), &[vault_bump]];
        let vault_info = ctx.accounts.vault.to_account_info();

        // ---- reveal: hands become public (they are public on the base layer after undelegation)
        let a = &mut ctx.accounts;
        for (hand, permission) in [
            (&mut a.hand0, &a.permission0),
            (&mut a.hand1, &a.permission1),
            (&mut a.hand2, &a.permission2),
            (&mut a.hand3, &a.permission3),
        ] {
            hand.revealed = true;
            if permission.owner == &PERMISSION_PROGRAM_ID && !permission.data_is_empty() {
                let hand_seeds: &[&[u8]] = &[HAND_SEED, table_key.as_ref(), hand.player.as_ref(), &[hand.bump]];
                CloseEphemeralPermissionCpi {
                    payer: hand.to_account_info(),
                    permissioned_account: hand.to_account_info(),
                    permission: permission.to_account_info(),
                    vault: a.ephemeral_vault.to_account_info(),
                    magic_program: a.magic_program.to_account_info(),
                    permission_program: a.permission_program.to_account_info(),
                    authority: hand.to_account_info(),
                    authority_is_signer: false,
                }
                .invoke_signed(&[hand_seeds])?;
            }
        }

        // ---- stop the crank (refund to the table)
        hydra_cpi::cancel(
            &table_info,
            &a.crank.to_account_info(),
            &table_info,
            &a.ephemeral_vault.to_account_info(),
            &a.magic_program.to_account_info(),
            &[table_seeds],
        )?;

        // ---- commit + undelegate, then pay out on base
        a.table.exit(&crate::ID)?;
        a.hand0.exit(&crate::ID)?;
        a.hand1.exit(&crate::ID)?;
        a.hand2.exit(&crate::ID)?;
        a.hand3.exit(&crate::ID)?;
        let mut action_accounts = vec![
            ShortAccountMeta { pubkey: table_key.to_bytes().into(), is_writable: false },
            ShortAccountMeta { pubkey: vault_info.key().to_bytes().into(), is_writable: true },
        ];
        for seat in seats {
            action_accounts.push(ShortAccountMeta { pubkey: seat.to_bytes().into(), is_writable: true });
        }
        action_accounts.push(ShortAccountMeta { pubkey: System::id().to_bytes().into(), is_writable: false });
        let payout = CallHandler {
            destination_program: crate::ID,
            accounts: action_accounts,
            args: ActionArgs::new(anchor_lang::InstructionData::data(&instruction::Payout {})),
            // The vault's Magic escrow (topped up on base at start) pays the action's base fee.
            // The vault is never delegated, so the action touches nothing being undelegated.
            escrow_authority: as_signer(vault_info.clone()),
            compute_units: PAYOUT_ACTION_CU,
        };
        MagicIntentBundleBuilder::new(
            as_signer(table_info.clone()),
            a.magic_context.to_account_info(),
            a.magic_program.to_account_info(),
        )
        .magic_fee_vault(a.magic_fee_vault.to_account_info())
        .commit_and_undelegate(&[
            table_info.clone(),
            a.hand0.to_account_info(),
            a.hand1.to_account_info(),
            a.hand2.to_account_info(),
            a.hand3.to_account_info(),
        ])
        .add_post_commit_actions([payout])
        .build_and_invoke_signed(&[table_seeds, vault_seeds])?;
        Ok(())
    }

    /// Base layer, Magic Action only (post-commit action scheduled by `settle`). Idempotent.
    pub fn payout<'info>(ctx: Context<'info, Payout<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        require_keys_eq!(a.escrow_auth.key(), a.vault.key(), HoldemError::BadAccount);
        do_payout(&a.table, &a.vault, [&a.seat0, &a.seat1, &a.seat2, &a.seat3], &a.system_program, true)
    }

    /// Base layer, permissionless fallback if the Magic Action did not run. Idempotent.
    pub fn claim_payout<'info>(ctx: Context<'info, ClaimPayout<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        do_payout(&a.table, &a.vault, [&a.seat0, &a.seat1, &a.seat2, &a.seat3], &a.system_program, false)
    }
}

// ---------------------------------------------------------------------- helpers

pub fn table_pda(table_id: u64) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[TABLE_SEED, &table_id.to_le_bytes()], &crate::ID)
}

pub fn hand_pda(table: &Pubkey, player: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[HAND_SEED, table.as_ref(), player.as_ref()], &crate::ID)
}

pub fn vault_pda(table: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[VAULT_SEED, table.as_ref()], &crate::ID)
}

pub fn crank_seed(table_id: u64) -> [u8; 32] {
    let mut seed = [0u8; 32];
    seed[..5].copy_from_slice(b"tick:");
    seed[5..13].copy_from_slice(&table_id.to_le_bytes());
    seed
}

pub fn crank_pda(table: &Pubkey, table_id: u64) -> Pubkey {
    Pubkey::new_from_array(find_ephemeral_crank_pda(&table.to_bytes(), &crank_seed(table_id)).0.to_bytes())
}

/// The instruction the crank runs: `tick`. No signers and no crank PDA (Hydra rules).
pub fn scheduled_tick(table: &Pubkey) -> ([SchedMeta; TICK_METAS], Vec<u8>) {
    (
        [SchedMeta::writable(table.to_bytes()), SchedMeta::readonly(Instructions::id().to_bytes())],
        anchor_lang::InstructionData::data(&crate::instruction::Tick {}),
    )
}

/// The vault's Magic Action escrow PDA, which pays the payout action's base fee. Fund it on base
/// with DLP `TopUpEphemeralBalance(pubkey = vault, index = ACTION_ESCROW_INDEX)`.
pub fn action_escrow_pda(table: &Pubkey) -> Pubkey {
    ephemeral_balance_pda_from_payer(&vault_pda(table).0, ACTION_ESCROW_INDEX)
}

/// See rewards-delegated-vrf `shared.rs`: the intent builder copies `is_signer` from the input
/// AccountInfo, so a PDA payer/escrow authority must be marked as signer; the seeds passed to
/// `build_and_invoke_signed` back the claim.
fn as_signer<'info>(info: AccountInfo<'info>) -> AccountInfo<'info> {
    AccountInfo { is_signer: true, ..info }
}

fn emit_outcome(t: &Table, table: Pubkey, seat: u8, action: Action, timeout: bool, outcome: Outcome) {
    emit!(ActionTaken {
        table,
        seat,
        action,
        timeout,
        pot: t.pot,
        current_bet: t.current_bet,
        to_act: t.to_act,
        turn_deadline_slot: t.turn_deadline_slot,
    });
    match outcome {
        Outcome::RoundAdvanced => emit!(RoundAdvanced { table, betting_round: t.betting_round, to_act: t.to_act }),
        Outcome::HandOver if t.phase == Phase::MarketRun => {
            emit!(MarketRunStarted { table, showdown_at: t.showdown_at, pot: t.pot })
        }
        Outcome::HandOver => emit!(ShowdownReached { table, pot: t.pot }),
        Outcome::NextTurn => {}
    }
}

/// Pay every seat from the vault per the committed table state. Idempotent: the vault is drained
/// in one go, so an empty vault means the table was already paid.
fn do_payout<'info>(
    table: &UncheckedAccount<'info>,
    vault: &UncheckedAccount<'info>,
    seats: [&UncheckedAccount<'info>; MAX_SEATS],
    system: &Program<'info, System>,
    via_action: bool,
) -> Result<()> {
    // Committed table data: owned by us once undelegated, by the delegation program before that.
    require!(
        table.owner == &crate::ID || table.owner == &ephemeral_rollups_sdk::cpi::DELEGATION_PROGRAM_ID,
        HoldemError::BadAccount
    );
    let t = {
        let data = table.try_borrow_data()?;
        Table::try_deserialize(&mut &data[..])?
    };
    let expected_table = Pubkey::create_program_address(&[TABLE_SEED, &t.table_id.to_le_bytes(), &[t.bump]], &crate::ID)
        .map_err(|_| error!(HoldemError::BadAccount))?;
    require_keys_eq!(table.key(), expected_table, HoldemError::BadAccount);
    let table_key = table.key();
    let vault_seeds: &[&[u8]] = &[VAULT_SEED, table_key.as_ref(), &[t.vault_bump]];
    let expected_vault = Pubkey::create_program_address(vault_seeds, &crate::ID).map_err(|_| error!(HoldemError::BadAccount))?;
    require_keys_eq!(vault.key(), expected_vault, HoldemError::BadAccount);
    require!(t.phase == Phase::Settled, HoldemError::NotSettled);
    for s in 0..MAX_SEATS {
        require_keys_eq!(seats[s].key(), t.seats[s], HoldemError::BadPayoutAccounts);
    }
    let balance = vault.lamports();
    if balance == 0 {
        msg!("already paid");
        return Ok(());
    }
    let amounts = scoring::payouts(t.buy_in, &t.total_contrib, t.pot, t.winners, balance).ok_or(HoldemError::VaultShort)?;
    for s in 0..MAX_SEATS {
        if amounts[s] == 0 {
            continue;
        }
        transfer(
            CpiContext::new_with_signer(
                system.key(),
                Transfer { from: vault.to_account_info(), to: seats[s].to_account_info() },
                &[vault_seeds],
            ),
            amounts[s],
        )?;
    }
    emit!(Paid { table: table_key, amounts, via_action });
    Ok(())
}

fn pay<'info>(from: &Signer<'info>, to: &AccountInfo<'info>, lamports: u64, system: &Program<'info, System>) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    transfer(
        CpiContext::new(system.key(), Transfer { from: from.to_account_info(), to: to.clone() }),
        lamports,
    )
}

fn seat_player<'info>(
    table: &mut Box<Account<'info, Table>>,
    hand: &mut Account<'info, Hand>,
    hand_bump: u8,
    table_key: Pubkey,
    player: &Signer<'info>,
    vault: &AccountInfo<'info>,
    system: &Program<'info, System>,
) -> Result<()> {
    require!(table.phase == Phase::Waiting, HoldemError::WrongPhase);
    require!((table.seat_count as usize) < MAX_SEATS, HoldemError::TableFull);
    require!(table.seat_of(&player.key()).is_none(), HoldemError::AlreadySeated);
    let seat = table.seat_count;
    table.seats[seat as usize] = player.key();
    table.seat_count += 1;

    hand.table = table_key;
    hand.player = player.key();
    hand.seat = seat;
    hand.tokens = [0; HAND_SIZE];
    hand.dealt = false;
    hand.revealed = false;
    hand.bump = hand_bump;

    pay(player, vault, table.buy_in, system)?;
    // the delegated hand pays for its own ER-local permission
    pay(player, &hand.to_account_info(), hand_permission_rent(), system)?;
    emit!(Joined { table: table_key, player: player.key(), seat });
    Ok(())
}

fn permission_member(player: Pubkey) -> Member {
    Member { flags: AUTHORITY_FLAG | TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG, pubkey: player }
}

fn create_hand_permission<'info>(
    table_key: Pubkey,
    hand: &Box<Account<'info, Hand>>,
    permission: &UncheckedAccount<'info>,
    permission_program: &UncheckedAccount<'info>,
    vault: &UncheckedAccount<'info>,
    magic_program: &UncheckedAccount<'info>,
) -> Result<()> {
    if permission.owner == &PERMISSION_PROGRAM_ID && !permission.data_is_empty() {
        return Ok(());
    }
    let seeds: &[&[u8]] = &[HAND_SEED, table_key.as_ref(), hand.player.as_ref(), &[hand.bump]];
    CreateEphemeralPermissionCpi {
        payer: hand.to_account_info(),
        permissioned_account: hand.to_account_info(),
        permission: permission.to_account_info(),
        vault: vault.to_account_info(),
        magic_program: magic_program.to_account_info(),
        permission_program: permission_program.to_account_info(),
        args: EphemeralMembersArgs { is_private: true, members: vec![permission_member(hand.player)] },
    }
    .invoke_signed(&[seeds])?;
    Ok(())
}

// ---------------------------------------------------------------------- contexts

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct CreateTable<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(init, payer = host, space = 8 + Table::INIT_SPACE, seeds = [TABLE_SEED, &table_id.to_le_bytes()], bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: system-owned escrow PDA holding the buy-ins; never delegated.
    #[account(mut, seeds = [VAULT_SEED, table.key().as_ref()], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(init, payer = host, space = 8 + Hand::INIT_SPACE, seeds = [HAND_SEED, table.key().as_ref(), host.key().as_ref()], bump)]
    pub hand: Account<'info, Hand>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinTable<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: escrow PDA
    #[account(mut, seeds = [VAULT_SEED, table.key().as_ref()], bump = table.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(init, payer = player, space = 8 + Hand::INIT_SPACE, seeds = [HAND_SEED, table.key().as_ref(), player.key().as_ref()], bump)]
    pub hand: Account<'info, Hand>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct DelegateHand<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the seat's hand PDA, delegated by this instruction
    #[account(mut, del, seeds = [HAND_SEED, table.key().as_ref(), table.seats[seat as usize % MAX_SEATS].as_ref()], bump)]
    pub hand: UncheckedAccount<'info>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct StartGame<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the table PDA; deserialized and updated by hand before delegation
    #[account(mut, del, seeds = [TABLE_SEED, &table_id.to_le_bytes()], bump)]
    pub table: UncheckedAccount<'info>,
    /// CHECK: verified against the seats and the delegation program owner
    pub hand0: UncheckedAccount<'info>,
    /// CHECK: as above
    pub hand1: UncheckedAccount<'info>,
    /// CHECK: as above
    pub hand2: UncheckedAccount<'info>,
    /// CHECK: as above
    pub hand3: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CancelTable<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: escrow PDA
    #[account(mut, seeds = [VAULT_SEED, table.key().as_ref()], bump = table.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
pub struct Deal<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[0].as_ref()], bump = hand0.bump)]
    pub hand0: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[1].as_ref()], bump = hand1.bump)]
    pub hand1: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[2].as_ref()], bump = hand2.bump)]
    pub hand2: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[3].as_ref()], bump = hand3.bump)]
    pub hand3: Box<Account<'info, Hand>>,
    /// CHECK: [PERMISSION_SEED, hand0] under the permission program
    #[account(mut, seeds = [PERMISSION_SEED, hand0.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission0: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand1.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission1: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand2.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission2: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand3.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission3: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: one of the SDK VRF queues
    #[account(mut, constraint =
        oracle_queue.key() == mb_vrf::consts::DEFAULT_EPHEMERAL_QUEUE ||
        oracle_queue.key() == mb_vrf::consts::DEFAULT_EPHEMERAL_TEST_QUEUE @ HoldemError::BadAccount)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackDeal<'info> {
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[0].as_ref()], bump = hand0.bump)]
    pub hand0: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[1].as_ref()], bump = hand1.bump)]
    pub hand1: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[2].as_ref()], bump = hand2.bump)]
    pub hand2: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[3].as_ref()], bump = hand3.bump)]
    pub hand3: Box<Account<'info, Hand>>,
}

#[derive(Accounts)]
pub struct OpenBetting<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: Hydra crank PDA `[b"crank", table, crank_seed]`, checked in the handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program, invoked via CPI
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

#[derive(Accounts, Session)]
pub struct Act<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    #[session(signer = signer, authority = table.to_act_player())]
    pub session_token: Option<Account<'info, SessionTokenV2>>,
}

#[derive(Accounts)]
pub struct Tick<'info> {
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: instructions sysvar, read to verify the Hydra crank caller
    #[account(address = Instructions::id())]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[0].as_ref()], bump = hand0.bump)]
    pub hand0: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[1].as_ref()], bump = hand1.bump)]
    pub hand1: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[2].as_ref()], bump = hand2.bump)]
    pub hand2: Box<Account<'info, Hand>>,
    #[account(mut, seeds = [HAND_SEED, table.key().as_ref(), table.seats[3].as_ref()], bump = hand3.bump)]
    pub hand3: Box<Account<'info, Hand>>,
    /// CHECK: [PERMISSION_SEED, hand0] under the permission program
    #[account(mut, seeds = [PERMISSION_SEED, hand0.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission0: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand1.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission1: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand2.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission2: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut, seeds = [PERMISSION_SEED, hand3.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission3: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: must equal table.crank (checked in the handler)
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program, invoked via CPI
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
    /// CHECK: validator-scoped magic fee vault (checked against table.validator); required
    /// because the intent payer (the table) is delegated
    #[account(mut)]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: the table's escrow PDA (read-only clone on the ER); signs as the action's escrow
    /// authority
    #[account(seeds = [VAULT_SEED, table.key().as_ref()], bump = table.vault_bump)]
    pub vault: UncheckedAccount<'info>,
}

/// Account order = the `CallHandler` accounts scheduled in `settle`, then what DLP
/// `CallHandlerV2` appends (source program, escrow authority, escrow) — as in the magic-actions
/// example.
#[action]
#[derive(Accounts)]
pub struct Payout<'info> {
    /// CHECK: committed table; owner, PDA and phase checked in `do_payout`
    pub table: UncheckedAccount<'info>,
    /// CHECK: escrow PDA, checked in `do_payout`
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[0]
    #[account(mut)]
    pub seat0: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[1]
    #[account(mut)]
    pub seat1: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[2]
    #[account(mut)]
    pub seat2: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[3]
    #[account(mut)]
    pub seat3: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: the program that scheduled the action (passed by DLP `CallHandlerV2`)
    #[account(address = crate::ID)]
    pub source_program: UncheckedAccount<'info>,
    /// CHECK: must be the vault (checked in the handler)
    pub escrow_auth: UncheckedAccount<'info>,
    /// CHECK: Magic escrow PDA of the vault. Only the delegation program can sign for it, which
    /// restricts this instruction to the post-commit action path.
    #[account(signer, address = ephemeral_balance_pda_from_payer(&escrow_auth.key(), ACTION_ESCROW_INDEX))]
    pub escrow: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClaimPayout<'info> {
    /// CHECK: committed table; owner, PDA and phase checked in `do_payout`
    pub table: UncheckedAccount<'info>,
    /// CHECK: escrow PDA, checked in `do_payout`
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[0]
    #[account(mut)]
    pub seat0: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[1]
    #[account(mut)]
    pub seat1: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[2]
    #[account(mut)]
    pub seat2: UncheckedAccount<'info>,
    /// CHECK: must equal table.seats[3]
    #[account(mut)]
    pub seat3: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

// Compile-time guards on the token registry.
const _: () = assert!(TOKENS.len() == DECK_SIZE);
const _: () = assert!(DECK_SIZE <= 32, "dealt_mask is a u32");
const _: () = assert!(MAX_SEATS * HAND_SIZE <= DECK_SIZE);
