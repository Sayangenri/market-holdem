//! Showdown scoring and pot split. Pure functions, unit-tested.
use crate::state::{HAND_SIZE, MAX_SEATS};

/// Score = mean relative price change of the hand's tokens, in units of 1e-6 (0.01 bps).
/// Start and end prices of one token share the same exponent (checked by the caller), so the ratio
/// is exponent-free: tokens with 8 and 10 decimals are compared fairly.
pub fn hand_score(tokens: &[u8; HAND_SIZE], start: &[i64], end: &[i64]) -> i64 {
    let mut sum: i128 = 0;
    for &t in tokens {
        let s = start[t as usize] as i128;
        let e = end[t as usize] as i128;
        sum += (e - s) * 1_000_000 / s;
    }
    (sum / HAND_SIZE as i128) as i64
}

/// Seats among `live` with the highest score.
pub fn winners(scores: &[i64; MAX_SEATS], live: u8) -> u8 {
    let best = (0..MAX_SEATS).filter(|s| live & (1 << s) != 0).map(|s| scores[s]).max();
    let Some(best) = best else { return 0 };
    (0..MAX_SEATS)
        .filter(|s| live & (1 << s) != 0 && scores[*s] == best)
        .fold(0u8, |m, s| m | (1 << s))
}

/// Lamports owed to each seat out of a vault holding `vault_balance`: everyone gets back what they
/// did not put in the pot, winners split the pot, and the remainder (odd lamports, plus anything
/// sent to the vault by mistake) goes to the lowest-numbered winner. Sums to `vault_balance`.
pub fn payouts(
    buy_in: u64,
    total_contrib: &[u64; MAX_SEATS],
    pot: u64,
    winners: u8,
    vault_balance: u64,
) -> Option<[u64; MAX_SEATS]> {
    let n = winners.count_ones() as u64;
    if n == 0 {
        return None;
    }
    let mut out = [0u64; MAX_SEATS];
    let mut total = 0u64;
    for s in 0..MAX_SEATS {
        out[s] = buy_in.checked_sub(total_contrib[s])?;
        total = total.checked_add(out[s])?;
    }
    let share = pot / n;
    for s in 0..MAX_SEATS {
        if winners & (1 << s) != 0 {
            out[s] += share;
            total = total.checked_add(share)?;
        }
    }
    let first = winners.trailing_zeros() as usize;
    out[first] += vault_balance.checked_sub(total)?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_is_exponent_free_mean_change() {
        let mut start = [0i64; 16];
        let mut end = [0i64; 16];
        // token 0: +10% (8 decimals), token 3: -5% (10 decimals), token 5: unchanged
        start[0] = 100_00000000;
        end[0] = 110_00000000;
        start[3] = 2_0000000000;
        end[3] = 1_9000000000;
        start[5] = 777;
        end[5] = 777;
        assert_eq!(hand_score(&[0, 3, 5], &start, &end), (100_000 - 50_000) / 3);
    }

    #[test]
    fn winners_and_ties() {
        assert_eq!(winners(&[5, 9, 9, 1], 0b1111), 0b0110);
        assert_eq!(winners(&[5, 9, 9, 1], 0b1001), 0b0001);
        assert_eq!(winners(&[-3, -1, -2, -9], 0b1111), 0b0010);
        assert_eq!(winners(&[0; 4], 0), 0);
    }

    #[test]
    fn payouts_sum_to_vault() {
        let buy_in = 240;
        let contrib = [10, 50, 50, 30];
        let pot = 140;
        let p = payouts(buy_in, &contrib, pot, 0b0110, 4 * buy_in).unwrap();
        assert_eq!(p, [230, 190 + 70, 190 + 70, 210]);
        assert_eq!(p.iter().sum::<u64>(), 4 * buy_in);
        // odd pot: remainder to the first winner
        let p = payouts(buy_in, &[11, 50, 50, 30], 141, 0b0110, 4 * buy_in).unwrap();
        assert_eq!(p[1], 190 + 71);
        assert_eq!(p[2], 190 + 70);
        // extra lamports in the vault go to the first winner too
        let p = payouts(buy_in, &contrib, pot, 0b1000, 4 * buy_in + 5).unwrap();
        assert_eq!(p[3], 210 + 140 + 5);
        // an underfunded vault is an error, never a partial payout
        assert!(payouts(buy_in, &contrib, pot, 0b1000, 4 * buy_in - 1).is_none());
        assert!(payouts(buy_in, &contrib, pot, 0, 4 * buy_in).is_none());
    }
}
