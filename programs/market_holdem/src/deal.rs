//! Deterministic shuffle from a VRF output.
use crate::state::{HAND_SIZE, MAX_SEATS};
use crate::tokens::DECK_SIZE;

/// splitmix64 stream seeded from the 32-byte VRF output (all four words mixed in).
struct Rng {
    state: u64,
}

impl Rng {
    fn new(randomness: &[u8; 32]) -> Self {
        let mut state = 0x9E37_79B9_7F4A_7C15u64;
        for chunk in randomness.chunks_exact(8) {
            state ^= u64::from_le_bytes(chunk.try_into().unwrap());
            state = Self::mix(state);
        }
        Self { state }
    }

    fn mix(mut z: u64) -> u64 {
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        Self::mix(self.state)
    }

    /// Uniform in `0..n` via rejection sampling (no modulo bias).
    fn below(&mut self, n: u64) -> u64 {
        let zone = u64::MAX - (u64::MAX % n);
        loop {
            let v = self.next();
            if v < zone {
                return v % n;
            }
        }
    }
}

/// Fisher–Yates shuffle of the token indexes.
pub fn shuffle(randomness: &[u8; 32]) -> [u8; DECK_SIZE] {
    let mut deck = [0u8; DECK_SIZE];
    for (i, c) in deck.iter_mut().enumerate() {
        *c = i as u8;
    }
    let mut rng = Rng::new(randomness);
    for i in (1..DECK_SIZE).rev() {
        let j = rng.below(i as u64 + 1) as usize;
        deck.swap(i, j);
    }
    deck
}

/// Seat s gets deck[3s..3s+3]. Returns the hands and the mask of dealt tokens.
pub fn deal_hands(randomness: &[u8; 32]) -> ([[u8; HAND_SIZE]; MAX_SEATS], u32) {
    let deck = shuffle(randomness);
    let mut hands = [[0u8; HAND_SIZE]; MAX_SEATS];
    let mut mask = 0u32;
    for (s, hand) in hands.iter_mut().enumerate() {
        for (k, card) in hand.iter_mut().enumerate() {
            *card = deck[s * HAND_SIZE + k];
            mask |= 1 << *card;
        }
    }
    (hands, mask)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shuffle_is_a_permutation_and_hands_are_distinct() {
        for seed in 0..500u32 {
            let mut r = [0u8; 32];
            r[..4].copy_from_slice(&seed.to_le_bytes());
            r[31] = (seed % 251) as u8;
            let deck = shuffle(&r);
            let mut seen = [false; DECK_SIZE];
            for &c in &deck {
                assert!(!seen[c as usize]);
                seen[c as usize] = true;
            }
            let (hands, mask) = deal_hands(&r);
            assert_eq!(mask.count_ones() as usize, MAX_SEATS * HAND_SIZE);
            let mut all: Vec<u8> = hands.iter().flatten().copied().collect();
            all.sort();
            all.dedup();
            assert_eq!(all.len(), MAX_SEATS * HAND_SIZE);
        }
    }

    #[test]
    fn shuffle_depends_on_every_byte() {
        let base = [42u8; 32];
        let d0 = shuffle(&base);
        let mut changed = 0;
        for i in 0..32 {
            let mut r = base;
            r[i] ^= 0x80;
            if shuffle(&r) != d0 {
                changed += 1;
            }
        }
        assert_eq!(changed, 32);
    }

    #[test]
    fn every_token_gets_dealt_roughly_evenly() {
        let mut counts = [0u32; DECK_SIZE];
        let n = 4000u32;
        for seed in 0..n {
            let mut r = [0u8; 32];
            r[..4].copy_from_slice(&seed.to_le_bytes());
            let (_, mask) = deal_hands(&r);
            for (i, c) in counts.iter_mut().enumerate() {
                if mask & (1 << i) != 0 {
                    *c += 1;
                }
            }
        }
        // Expected 12/16 = 75% of deals; allow ±4 points.
        for c in counts {
            let pct = c as f64 / n as f64;
            assert!((0.71..0.79).contains(&pct), "{pct}");
        }
    }
}
