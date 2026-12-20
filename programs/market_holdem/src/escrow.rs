//! Token tables: USDC buy-ins played with CHIP, and demo tables (virtual credits, nothing
//! escrowed). See NOTES.md, "USDC + CHIP tables".
//!
//! - USDC (`Config::token_mint`) never leaves the base layer. `create_token_table` /
//!   `join_token_table` move each 0.5 USDC (or whatever the buy-in is) into the vault PDA's
//!   ATA, and mint the seat 24 CHIP (`Config::chip_mint`, mint authority = the `chip-mint` PDA)
//!   into its stack: the ATA of the seat's `["stack", table, player]` PDA.
//! - Once the table is full, `delegate_chips(i)` (permissionless, five calls: the four stacks and
//!   the pot, which is the vault's CHIP ATA) moves each stack into its eATA under MagicBlock's
//!   eSPL program and delegates it to the configured validator; the last call also delegates the
//!   table's `TokenPayout` record. `start_game` needs all of it.
//! - On the TEE a delegated eATA shows up as a normal SPL token account at its owner's canonical
//!   ATA. Every `act` moves the acting seat's new contribution in CHIP from its stack to the pot.
//!   `settle` copies the result into `TokenPayout`; `pay_chips` moves what antes and timeouts
//!   still owe, pays the pot to the winners' stacks, fixes each seat's USDC amount (and the
//!   commission) and commits the record to base.
//! - Base again: `claim_usdc(seat)` sends a seat its USDC from the vault ATA to its own ATA,
//!   once. Anyone may call it; the destination is fixed. Unused balance, winnings and voids all
//!   go this way. `cancel_table` refunds USDC from the vault ATA and burns the unused CHIP.
//!
//! CHIP is an accounting token: it has no claim on USDC except through a table's record, so CHIP
//! held anywhere else (or donated to a stack) is worth nothing to anyone.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::{invoke, invoke_signed},
};
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{self, Mint, Token, TokenAccount};
use ephemeral_rollups_sdk::consts::{ESPL_TOKEN_PROGRAM_ID, MAGIC_PROGRAM_ID};

use crate::config::{Config, CONFIG_SEED};
use crate::errors::HoldemError;
use crate::events::{ChipsSettled, UsdcClaimed};
use crate::state::*;

/// Marker in `Table::token_mint` for demo tables. Not a mint: 32 ASCII bytes nobody can own.
pub const DEMO_CREDITS: Pubkey = Pubkey::new_from_array(*b"market-holdem-demo-credits-only!");
pub const PAYOUT_SEED: &[u8] = b"payout";
pub const STACK_SEED: &[u8] = b"stack";
/// Mint authority of the CHIP mint.
pub const CHIP_MINT_AUTH_SEED: &[u8] = b"chip-mint";
/// `delegate_chips` index of the pot (0–3 are the seats' stacks); `claim_usdc` index of the
/// treasury.
pub const POT: u8 = 4;
pub const TREASURY: u8 = 4;
/// `TokenPayout::chips_ready` once the four stacks and the pot are delegated.
pub const ALL_CHIPS: u8 = 0b1_1111;

pub fn is_sol_table(t: &Table) -> bool {
    t.token_mint == Pubkey::default()
}

pub fn is_demo_table(t: &Table) -> bool {
    t.token_mint == DEMO_CREDITS
}

pub fn is_token_table(t: &Table) -> bool {
    !is_sol_table(t) && !is_demo_table(t)
}

/// eSPL instructions this program CPIs. Account orders follow the eSPL processors (`program/src/
/// processor/*.rs` at `bac6239`) and the TS SDK 0.18.2 builders, which agree. The Rust wrappers in
/// `ephemeral-rollups-sdk` 0.18.2 (`src/spl/cpi/*.rs`) get the init signer wrong, and its `spl`
/// feature can't be used anyway: it pulls in `getrandom` 0.4, which has no SBF backend.
pub mod espl {
    use super::*;

