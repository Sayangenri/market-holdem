//! Market Hold'em — Phase 0 risk spike.
//!
//! Proves on the devnet TEE (Private Ephemeral Rollup) validator:
//!   1. delegate + ER-local EphemeralPermission (private, owner-only), later flipped public
//!   2. VRF request from inside the TEE ER (DEFAULT_EPHEMERAL_QUEUE) + scoped callback
//!   3. Pricing-oracle feed read inside a TEE ER instruction, with freshness checks
//!   4. Hydra crank created on the TEE ER firing a crank-only handler
//! plus commit + undelegate back to base.
//!
//! Patterns copied from magicblock-engine-examples (sealed-auction, crank-counter,
//! rewards-delegated-vrf) and the ephemeral-rollups-sdk 0.18.2 source.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::SysvarId;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, PERMISSION_SEED,
    TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::crank::hydra::{
    ephemeral as hydra_cpi, find_ephemeral_crank_pda, require_hydra_crank, CreateArgs,
};
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_rollups_sdk::ephemeral_accounts::rent as ephemeral_rent;
use ephemeral_rollups_sdk::vrf::{
    self as mb_vrf,
    consts::program_identity_pubkey,
    instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
    types::SerializableAccountMeta,
};
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use hydra_api::state::{crank_account_size, region_len_for};

declare_id!("2x3xdJPqSqzP77wxXfVCpc4jWSAUicPiNLemvNtjyDXe");

pub const PROBE_SEED: &[u8] = b"probe";
const MAX_MEMBERS: usize = 1;
const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);

/// MagicBlock Pricing Oracle program (PriCems…), owner of every ER feed account.
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/// SOL/USD feed: PDA ["price_feed","pyth-lazer","6"] under PriCems… (verified on devnet-tee).
pub const SOL_USD_FEED: Pubkey = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
/// Exponent from pyth_lazer_list.json (SOL/USD = -8). The account stores +8 as a decimals count.
pub const SOL_USD_LIST_EXPONENT: i32 = -8;
/// Anchor discriminator of `PriceUpdateV3` (real-time-pricing-oracle wire.rs FEED_DISCRIMINATOR).
const FEED_DISCRIMINATOR: [u8; 8] = [234, 161, 14, 36, 172, 239, 15, 232];
const MAX_PRICE_AGE_SECS: i64 = 30;

#[ephemeral]
#[program]
pub mod mh_spike {
    use super::*;

