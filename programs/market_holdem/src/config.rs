//! Program-wide settings, one `Config` PDA (`["config"]`):
//!
//! - `admin` may change the settings and pause new games. It is meant to be the Squads
//!   multisig vault that also holds the program's upgrade authority (see NOTES.md).
//! - `paused` stops new tables, joins, delegations and starts. It never blocks what returns
//!   money: cancel (immediately, by anyone, while paused), settle, void, payouts, withdrawals.
//! - `token_mint` is the only SPL mint token tables accept (devnet USDC on devnet, USDC on
//!   mainnet), with the buy-in range in that mint's base units.
//! - `chip_mint` is the CHIP game token (mint authority = this program's `chip-mint` PDA). Each
//!   buy-in mints the seat 24 CHIP, which is what the hand is played with on the ER.
//! - `rake_bps` / `rake_cap` / `treasury`: the house commission on token-table pots. Each table
//!   copies them when it is created, so a change never affects a game already in progress.
//! - `validator`: the only ER validator tables and their accounts may be delegated to.
//!
//! The first `init_config` must be signed by the program's upgrade authority (read from the
//! upgradeable loader's ProgramData account), so nobody can front-run it.
use anchor_lang::prelude::*;

use crate::errors::HoldemError;
use crate::events::ConfigUpdated;
use crate::state::BUY_IN_UNITS;

pub const CONFIG_SEED: &[u8] = b"config";
/// Hard ceiling on the commission: 10 % of a pot.
pub const MAX_RAKE_BPS: u16 = 1_000;
const BPF_LOADER_UPGRADEABLE: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub paused: bool,
    pub token_mint: Pubkey,
    pub min_token_buy_in: u64,
    pub max_token_buy_in: u64,
    pub rake_bps: u16,
    pub rake_cap: u64,
    pub treasury: Pubkey,
    pub validator: Pubkey,
    pub bump: u8,
    pub chip_mint: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ConfigArgs {
    pub admin: Pubkey,
    pub token_mint: Pubkey,
    pub min_token_buy_in: u64,
    pub max_token_buy_in: u64,
    pub rake_bps: u16,
    pub rake_cap: u64,
    pub treasury: Pubkey,
    pub validator: Pubkey,
    pub chip_mint: Pubkey,
}

impl Config {
    fn apply(&mut self, a: &ConfigArgs) -> Result<()> {
        require!(a.admin != Pubkey::default(), HoldemError::BadConfig);
        require!(a.validator != Pubkey::default(), HoldemError::BadConfig);
        require!(a.token_mint != Pubkey::default(), HoldemError::BadConfig);
        require!(a.chip_mint != Pubkey::default() && a.chip_mint != a.token_mint, HoldemError::BadConfig);
        // a buy-in must split into whole betting units
        require!(a.min_token_buy_in >= BUY_IN_UNITS && a.min_token_buy_in <= a.max_token_buy_in, HoldemError::BadConfig);
        require!(a.rake_bps <= MAX_RAKE_BPS, HoldemError::BadConfig);
        require!(a.rake_bps == 0 || a.treasury != Pubkey::default(), HoldemError::BadConfig);
        self.admin = a.admin;
        self.token_mint = a.token_mint;
        self.min_token_buy_in = a.min_token_buy_in;
        self.max_token_buy_in = a.max_token_buy_in;
        self.rake_bps = a.rake_bps;
        self.rake_cap = a.rake_cap;
        self.treasury = a.treasury;
        self.validator = a.validator;
        self.chip_mint = a.chip_mint;
        Ok(())
    }

    fn emit(&self) {
        emit!(ConfigUpdated {
            admin: self.admin,
            paused: self.paused,
            token_mint: self.token_mint,
            rake_bps: self.rake_bps,
            rake_cap: self.rake_cap,
            treasury: self.treasury,
            validator: self.validator,
            chip_mint: self.chip_mint,
        });
    }

    pub fn check_validator(&self, validator: &Pubkey) -> Result<()> {
        require_keys_eq!(*validator, self.validator, HoldemError::WrongValidator);
        Ok(())
    }
}

/// The upgrade authority recorded in this program's ProgramData account
/// (`UpgradeableLoaderState::ProgramData { slot: u64, upgrade_authority_address: Option<Pubkey> }`,
/// bincode: u32 tag 3, u64 slot, u8 option tag, 32-byte key).
fn upgrade_authority(program_data: &AccountInfo) -> Result<Option<Pubkey>> {
    let expected = Pubkey::find_program_address(&[crate::ID.as_ref()], &BPF_LOADER_UPGRADEABLE).0;
    require_keys_eq!(program_data.key(), expected, HoldemError::NotUpgradeAuthority);
    require_keys_eq!(*program_data.owner, BPF_LOADER_UPGRADEABLE, HoldemError::NotUpgradeAuthority);
    let d = program_data.try_borrow_data()?;
    require!(d.len() >= 45 && d[0..4] == 3u32.to_le_bytes(), HoldemError::NotUpgradeAuthority);
    Ok((d[12] == 1).then(|| Pubkey::try_from(&d[13..45]).unwrap()))
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: this program's ProgramData account; address, owner and layout checked in the handler
    pub program_data: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn init(ctx: Context<InitConfig>, args: ConfigArgs) -> Result<()> {
    let authority = upgrade_authority(&ctx.accounts.program_data)?;
    require!(authority == Some(ctx.accounts.authority.key()), HoldemError::NotUpgradeAuthority);
    let c = &mut ctx.accounts.config;
    c.apply(&args)?;
    c.paused = false;
    c.bump = ctx.bumps.config;
    c.emit();
    Ok(())
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ HoldemError::NotAdmin)]
    pub config: Account<'info, Config>,
}

pub fn set(ctx: Context<AdminConfig>, args: ConfigArgs) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.apply(&args)?;
    c.emit();
    Ok(())
}

pub fn set_paused(ctx: Context<AdminConfig>, paused: bool) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.paused = paused;
    c.emit();
    Ok(())
}