    const INITIALIZE_EPHEMERAL_ATA: u8 = 0;
    const DEPOSIT_SPL_TOKENS: u8 = 2;
    const DELEGATE_EPHEMERAL_ATA: u8 = 4;

    /// `[eata (w), payer (w, s), user, mint, system]`. The payer funds the account and must sign
    /// (as in the TS SDK's `initEphemeralAtaIx`; the 0.18.2 Rust wrapper leaves the signer flag
    /// off, and the CPI then fails with a privilege escalation).
    pub fn initialize_ephemeral_ata<'info>(eata: &AccountInfo<'info>, payer: &AccountInfo<'info>, user: &AccountInfo<'info>, mint: &AccountInfo<'info>, system: &AccountInfo<'info>) -> Result<()> {
        let ix = Instruction {
            program_id: ESPL_TOKEN_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(eata.key(), false),
                AccountMeta::new(payer.key(), true),
                AccountMeta::new_readonly(user.key(), false),
                AccountMeta::new_readonly(mint.key(), false),
                AccountMeta::new_readonly(system.key(), false),
            ],
            data: vec![INITIALIZE_EPHEMERAL_ATA],
        };
        invoke(&ix, &[eata.clone(), payer.clone(), user.clone(), mint.clone(), system.clone()])?;
        Ok(())
    }

    /// `[eata (w), global vault, mint, source (w), global vault ATA (w), authority (s), token
    /// program]` + u64 amount. Here the source is the table vault's ATA and the vault PDA signs.
    #[allow(clippy::too_many_arguments)]
    pub fn deposit_spl_tokens<'info>(
        eata: &AccountInfo<'info>,
        espl_vault: &AccountInfo<'info>,
        mint: &AccountInfo<'info>,
        source: &AccountInfo<'info>,
        espl_vault_ata: &AccountInfo<'info>,
        authority: &AccountInfo<'info>,
        authority_seeds: &[&[u8]],
        token_program: &AccountInfo<'info>,
        amount: u64,
    ) -> Result<()> {
        let mut data = vec![DEPOSIT_SPL_TOKENS];
        data.extend_from_slice(&amount.to_le_bytes());
        let ix = Instruction {
            program_id: ESPL_TOKEN_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(eata.key(), false),
                AccountMeta::new_readonly(espl_vault.key(), false),
                AccountMeta::new_readonly(mint.key(), false),
                AccountMeta::new(source.key(), false),
                AccountMeta::new(espl_vault_ata.key(), false),
                AccountMeta::new_readonly(authority.key(), true),
                AccountMeta::new_readonly(token_program.key(), false),
            ],
            data,
        };
        invoke_signed(
            &ix,
            &[
                eata.clone(),
                espl_vault.clone(),
                mint.clone(),
                source.clone(),
                espl_vault_ata.clone(),
                authority.clone(),
                token_program.clone(),
            ],
            &[authority_seeds],
        )?;
        Ok(())
    }

    /// `[payer (w,s), eata (w), eSPL program, buffer (w), record (w), metadata (w), delegation
    /// program, system]`, data = tag + validator. Idempotent for the same validator.
    #[allow(clippy::too_many_arguments)]
    pub fn delegate_ephemeral_ata<'info>(
        payer: &AccountInfo<'info>,
        eata: &AccountInfo<'info>,
        espl_program: &AccountInfo<'info>,
        buffer: &AccountInfo<'info>,
        record: &AccountInfo<'info>,
        metadata: &AccountInfo<'info>,
        delegation_program: &AccountInfo<'info>,
        system: &AccountInfo<'info>,
        validator: &Pubkey,
    ) -> Result<()> {
        let mut data = vec![DELEGATE_EPHEMERAL_ATA];
        data.extend_from_slice(validator.as_ref());
        let ix = Instruction {
            program_id: ESPL_TOKEN_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(payer.key(), true),
                AccountMeta::new(eata.key(), false),
                AccountMeta::new_readonly(espl_program.key(), false),
                AccountMeta::new(buffer.key(), false),
                AccountMeta::new(record.key(), false),
                AccountMeta::new(metadata.key(), false),
                AccountMeta::new_readonly(delegation_program.key(), false),
                AccountMeta::new_readonly(system.key(), false),
            ],
            data,
        };
        invoke(
            &ix,
            &[
                payer.clone(),
                eata.clone(),
                espl_program.clone(),
                buffer.clone(),
                record.clone(),
                metadata.clone(),
                delegation_program.clone(),
                system.clone(),
            ],
        )?;
        Ok(())
    }
}