    /// BASE: create the probe and pre-fund it for the permission's and the crank's ephemeral rent.
    pub fn initialize(ctx: Context<Initialize>, secret: u64) -> Result<()> {
        let info = ctx.accounts.probe.to_account_info();
        let (metas, data) = scheduled_tick(&info.key());
        let needed = Rent::get()?.minimum_balance(info.data_len())
            + ephemeral_rent(EphemeralPermission::size_of(MAX_MEMBERS) as u32)
            + ephemeral_rent(crank_account_size(region_len_for(metas.len(), data.len())) as u32);
        let missing = needed.saturating_sub(info.lamports());
        if missing > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer { from: ctx.accounts.owner.to_account_info(), to: info },
                ),
                missing,
            )?;
        }
        let p = &mut ctx.accounts.probe;
        p.owner = ctx.accounts.owner.key();
        p.secret = secret;
        p.bump = ctx.bumps.probe;
        Ok(())
    }

    /// BASE: delegate the probe to the validator passed as remaining account 0 (the TEE).
    pub fn delegate_probe(ctx: Context<DelegateProbe>) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        ctx.accounts.delegate_probe(
            &ctx.accounts.owner,
            &[PROBE_SEED, owner.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// ER: create the ER-local permission, private, owner as the only member.
    pub fn init_permission(ctx: Context<PermissionCtx>) -> Result<()> {
        if ctx.accounts.permission.owner == &PERMISSION_PROGRAM_ID
            && !ctx.accounts.permission.data_is_empty()
        {
            msg!("permission already exists");
            return Ok(());
        }
        let owner = ctx.accounts.probe.owner;
        let seeds: &[&[u8]] = &[PROBE_SEED, owner.as_ref(), &[ctx.accounts.probe.bump]];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.probe.to_account_info(),
            permissioned_account: ctx.accounts.probe.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs { is_private: true, members: vec![member(owner)] },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// ER: flip the permission to public (what showdown will do).
    pub fn set_public(ctx: Context<PermissionCtx>) -> Result<()> {
        let owner = ctx.accounts.probe.owner;
        let seeds: &[&[u8]] = &[PROBE_SEED, owner.as_ref(), &[ctx.accounts.probe.bump]];
        UpdateEphemeralPermissionCpi {
            payer: ctx.accounts.probe.to_account_info(),
            permissioned_account: ctx.accounts.probe.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority: ctx.accounts.probe.to_account_info(),
            authority_is_signer: false,
            args: EphemeralMembersArgs { is_private: false, members: vec![member(owner)] },
        }
        .invoke_signed(&[seeds])?;
        ctx.accounts.probe.is_public = true;
        Ok(())
    }

    /// ER: request VRF randomness through the delegated ephemeral queue.
    pub fn request_randomness(ctx: Context<RequestRandomnessCtx>, client_seed: u8) -> Result<()> {
        let params = RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: instruction::CallbackRandomness::DISCRIMINATOR.to_vec(),
            caller_seed: [client_seed; 32],
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: ctx.accounts.probe.key(),
                is_signer: false,
                is_writable: true,
            }]),
            callback_args: None,
        };
        let ix = create_request_randomness_ix_const(params, PROGRAM_IDENTITY);
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        ctx.accounts.probe.vrf_pending = true;
        Ok(())
    }

    /// VRF callback; `#[vrf_callback]` injects the scoped identity signer check.
    pub fn callback_randomness(ctx: Context<CallbackRandomnessCtx>, randomness: [u8; 32]) -> Result<()> {
        let p = &mut ctx.accounts.probe;
        p.rnd = randomness;
        p.rnd_count = p.rnd_count.saturating_add(1);
        p.vrf_pending = false;
        msg!("vrf callback: first byte {} roll(1..6)={}", randomness[0], mb_vrf::rnd::random_u8_with_range(&randomness, 1, 6));
        Ok(())
    }

    /// ER: read SOL/USD from the oracle inside the instruction, with key/owner/discriminator/
    /// feed-id/posted-slot/freshness/positivity checks.
    pub fn read_price(ctx: Context<ReadPrice>) -> Result<()> {
        let feed = &ctx.accounts.price_feed;
        require_keys_eq!(*feed.owner, ORACLE_PROGRAM_ID, SpikeError::BadFeed);
        let data = feed.try_borrow_data()?;
        require!(data.len() >= 133 && data[..8] == FEED_DISCRIMINATOR, SpikeError::BadFeed);
        let mut body: &[u8] = &data[8..];
        let upd = PriceUpdateV3Raw::deserialize(&mut body).map_err(|_| error!(SpikeError::BadFeed))?;
        require!(upd.price_message.feed_id == feed.key().to_bytes(), SpikeError::BadFeed);
        require!(upd.posted_slot > 0, SpikeError::BadFeed);
        require!(upd.price_message.price > 0, SpikeError::BadPrice);
        require_eq!(upd.price_message.exponent, -SOL_USD_LIST_EXPONENT, SpikeError::BadFeed);
        let clock = Clock::get()?;
        let age = clock.unix_timestamp - upd.price_message.publish_time;
        msg!(
            "oracle: price={} exp={} publish_time={} clock_ts={} age={}s posted_slot={} clock_slot={}",
            upd.price_message.price, SOL_USD_LIST_EXPONENT, upd.price_message.publish_time,
            clock.unix_timestamp, age, upd.posted_slot, clock.slot
        );
        require!(age <= MAX_PRICE_AGE_SECS && age >= -5, SpikeError::StalePrice);
        let p = &mut ctx.accounts.probe;
        p.price = upd.price_message.price;
        p.price_publish_time = upd.price_message.publish_time;
        p.price_read_slot = clock.slot;
        p.price_age_secs = age;
        Ok(())
    }

    /// ER: create a Hydra crank sponsored by the delegated probe that calls `tick`.
    pub fn schedule_tick(ctx: Context<ScheduleTick>, seed: [u8; 32], interval_slots: u64, iterations: u64) -> Result<()> {
        let (expected, _) = find_ephemeral_crank_pda(&ctx.accounts.probe.key().to_bytes(), &seed);
        require_keys_eq!(ctx.accounts.crank.key(), Pubkey::new_from_array(expected.to_bytes()), SpikeError::BadCrank);
        let (metas, data) = scheduled_tick(&ctx.accounts.probe.key());
        let owner = ctx.accounts.probe.owner;
        let bump = ctx.accounts.probe.bump;
        hydra_cpi::create(
            &ctx.accounts.probe.to_account_info(),
            &ctx.accounts.crank.to_account_info(),
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.magic_program.to_account_info(),
            &CreateArgs {
                seed,
                authority: ctx.accounts.payer.key().to_bytes(),
                start_slot: Clock::get()?.slot + interval_slots,
                interval_slots,
                remaining: iterations,
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[ScheduledIx { program_id: crate::ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[PROBE_SEED, owner.as_ref(), &[bump]]],
        )?;
        let p = &mut ctx.accounts.probe;
        p.crank = ctx.accounts.crank.key();
        p.crank_start_slot = Clock::get()?.slot;
        Ok(())
    }

    /// Crank-only handler.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        require_hydra_crank(&ctx.accounts.instructions_sysvar.to_account_info(), &ctx.accounts.probe.crank, 0)?;
        let slot = Clock::get()?.slot;
        let p = &mut ctx.accounts.probe;
        p.ticks += 1;
        p.last_tick_slot = slot;
        msg!("tick #{} at slot {}", p.ticks, slot);
        Ok(())
    }

    /// ER: close the permission and commit + undelegate the probe back to base.
    pub fn undelegate(ctx: Context<UndelegateProbe>) -> Result<()> {
        let owner = ctx.accounts.probe.owner;
        let seeds: &[&[u8]] = &[PROBE_SEED, owner.as_ref(), &[ctx.accounts.probe.bump]];
        if !ctx.accounts.permission.data_is_empty() {
            CloseEphemeralPermissionCpi {
                payer: ctx.accounts.probe.to_account_info(),
                permissioned_account: ctx.accounts.probe.to_account_info(),
                permission: ctx.accounts.permission.to_account_info(),
                vault: ctx.accounts.ephemeral_vault.to_account_info(),
                magic_program: ctx.accounts.magic_program.to_account_info(),
                permission_program: ctx.accounts.permission_program.to_account_info(),
                authority: ctx.accounts.probe.to_account_info(),
                authority_is_signer: false,
            }
            .invoke_signed(&[seeds])?;
        }
        ctx.accounts.probe.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.probe.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }
}

