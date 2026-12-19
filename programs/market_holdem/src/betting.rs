//! Fixed-limit betting engine. Pure state transitions on `Table`, so it is unit-testable.
//!
//! Round 1 bets/raises are 1 unit, rounds 2–3 are 2 units. A round allows one bet plus up to
//! `MAX_RAISES` raises. A round ends when every live seat has acted since the last aggression and
//! matched the current bet. If only one seat is live, the hand ends and that seat wins.
use anchor_lang::prelude::*;

use crate::errors::HoldemError;
use crate::state::{Phase, Table, MAX_SEATS, TURN_SLOTS};

pub const MAX_RAISES: u8 = 3;
pub const LAST_ROUND: u8 = 3;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action {
    Check,
    Bet,
    Call,
    Raise,
    Fold,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Outcome {
    /// Same round, next seat to act.
    NextTurn,
    /// The betting round closed and the next one opened.
    RoundAdvanced,
    /// Betting is over (all rounds played, or everyone but one folded): phase is now Showdown.
    HandOver,
}

pub fn bet_size(t: &Table) -> u64 {
    if t.betting_round <= 1 {
        t.unit
    } else {
        t.unit * 2
    }
}

pub fn live_mask(t: &Table) -> u8 {
    !t.folded & ((1u8 << MAX_SEATS) - 1)
}

pub fn live_count(t: &Table) -> u32 {
    live_mask(t).count_ones()
}

/// Next live seat strictly after `from`, clockwise.
pub fn next_live(t: &Table, from: u8) -> u8 {
    for k in 1..=MAX_SEATS as u8 {
        let s = (from + k) % MAX_SEATS as u8;
        if t.folded & (1 << s) == 0 {
            return s;
        }
    }
    from
}

/// The actions the seat to act may take now (for clients, bots and timeouts).
pub fn legal(t: &Table, action: Action) -> bool {
    let s = t.to_act as usize;
    let owed = t.current_bet.saturating_sub(t.round_contrib[s]);
    match action {
        Action::Check => owed == 0,
        Action::Bet => t.current_bet == 0,
        Action::Call => owed > 0,
        Action::Raise => t.current_bet > 0 && t.raises < MAX_RAISES,
        Action::Fold => true,
    }
}

fn put_in(t: &mut Table, s: usize, amount: u64) -> Result<()> {
    t.round_contrib[s] = t.round_contrib[s].checked_add(amount).ok_or(HoldemError::Overflow)?;
    t.total_contrib[s] = t.total_contrib[s].checked_add(amount).ok_or(HoldemError::Overflow)?;
    t.pot = t.pot.checked_add(amount).ok_or(HoldemError::Overflow)?;
    Ok(())
}

/// Apply `action` for the seat to act at `slot`. Assumes the caller checked the phase and who
/// signed.
pub fn apply(t: &mut Table, action: Action, slot: u64) -> Result<Outcome> {
    require!(t.phase == Phase::Betting, HoldemError::WrongPhase);
    require!(legal(t, action), HoldemError::IllegalAction);
    let s = t.to_act as usize;
    let bit = 1u8 << s;
    match action {
        Action::Check => t.acted |= bit,
        Action::Call => {
            let owed = t.current_bet - t.round_contrib[s];
            put_in(t, s, owed)?;
            t.acted |= bit;
        }
        Action::Bet | Action::Raise => {
            if action == Action::Raise {
                t.raises += 1;
            }
            t.current_bet = t.current_bet.checked_add(bet_size(t)).ok_or(HoldemError::Overflow)?;
            let owed = t.current_bet - t.round_contrib[s];
            put_in(t, s, owed)?;
            t.acted = bit; // everyone else must respond again
            t.last_aggressor = s as u8;
        }
        Action::Fold => {
            t.folded |= bit;
            t.acted |= bit;
        }
    }
    t.action_count += 1;

    if live_count(t) == 1 {
        t.phase = Phase::Showdown;
        t.to_act = u8::MAX;
        t.winners = live_mask(t);
        return Ok(Outcome::HandOver);
    }

    let live = live_mask(t);
    let round_done = t.acted & live == live
        && (0..MAX_SEATS).all(|i| live & (1 << i) == 0 || t.round_contrib[i] == t.current_bet);
    if !round_done {
        t.to_act = next_live(t, s as u8);
        t.turn_deadline_slot = slot + TURN_SLOTS;
        return Ok(Outcome::NextTurn);
    }
    if t.betting_round >= LAST_ROUND {
        t.phase = Phase::Showdown;
        t.to_act = u8::MAX;
        return Ok(Outcome::HandOver);
    }
    t.betting_round += 1;
    t.current_bet = 0;
    t.raises = 0;
    t.acted = 0;
    t.round_contrib = [0; MAX_SEATS];
    t.last_aggressor = u8::MAX;
    t.to_act = next_live(t, t.dealer);
    t.turn_deadline_slot = slot + TURN_SLOTS;
    Ok(Outcome::RoundAdvanced)
}

/// After betting ends: hold a hand with ≥2 live seats in `MarketRun` until `showdown_at`, so the
/// market has time to move. A fold-to-one hand has nothing to score and goes straight to
/// showdown. Returns true if the hand is now running.
pub fn hold_for_market(t: &mut Table, now: i64) -> bool {
    if t.phase == Phase::Showdown && live_count(t) >= 2 && now < t.showdown_at {
        t.phase = Phase::MarketRun;
        return true;
    }
    false
}

/// The market run is over once `showdown_at` has passed.
pub fn market_done(t: &Table, now: i64) -> bool {
    t.phase == Phase::MarketRun && now >= t.showdown_at
}

/// What the crank does when the seat to act times out: check if free, else fold.
pub fn timeout_action(t: &Table) -> Action {
    if legal(t, Action::Check) {
        Action::Check
    } else {
        Action::Fold
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table() -> Table {
        let mut t: Table = unsafe { std::mem::zeroed() };
        t.unit = 10;
        t.phase = Phase::Betting;
        t.betting_round = 1;
        t.pot = 40;
        t.total_contrib = [10; 4];
        t.to_act = 1;
        t.last_aggressor = u8::MAX;
        t
    }

    fn play(t: &mut Table, actions: &[Action]) -> Outcome {
        let mut out = Outcome::NextTurn;
        for a in actions {
            out = apply(t, *a, 100).unwrap();
        }
        out
    }

    use Action::*;

    #[test]
    fn checked_around_advances_rounds_then_showdown() {
        let mut t = table();
        assert_eq!(play(&mut t, &[Check, Check, Check]), Outcome::NextTurn);
        assert_eq!(play(&mut t, &[Check]), Outcome::RoundAdvanced);
        assert_eq!((t.betting_round, t.to_act), (2, 1));
        play(&mut t, &[Check, Check, Check, Check]);
        assert_eq!(t.betting_round, 3);
        assert_eq!(play(&mut t, &[Check, Check, Check, Check]), Outcome::HandOver);
        assert_eq!(t.phase, Phase::Showdown);
        assert_eq!(t.pot, 40);
    }

    #[test]
    fn bet_call_raise_accounting() {
        let mut t = table();
        // seat1 bets 10, seat2 raises to 20, seat3 calls 20, seat0 folds, seat1 calls 10 more
        play(&mut t, &[Bet, Raise, Call, Fold]);
        assert_eq!(t.to_act, 1);
        assert_eq!(play(&mut t, &[Call]), Outcome::RoundAdvanced);
        assert_eq!(t.total_contrib, [10, 30, 30, 30]);
        assert_eq!(t.pot, 100);
        assert_eq!(t.folded, 1);
        // round 2: bet size is 2 units; seat0 is skipped
        assert_eq!(t.to_act, 1);
        play(&mut t, &[Bet]);
        assert_eq!(t.current_bet, 20);
        assert_eq!(t.to_act, 2);
    }

    #[test]
    fn raise_cap_and_illegal_actions() {
        let mut t = table();
        assert!(apply(&mut t, Call, 0).is_err(), "nothing to call");
        assert!(apply(&mut t, Raise, 0).is_err(), "nothing to raise");
        play(&mut t, &[Bet, Raise, Raise, Raise]);
        assert_eq!(t.raises, MAX_RAISES);
        assert!(!legal(&t, Raise));
        assert!(apply(&mut t, Check, 0).is_err(), "must call or fold");
        assert!(apply(&mut t, Bet, 0).is_err());
        let out = play(&mut t, &[Call, Call, Call]);
        assert_eq!(out, Outcome::RoundAdvanced);
        // worst case for one round: 4 units
        assert_eq!(t.total_contrib, [50, 50, 50, 50]);
    }

    #[test]
    fn everyone_folds_to_one_winner() {
        let mut t = table();
        assert_eq!(play(&mut t, &[Bet, Fold, Fold, Fold]), Outcome::HandOver);
        assert_eq!(t.phase, Phase::Showdown);
        assert_eq!(t.winners, 1 << 1);
        assert!(apply(&mut t, Check, 0).is_err());
    }

    #[test]
    fn worst_case_fits_the_buy_in() {
        let mut t = table();
        for _ in 0..3 {
            play(&mut t, &[Bet, Raise, Raise, Raise, Call, Call, Call]);
        }
        assert_eq!(t.phase, Phase::Showdown);
        // 1 ante + 4 + 8 + 8 = 21 units
        assert_eq!(t.total_contrib[0], 21 * t.unit);
        assert!(t.total_contrib[0] <= crate::state::BUY_IN_UNITS * t.unit);
    }

    #[test]
    fn timeout_checks_or_folds() {
        let mut t = table();
        assert_eq!(timeout_action(&t), Check);
        play(&mut t, &[Bet]);
        assert_eq!(timeout_action(&t), Fold);
    }

    #[test]
    fn deadline_moves_with_the_turn() {
        let mut t = table();
        apply(&mut t, Check, 500).unwrap();
        assert_eq!(t.turn_deadline_slot, 500 + TURN_SLOTS);
    }

    #[test]
    fn market_run_holds_live_showdowns_only() {
        let mut t = table();
        t.showdown_at = 1_000;
        assert_eq!(play(&mut t, &[Check, Check, Check, Check]), Outcome::RoundAdvanced);
        play(&mut t, &[Check, Check, Check, Check]);
        assert_eq!(play(&mut t, &[Check, Check, Check, Check]), Outcome::HandOver);
        assert!(hold_for_market(&mut t, 999));
        assert_eq!(t.phase, Phase::MarketRun);
        assert!(!market_done(&t, 999));
        assert!(market_done(&t, 1_000));

        // past the minimum length already: straight to showdown
        let mut late = table();
        late.showdown_at = 10;
        for _ in 0..3 {
            play(&mut late, &[Check, Check, Check, Check]);
        }
        assert!(!hold_for_market(&mut late, 10));
        assert_eq!(late.phase, Phase::Showdown);

        // fold to one: nothing to score, never held
        let mut folded = table();
        folded.showdown_at = 1_000;
        play(&mut folded, &[Bet, Fold, Fold, Fold]);
        assert!(!hold_for_market(&mut folded, 0));
        assert_eq!(folded.phase, Phase::Showdown);
    }
}