/// A token table's accounts and result. Created with the table (commission terms copied from
/// `Config`), delegated with the CHIP, written by `settle` and `pay_chips` on the ER, committed
/// back to base, where `claim_usdc` pays from it.
#[account]
#[derive(InitSpace)]
pub struct TokenPayout {
    pub table: Pubkey,
    /// USDC.
    pub mint: Pubkey,
    pub chip_mint: Pubkey,
    pub seats: [Pubkey; MAX_SEATS],
    pub buy_in: u64,
    /// USDC base units per betting unit, and CHIP base units per betting unit.
    pub unit: u64,
    pub chip_unit: u64,
    pub rake_bps: u16,
    pub rake_cap: u64,
    pub treasury: Pubkey,
    /// Bits 0–3: that seat's stack is in eSPL on the validator; bit 4: the pot.
    pub chips_ready: u8,
    // ---- written by `settle`
    pub settled: bool,
    pub voided: bool,
    /// USDC base units, as on the table (not zeroed by a void).
    pub pot: u64,
    pub total_contrib: [u64; MAX_SEATS],
    pub winners: u8,
    /// CHIP base units the seats had moved into the pot when the hand ended.
    pub chips_in: [u64; MAX_SEATS],
    // ---- written by `pay_chips`
    pub paid: bool,
    pub chips: [u64; MAX_SEATS],
    pub amounts: [u64; MAX_SEATS],
    pub rake: u64,
    // ---- written by `claim_usdc`: bits 0–3 seats, bit 4 the treasury
    pub claimed: u8,
    pub bump: u8,
    pub vault_bump: u8,
}

pub fn token_payout_pda(table: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[PAYOUT_SEED, table.as_ref()], &crate::ID).0
}

pub fn stack_pda(table: &Pubkey, player: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[STACK_SEED, table.as_ref(), player.as_ref()], &crate::ID)
}

pub fn chip_mint_authority() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[CHIP_MINT_AUTH_SEED], &crate::ID)
}

/// `owner`'s eATA for `mint` under eSPL.
pub fn eata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), mint.as_ref()], &ESPL_TOKEN_PROGRAM_ID).0
}

fn chips_for(contrib: u64, unit: u64, chip_unit: u64) -> u64 {
    contrib / unit * chip_unit
}

/// Delegated to `validator`: owned by the delegation program, with a delegation record naming it
/// (DLP `DelegationRecord`: 8-byte discriminator, then the validator).
pub fn require_delegated_to(account: &AccountInfo, record: &AccountInfo, validator: &Pubkey) -> Result<()> {
    let dlp = ephemeral_rollups_sdk::cpi::DELEGATION_PROGRAM_ID;
    require_keys_eq!(*account.owner, dlp, HoldemError::TokensNotDelegated);
    let expected = ephemeral_rollups_sdk::pda::delegation_record_pda_from_delegated_account(&account.key());
    require_keys_eq!(record.key(), expected, HoldemError::BadTokenAccounts);
    require_keys_eq!(*record.owner, dlp, HoldemError::TokensNotDelegated);
    let data = record.try_borrow_data()?;
    require!(data.len() >= 40, HoldemError::TokensNotDelegated);
    require!(data[8..40] == validator.to_bytes(), HoldemError::TokensNotDelegated);
    Ok(())
}

