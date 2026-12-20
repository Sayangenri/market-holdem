// Bot strategy. A bot knows its own 3 tokens, every dealt token's start price, and live prices.
// The other dealt tokens are the opponents' cards, so it estimates its chance of winning by
// dealing them out to the live opponents at random (Monte Carlo) and scoring them at current
// prices. Then simple thresholds plus a bluff rate. Three named styles (`STYLES`) tune them:
// aggressive (bets more hands, calls everything), conservative (only strong hands, folds to
// pressure) and bluffing (puts money in with weak hands often).
import { ActionName, handScore, legalActions, TableState, TOKENS } from "@market-holdem/sdk";

export interface Decision {
  action: ActionName;
  winProb: number;
  bluff: boolean;
  reason: string;
}

export interface StrategyOpts {
  bluffRate: number;
  /** Loose player: never folds when facing a bet (calls instead). */
  neverFold?: boolean;
  /** How far above a fair share a hand must be to count as strong (default 1.6). */
  strongFactor?: number;
  /** Extra margin over pot odds needed to call, per raise already made (default 0.25). */
  callMargin?: number;
  rng: () => number;
  samples: number;
}

export const defaultOpts = (): StrategyOpts => ({ bluffRate: 0.15, rng: Math.random, samples: 400 });

export type Style = "aggressive" | "conservative" | "bluffing";
export const STYLES: Record<Style, Partial<StrategyOpts>> = {
  aggressive: { bluffRate: 0.2, strongFactor: 1.25, neverFold: true },
  conservative: { bluffRate: 0.02, strongFactor: 1.9, callMargin: 0.6 },
  bluffing: { bluffRate: 0.45, strongFactor: 1.6 },
};

/** Probability that `myTokens` beats (or ties) every live opponent at the given prices. */
export function winProbability(t: TableState, mySeat: number, myTokens: number[], live: bigint[], opts: StrategyOpts): number {
  const dealt = TOKENS.map((k) => k.index).filter((i) => (t.dealtMask & (1 << i)) !== 0);
  const unseen = dealt.filter((i) => !myTokens.includes(i));
  const opponents = [0, 1, 2, 3].filter((s) => s !== mySeat && (t.folded & (1 << s)) === 0).length;
  if (opponents === 0) return 1;
  const mine = handScore(myTokens, t.startPrices, live);
  let wins = 0;
  const pool = [...unseen];
  for (let n = 0; n < opts.samples; n++) {
    // partial Fisher–Yates: draw 3 × opponents cards
    for (let i = 0; i < opponents * 3; i++) {
      const j = i + Math.floor(opts.rng() * (pool.length - i));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let beaten = false;
    for (let o = 0; o < opponents && !beaten; o++) {
      if (handScore(pool.slice(o * 3, o * 3 + 3), t.startPrices, live) > mine) beaten = true;
    }
    if (!beaten) wins++;
  }
  return wins / opts.samples;
}

export function decide(t: TableState, mySeat: number, myTokens: number[], live: bigint[], opts = defaultOpts()): Decision {
  const legal = legalActions(t);
  const can = (a: ActionName) => legal.includes(a);
  const raw = winProbability(t, mySeat, myTokens, live, opts);
  const opponents = [0, 1, 2, 3].filter((s) => s !== mySeat && (t.folded & (1 << s)) === 0).length;
  // Fair share of the pot: with k live opponents an average hand wins 1/(k+1) of the time.
  const fair = 1 / (opponents + 1);
  // Prices move little within a hand, so early estimates are mostly noise: trust them more each round.
  const trust = [0.4, 0.4, 0.65, 0.9][Math.min(t.bettingRound, 3)];
  const p = fair + (raw - fair) * trust;
  const toCall = t.currentBet > t.roundContrib[mySeat] ? Number(t.currentBet - t.roundContrib[mySeat]) : 0;
  const potOdds = toCall / (Number(t.pot) + toCall);
  const strong = p >= Math.min(0.85, fair * (opts.strongFactor ?? 1.6));
  const pct = `${(p * 100).toFixed(0)}%`;
  const pick = (action: ActionName, reason: string, bluff = false): Decision => ({ action, winProb: p, bluff, reason });

  if (strong) {
    if (can("raise")) return pick("raise", `strong (${pct})`);
    if (can("bet")) return pick("bet", `strong (${pct})`);
    if (can("call")) return pick("call", `strong (${pct}), raises capped`);
    return pick("check", "strong, nothing to do");
  }
  // Bluff: a hand that would otherwise check or fold puts money in.
  if (opts.rng() < opts.bluffRate) {
    if (can("bet")) return pick("bet", `bluff (${pct})`, true);
    if (can("raise")) return pick("raise", `bluff (${pct})`, true);
  }
  if (can("check")) return pick("check", `${p >= fair ? "decent" : "weak"} (${pct})`);
  // Facing a bet: call when the chance of winning beats the price (with a margin per raise).
  if (can("call") && (opts.neverFold || p >= potOdds * (1 + (opts.callMargin ?? 0.25) * t.raises))) {
    return pick("call", `${pct} vs pot odds ${(potOdds * 100).toFixed(0)}%${opts.neverFold ? " (loose)" : ""}`);
  }
  return pick("fold", `${pct} < pot odds ${(potOdds * 100).toFixed(0)}%`);
}