fn member(pubkey: Pubkey) -> Member {
    Member { flags: AUTHORITY_FLAG | TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG, pubkey }
}

/// `tick` as scheduled by Hydra: no signers, no crank PDA, instructions sysvar read-only.
fn scheduled_tick(probe: &Pubkey) -> ([SchedMeta; 2], Vec<u8>) {
    (
        [SchedMeta::writable(probe.to_bytes()), SchedMeta::readonly(Instructions::id().to_bytes())],
        anchor_lang::InstructionData::data(&crate::instruction::Tick {}),
    )
}

// ---- oracle account mirror (PriceUpdateV3 = receiver PriceUpdateV2 layout) ----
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

#[account]
#[derive(InitSpace)]
pub struct Probe {
    pub owner: Pubkey,
    pub secret: u64,
    pub rnd: [u8; 32],
    pub rnd_count: u32,
    pub vrf_pending: bool,
    pub price: i64,
    pub price_publish_time: i64,
    pub price_read_slot: u64,
    pub price_age_secs: i64,
    pub crank: Pubkey,
    pub crank_start_slot: u64,
    pub ticks: u64,
    pub last_tick_slot: u64,
    pub is_public: bool,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = owner, space = 8 + Probe::INIT_SPACE, seeds = [PROBE_SEED, owner.key().as_ref()], bump)]
    pub probe: Account<'info, Probe>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateProbe<'info> {
    pub owner: Signer<'info>,
    /// CHECK: probe PDA to delegate
    #[account(mut, del, seeds = [PROBE_SEED, owner.key().as_ref()], bump)]
    pub probe: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct PermissionCtx<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PROBE_SEED, owner.key().as_ref()], bump = probe.bump, has_one = owner)]
    pub probe: Account<'info, Probe>,
    /// CHECK: [PERMISSION_SEED, probe] under the permission program
    #[account(mut, seeds = [PERMISSION_SEED, probe.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestRandomnessCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PROBE_SEED, payer.key().as_ref()], bump = probe.bump)]
    pub probe: Account<'info, Probe>,
    /// CHECK: must be one of the SDK queues
    #[account(mut, constraint =
        oracle_queue.key() == mb_vrf::consts::DEFAULT_EPHEMERAL_QUEUE ||
        oracle_queue.key() == mb_vrf::consts::DEFAULT_QUEUE @ SpikeError::BadQueue)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackRandomnessCtx<'info> {
    #[account(mut)]
    pub probe: Account<'info, Probe>,
}

#[derive(Accounts)]
pub struct ReadPrice<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PROBE_SEED, owner.key().as_ref()], bump = probe.bump, has_one = owner)]
    pub probe: Account<'info, Probe>,
    /// CHECK: key pinned; owner/discriminator/fields checked in the handler
    #[account(address = SOL_USD_FEED @ SpikeError::BadFeed)]
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ScheduleTick<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PROBE_SEED, probe.owner.as_ref()], bump = probe.bump, constraint = probe.owner == payer.key() @ SpikeError::BadCrank)]
    pub probe: Account<'info, Probe>,
    /// CHECK: checked in handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Tick<'info> {
    #[account(mut, seeds = [PROBE_SEED, probe.owner.as_ref()], bump = probe.bump)]
    pub probe: Account<'info, Probe>,
    /// CHECK: instructions sysvar
    #[account(address = Instructions::id())]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct UndelegateProbe<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PROBE_SEED, payer.key().as_ref()], bump = probe.bump)]
    pub probe: Account<'info, Probe>,
    /// CHECK: [PERMISSION_SEED, probe] under the permission program
    #[account(mut, seeds = [PERMISSION_SEED, probe.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed id
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
}

#[error_code]
pub enum SpikeError {
    #[msg("bad oracle feed account")]
    BadFeed,
    #[msg("non-positive price")]
    BadPrice,
    #[msg("stale oracle price")]
    StalePrice,
    #[msg("bad crank")]
    BadCrank,
    #[msg("bad vrf queue")]
    BadQueue,
}