/// Plain SPL transfer, signed by a PDA of this program (the vault or a stack).
pub fn pda_transfer<'info>(
    token_program: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    seeds: &[&[u8]],
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer(
        CpiContext::new_with_signer(
            token_program.key(),
            token::Transfer { from: from.clone(), to: to.clone(), authority: authority.clone() },
            &[seeds],
        ),
        amount,
    )
}

/// Burn what is left in a stack (a table cancelled before its CHIP went into eSPL).
pub fn burn_stack<'info>(
    token_program: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    stack_ata: &AccountInfo<'info>,
    stack: &AccountInfo<'info>,
    seeds: &[&[u8]],
) -> Result<()> {
    let amount = {
        let d = stack_ata.try_borrow_data()?;
        if stack_ata.owner != &token::ID || d.len() < 72 {
            return Ok(());
        }
        u64::from_le_bytes(d[64..72].try_into().unwrap())
    };
    if amount == 0 {
        return Ok(());
    }
    token::burn(
        CpiContext::new_with_signer(
            token_program.key(),
            token::Burn { mint: mint.clone(), from: stack_ata.clone(), authority: stack.clone() },
            &[seeds],
        ),
        amount,
    )
}

/// Buy-in for one seat: the player's USDC into the vault ATA, 24 CHIP into the seat's stack.
#[allow(clippy::too_many_arguments)]
pub fn buy_in<'info>(
    token_program: &AccountInfo<'info>,
    player: &AccountInfo<'info>,
    player_ata: &AccountInfo<'info>,
    vault_ata: &AccountInfo<'info>,
    chip_mint: &AccountInfo<'info>,
    chip_mint_authority: &AccountInfo<'info>,
    chip_mint_authority_bump: u8,
    stack_ata: &AccountInfo<'info>,
    buy_in: u64,
    chip_unit: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new(token_program.key(), token::Transfer { from: player_ata.clone(), to: vault_ata.clone(), authority: player.clone() }),
        buy_in,
    )?;
    token::mint_to(
        CpiContext::new_with_signer(
            token_program.key(),
            token::MintTo { mint: chip_mint.clone(), to: stack_ata.clone(), authority: chip_mint_authority.clone() },
            &[&[CHIP_MINT_AUTH_SEED, &[chip_mint_authority_bump]]],
        ),
        BUY_IN_UNITS * chip_unit,
    )
}

/// CHIP base units per betting unit: one whole CHIP.
pub fn chip_unit(mint: &Mint) -> Result<u64> {
    require!(mint.decimals <= 9, HoldemError::BadConfig);
    Ok(10u64.pow(mint.decimals as u32))
}

/// On the ER, inside `act`: move the acting seat's new contribution from its stack to the pot.
pub fn move_contribution<'info>(t: &mut Table, table_key: &Pubkey, seat: usize, chips: &ActChips<'info>) -> Result<()> {
    let player = t.seats[seat];
    let (stack, bump) = stack_pda(table_key, &player);
    require_keys_eq!(chips.stack.key(), stack, HoldemError::BadTokenAccounts);
    require_keys_eq!(chips.stack_ata.key(), get_associated_token_address(&stack, &t.chip_mint), HoldemError::BadTokenAccounts);
    let vault = Pubkey::create_program_address(&[VAULT_SEED, table_key.as_ref(), &[t.vault_bump]], &crate::ID)
        .map_err(|_| error!(HoldemError::BadAccount))?;
    require_keys_eq!(chips.pot_ata.key(), get_associated_token_address(&vault, &t.chip_mint), HoldemError::BadTokenAccounts);
    let due = chips_for(t.total_contrib[seat], t.unit, t.chip_unit);
    let amount = due.checked_sub(t.chips_in[seat]).ok_or(HoldemError::Overflow)?;
    t.chips_in[seat] = due;
    pda_transfer(
        chips.token_program.as_ref(),
        chips.stack_ata.as_ref(),
        chips.pot_ata.as_ref(),
        chips.stack.as_ref(),
        &[STACK_SEED, table_key.as_ref(), player.as_ref(), &[bump]],
        amount,
    )
}

