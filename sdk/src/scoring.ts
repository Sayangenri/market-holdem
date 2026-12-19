// Mirrors programs/market_holdem/src/scoring.rs so the UI and bots can show live standings.

/** Mean relative change of the hand's tokens, in 1e-6 units (0.01 bps). Integer math like on-chain. */
export function handScore(tokens: number[], start: bigint[], end: bigint[]): bigint {
  let sum = 0n;
  for (const t of tokens) {
    const s = start[t];
    const e = end[t];
    if (s === 0n) return 0n;
    sum += ((e - s) * 1_000_000n) / s;
  }
  return sum / BigInt(tokens.length);
}

/** Score as percent (e.g. 1.234 = +1.234 %). */
export const scoreToPct = (score: bigint | number) => Number(score) / 10_000;

export function winnersMask(scores: bigint[], live: number): number {
  let best: bigint | null = null;
  scores.forEach((s, i) => {
    if (live & (1 << i) && (best === null || s > best)) best = s;
  });
  let mask = 0;
  scores.forEach((s, i) => {
    if (live & (1 << i) && s === best) mask |= 1 << i;
  });
  return mask;
}

/** Mirrors scoring.rs `payouts`: refunds of uncommitted buy-in + equal pot shares, remainder to the lowest winner. */
export function payouts(buyIn: bigint, totalContrib: bigint[], pot: bigint, winners: number, vaultBalance: bigint): bigint[] | null {
  const n = BigInt(winners.toString(2).split("1").length - 1);
  if (n === 0n) return null;
  const out = totalContrib.map((c) => buyIn - c);
  if (out.some((x) => x < 0n)) return null;
  const share = pot / n;
  out.forEach((_, s) => {
    if (winners & (1 << s)) out[s] += share;
  });
  const total = out.reduce((a, b) => a + b, 0n);
  if (vaultBalance < total) return null;
  const first = [0, 1, 2, 3].find((s) => winners & (1 << s))!;
  out[first] += vaultBalance - total;
  return out;
}
