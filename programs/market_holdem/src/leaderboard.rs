//! SOAR leaderboard: a settled winner's net profit goes to MagicBlock's SOAR program
//! (`SoarNNzw…`, Anchor 0.29, deployed on devnet). There is no Anchor-1.x CPI crate, so the CPI
//! is built by hand from the deployed program's interface (see NOTES.md, milestone 7):
//! `submit_score(score: u64)` with accounts
//! `[payer (w,s), authority (s), player_account, game, leaderboard, player_scores (w), top_entries (w), system_program]`.
//! `authority` must be in the game's `auth` list; ours is the `soar-auth` PDA of this program.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};

use crate::errors::HoldemError;
use crate::state::{Phase, Table, MAX_SEATS};

pub const SOAR_PROGRAM_ID: Pubkey = pubkey!("SoarNNzwQHMwcfdkdLc6kvbkoMSxcHy89gTHrjhJYkk");
/// SOAR `Game` account for Market Hold'em (created by `scripts/soar-setup.ts`, auth = [dev wallet, `soar-auth` PDA]).
pub const SOAR_GAME: Pubkey = pubkey!("FXA2JiRszNQL3QuS86LH5hmaCQAnnoCxhvQrjtBp4xao");
/// Leaderboard #1 of `SOAR_GAME`: PDA `["leaderboard", game, 1u64 LE]` under SOAR.
pub const SOAR_LEADERBOARD: Pubkey = pubkey!("DFwvCmjhWsD5LDGnsynnTpqYsp2TSrU6SQGUNtsn1d98");
/// Its top-entries list: PDA `["top-scores", leaderboard]` under SOAR.
pub const SOAR_TOP_ENTRIES: Pubkey = pubkey!("A9k4s21TAneZhmYjCmisaLwPyhNUWtEbFZopXAq8m1DB");

pub const SOAR_AUTH_SEED: &[u8] = b"soar-auth";
pub const SCORE_RECEIPT_SEED: &[u8] = b"score";
/// SOAR seeds (programs/soar/src/seeds.rs).
pub const SOAR_PLAYER_SEED: &[u8] = b"player";
pub const SOAR_PLAYER_SCORES_SEED: &[u8] = b"player-scores-list";
/// Anchor discriminator of SOAR `submit_score` = sha256("global:submit_score")[..8].
pub const SUBMIT_SCORE_DISCRIMINATOR: [u8; 8] = [0xd4, 0x80, 0x2d, 0x16, 0x70, 0x52, 0x55, 0xeb];

pub fn soar_player_pda(user: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[SOAR_PLAYER_SEED, user.as_ref()], &SOAR_PROGRAM_ID).0
}

pub fn soar_player_scores_pda(player: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[SOAR_PLAYER_SCORES_SEED, player.as_ref(), SOAR_LEADERBOARD.as_ref()], &SOAR_PROGRAM_ID).0
}

/// Net profit of `seat` in a settled table, in lamports: its share of the pot minus what it put
/// in. Mirrors `scoring::payouts` (the odd-lamport remainder is ignored). Zero for non-winners.
pub fn net_profit(t: &Table, seat: usize) -> u64 {
    let n = t.winners.count_ones() as u64;
    if seat >= MAX_SEATS || n == 0 || t.winners & (1 << seat) == 0 {
        return 0;
    }
    (t.pot / n).saturating_sub(t.total_contrib[seat])
}

/// Marks a (table, seat) result as submitted, so each win is recorded once.
#[account]
#[derive(InitSpace)]
pub struct ScoreReceipt {
    pub score: u64,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct SubmitLeaderboard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: committed table; owner, PDA and phase checked in `load_committed_table`
    pub table: UncheckedAccount<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + ScoreReceipt::INIT_SPACE,
        seeds = [SCORE_RECEIPT_SEED, table.key().as_ref(), &[seat]],
        bump,
    )]
    pub receipt: Account<'info, ScoreReceipt>,
    /// CHECK: PDA signer listed in the SOAR game's `auth`
    #[account(seeds = [SOAR_AUTH_SEED], bump)]
    pub soar_auth: UncheckedAccount<'info>,
    /// CHECK: SOAR player profile of the winner; address checked in the handler, data by SOAR
    pub soar_player: UncheckedAccount<'info>,
    /// CHECK: pinned address; SOAR checks the data
    #[account(address = SOAR_GAME)]
    pub soar_game: UncheckedAccount<'info>,
    /// CHECK: pinned address; SOAR checks the data
    #[account(address = SOAR_LEADERBOARD)]
    pub soar_leaderboard: UncheckedAccount<'info>,
    /// CHECK: the winner's scores list; address checked in the handler, data by SOAR
    #[account(mut)]
    pub soar_player_scores: UncheckedAccount<'info>,
    /// CHECK: pinned address; SOAR checks the data
    #[account(mut, address = SOAR_TOP_ENTRIES)]
    pub soar_top_entries: UncheckedAccount<'info>,
    /// CHECK: pinned program id
    #[account(address = SOAR_PROGRAM_ID)]
    pub soar_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn submit(ctx: Context<SubmitLeaderboard>, seat: u8, t: &Table) -> Result<u64> {
    let a = &ctx.accounts;
    require!(t.phase == Phase::Settled, HoldemError::NotSettled);
    // scores are lamports: token and demo tables are not on this board
    require!(crate::escrow::is_sol_table(t), HoldemError::WrongTableKind);
    let s = seat as usize;
    require!(s < t.seat_count as usize, HoldemError::BadAccount);
    let score = net_profit(t, s);
    require!(score > 0, HoldemError::NoWinToRecord);

    let user = t.seats[s];
    let player = soar_player_pda(&user);
    require_keys_eq!(a.soar_player.key(), player, HoldemError::BadAccount);
    require_keys_eq!(a.soar_player_scores.key(), soar_player_scores_pda(&player), HoldemError::BadAccount);

    let mut data = SUBMIT_SCORE_DISCRIMINATOR.to_vec();
    data.extend_from_slice(&score.to_le_bytes());
    let ix = Instruction {
        program_id: SOAR_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(a.payer.key(), true),
            AccountMeta::new_readonly(a.soar_auth.key(), true),
            AccountMeta::new_readonly(player, false),
            AccountMeta::new_readonly(SOAR_GAME, false),
            AccountMeta::new_readonly(SOAR_LEADERBOARD, false),
            AccountMeta::new(a.soar_player_scores.key(), false),
            AccountMeta::new(SOAR_TOP_ENTRIES, false),
            AccountMeta::new_readonly(a.system_program.key(), false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            a.payer.to_account_info(),
            a.soar_auth.to_account_info(),
            a.soar_player.to_account_info(),
            a.soar_game.to_account_info(),
            a.soar_leaderboard.to_account_info(),
            a.soar_player_scores.to_account_info(),
            a.soar_top_entries.to_account_info(),
            a.system_program.to_account_info(),
            a.soar_program.to_account_info(),
        ],
        &[&[SOAR_AUTH_SEED, &[ctx.bumps.soar_auth]]],
    )?;
    ctx.accounts.receipt.score = score;
    Ok(score)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_addresses_derive_from_the_game() {
        let lb = Pubkey::find_program_address(&[b"leaderboard", SOAR_GAME.as_ref(), &1u64.to_le_bytes()], &SOAR_PROGRAM_ID).0;
        assert_eq!(lb, SOAR_LEADERBOARD);
        let top = Pubkey::find_program_address(&[b"top-scores", SOAR_LEADERBOARD.as_ref()], &SOAR_PROGRAM_ID).0;
        assert_eq!(top, SOAR_TOP_ENTRIES);
    }
}