/// The CHIP accounts `act` takes on a token table.
pub struct ActChips<'info> {
    pub stack: UncheckedAccount<'info>,
    pub stack_ata: UncheckedAccount<'info>,
    pub pot_ata: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

// ------------------------------------------------------------------ accounts

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct CreateTokenTable<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ HoldemError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = host, space = 8 + Table::INIT_SPACE, seeds = [TABLE_SEED, &table_id.to_le_bytes()], bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the table's vault PDA: owns the USDC escrow and the CHIP pot (holds no SOL stakes)
    #[account(seeds = [VAULT_SEED, table.key().as_ref()], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(init, payer = host, space = 8 + Hand::INIT_SPACE, seeds = [HAND_SEED, table.key().as_ref(), host.key().as_ref()], bump)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(init, payer = host, space = 8 + TokenPayout::INIT_SPACE, seeds = [PAYOUT_SEED, table.key().as_ref()], bump)]
    pub payout: Box<Account<'info, TokenPayout>>,
    #[account(address = config.token_mint @ HoldemError::WrongMint)]
    pub mint: Box<Account<'info, Mint>>,
    /// The USDC escrow: every buy-in until it is claimed or refunded. Never delegated.
    #[account(
        init_if_needed,
        payer = host,
        associated_token::mint = mint,
        associated_token::authority = vault,
        associated_token::token_program = token_program
    )]
    pub vault_ata: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = host)]
    pub host_ata: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.chip_mint @ HoldemError::WrongMint)]
    pub chip_mint: Box<Account<'info, Mint>>,
    /// CHECK: the CHIP mint authority PDA
    #[account(seeds = [CHIP_MINT_AUTH_SEED], bump)]
    pub chip_mint_authority: UncheckedAccount<'info>,
    /// CHECK: the host's stack PDA (owns its CHIP)
    #[account(seeds = [STACK_SEED, table.key().as_ref(), host.key().as_ref()], bump)]
    pub stack: UncheckedAccount<'info>,
    #[account(
        init,
        payer = host,
        associated_token::mint = chip_mint,
        associated_token::authority = stack,
        associated_token::token_program = token_program
    )]
    pub stack_ata: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinTokenTable<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ HoldemError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TABLE_SEED, &table.table_id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: vault PDA
    #[account(seeds = [VAULT_SEED, table.key().as_ref()], bump = table.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(init, payer = player, space = 8 + Hand::INIT_SPACE, seeds = [HAND_SEED, table.key().as_ref(), player.key().as_ref()], bump)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut, address = get_associated_token_address(&vault.key(), &table.token_mint) @ HoldemError::BadTokenAccounts)]
    pub vault_ata: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = table.token_mint, token::authority = player)]
    pub player_ata: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = table.chip_mint @ HoldemError::WrongMint)]
    pub chip_mint: Box<Account<'info, Mint>>,
    /// CHECK: the CHIP mint authority PDA
    #[account(seeds = [CHIP_MINT_AUTH_SEED], bump)]
    pub chip_mint_authority: UncheckedAccount<'info>,
    /// CHECK: the player's stack PDA
    #[account(seeds = [STACK_SEED, table.key().as_ref(), player.key().as_ref()], bump)]
    pub stack: UncheckedAccount<'info>,
    #[account(
        init,
        payer = player,
        associated_token::mint = chip_mint,
        associated_token::authority = stack,
        associated_token::token_program = token_program
    )]
    pub stack_ata: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Pays a settled token table's CHIP on the ER and fixes the USDC amounts. Permissionless; once.
#[ephemeral_rollups_sdk::anchor::commit]
#[derive(Accounts)]
pub struct PayChips<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PAYOUT_SEED, payout.table.as_ref()], bump = payout.bump)]
    pub payout: Box<Account<'info, TokenPayout>>,
    /// CHECK: vault PDA; signs the pot's transfers
    #[account(seeds = [VAULT_SEED, payout.table.as_ref()], bump = payout.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// The pot (the vault's delegated CHIP eATA, materialized at its canonical ATA).
    #[account(mut, address = get_associated_token_address(&vault.key(), &payout.chip_mint) @ HoldemError::BadTokenAccounts)]
    pub pot_ata: Box<Account<'info, TokenAccount>>,
    /// CHECK: stack PDAs of seats 0–3 and their ATAs, checked in the handler
    pub stack0: UncheckedAccount<'info>,
    /// CHECK: as above
    pub stack1: UncheckedAccount<'info>,
    /// CHECK: as above
    pub stack2: UncheckedAccount<'info>,
    /// CHECK: as above
    pub stack3: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut)]
    pub stack_ata0: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut)]
    pub stack_ata1: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut)]
    pub stack_ata2: UncheckedAccount<'info>,
    /// CHECK: as above
    #[account(mut)]
    pub stack_ata3: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

pub fn pay(mut ctx: Context<PayChips>) -> Result<()> {
    use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};
    let a = &ctx.accounts;
    require!(a.payout.settled, HoldemError::NotSettled);
    require!(!a.payout.paid, HoldemError::TokensAlreadyPaid);
    require_keys_eq!(a.magic_program.key(), MAGIC_PROGRAM_ID, HoldemError::BadTokenAccounts);
    let p = &a.payout;
    let table = p.table;
    let stacks = [&a.stack0, &a.stack1, &a.stack2, &a.stack3];
    let atas = [&a.stack_ata0, &a.stack_ata1, &a.stack_ata2, &a.stack_ata3];
    let mut bumps = [0u8; MAX_SEATS];
    for s in 0..MAX_SEATS {
        let (k, b) = stack_pda(&table, &p.seats[s]);
        require_keys_eq!(stacks[s].key(), k, HoldemError::BadTokenAccounts);
        require_keys_eq!(atas[s].key(), get_associated_token_address(&k, &p.chip_mint), HoldemError::BadTokenAccounts);
        bumps[s] = b;
    }
    let stack_seeds = |s: usize| -> [&[u8]; 4] { [STACK_SEED, table.as_ref(), p.seats[s].as_ref(), std::slice::from_ref(&bumps[s])] };
    let vault_seeds: &[&[u8]] = &[VAULT_SEED, table.as_ref(), std::slice::from_ref(&p.vault_bump)];
    let tp = a.token_program.as_ref();
    let pot_ata = a.pot_ata.as_ref().as_ref();
    let cu = p.chip_unit;
    let start = BUY_IN_UNITS * cu;
    // 1. what antes and timeouts still owe the pot
    let mut contributed = [0u64; MAX_SEATS];
    for s in 0..MAX_SEATS {
        contributed[s] = chips_for(p.total_contrib[s], p.unit, cu);
        let owed = contributed[s].checked_sub(p.chips_in[s]).ok_or(HoldemError::Overflow)?;
        pda_transfer(tp, atas[s].as_ref(), pot_ata, stacks[s].as_ref(), &stack_seeds(s), owed)?;
    }
    // 2. the pot back out: to each contributor on a void, else to the winners (ties split, any
    //    CHIP remainder to the lowest winning seat)
    let mut chips = [0u64; MAX_SEATS];
    let mut back = [0u64; MAX_SEATS];
    if p.voided {
        back = contributed;
    } else {
        let pot_chips: u64 = contributed.iter().sum();
        let n = p.winners.count_ones() as u64;
        require!(n > 0, HoldemError::NotSettled);
        let share = pot_chips / n;
        let mut rem = pot_chips - share * n;
        for s in 0..MAX_SEATS {
            if p.winners & (1 << s) != 0 {
                back[s] = share + rem;
                rem = 0;
            }
        }
    }
    for s in 0..MAX_SEATS {
        pda_transfer(tp, pot_ata, atas[s].as_ref(), a.vault.as_ref(), vault_seeds, back[s])?;
        chips[s] = start - contributed[s] + back[s];
    }
    // 3. the USDC each seat may claim (and the commission): integer arithmetic on the base units
    let (amounts, rake) = if p.voided {
        ([p.buy_in; MAX_SEATS], 0)
    } else {
        let rake = crate::scoring::rake_amount(p.pot, p.rake_bps, p.rake_cap);
        let escrow = p.buy_in * MAX_SEATS as u64;
        let amounts = crate::scoring::payouts_after_rake(p.buy_in, &p.total_contrib, p.pot, p.winners, escrow, rake)
            .ok_or(HoldemError::VaultShort)?;
        (amounts, rake)
    };
    // nothing created or lost
    require!(amounts.iter().sum::<u64>() + rake == p.buy_in * MAX_SEATS as u64, HoldemError::VaultShort);
    require!(chips.iter().sum::<u64>() == start * MAX_SEATS as u64, HoldemError::VaultShort);
    let voided = p.voided;
    let a = &mut ctx.accounts;
    a.payout.paid = true;
    a.payout.chips = chips;
    a.payout.amounts = amounts;
    a.payout.rake = rake;
    emit!(ChipsSettled { table, chips, amounts, rake, voided });
    // the record goes back to base, where `claim_usdc` pays from it
    a.payout.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(a.payer.to_account_info(), a.magic_context.to_account_info(), a.magic_program.to_account_info())
        .commit_and_undelegate(&[a.payout.to_account_info()])
        .build_and_invoke()?;
    Ok(())
}

/// One seat's USDC (or the treasury's commission) from the escrow to its own ATA. Base layer,
/// after `pay_chips`' commit has landed. Anyone may call it (bots, a keeper, the player); the
/// money only ever goes to the seat's wallet.
#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct ClaimUsdc<'info> {
    /// Pays for the recipient's ATA if it has none.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [PAYOUT_SEED, payout.table.as_ref()], bump = payout.bump)]
    pub payout: Box<Account<'info, TokenPayout>>,
    /// CHECK: vault PDA; signs the transfer
    #[account(seeds = [VAULT_SEED, payout.table.as_ref()], bump = payout.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&vault.key(), &payout.mint) @ HoldemError::BadTokenAccounts)]
    pub vault_ata: Box<Account<'info, TokenAccount>>,
    /// CHECK: the seat's wallet (or the treasury), checked in the handler
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: the recipient's USDC ATA; created if missing
    #[account(mut, address = get_associated_token_address(&recipient.key(), &payout.mint) @ HoldemError::BadTokenAccounts)]
    pub recipient_ata: UncheckedAccount<'info>,
    #[account(address = payout.mint @ HoldemError::WrongMint)]
    pub mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn claim(ctx: Context<ClaimUsdc>, seat: u8) -> Result<()> {
    let a = &ctx.accounts;
    let p = &a.payout;
    require!(p.paid, HoldemError::NotPaid);
    require!(seat <= TREASURY, HoldemError::BadSeat);
    let bit = 1u8 << seat;
    require!(p.claimed & bit == 0, HoldemError::AlreadyClaimed);
    let (to, amount) = if seat == TREASURY { (p.treasury, p.rake) } else { (p.seats[seat as usize], p.amounts[seat as usize]) };
    require_keys_eq!(a.recipient.key(), to, HoldemError::BadTokenAccounts);
    let table = p.table;
    if amount > 0 {
        anchor_spl::associated_token::create_idempotent(CpiContext::new(
            a.associated_token_program.key(),
            anchor_spl::associated_token::Create {
                payer: a.caller.to_account_info(),
                associated_token: a.recipient_ata.to_account_info(),
                authority: a.recipient.to_account_info(),
                mint: a.mint.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
            },
        ))?;
        pda_transfer(
            a.token_program.as_ref(),
            a.vault_ata.as_ref().as_ref(),
            a.recipient_ata.as_ref(),
            a.vault.as_ref(),
            &[VAULT_SEED, table.as_ref(), &[p.vault_bump]],
            amount,
        )?;
    }
    ctx.accounts.payout.claimed |= bit;
    emit!(UsdcClaimed { table, seat, to, amount });
    Ok(())
}
