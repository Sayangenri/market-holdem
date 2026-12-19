import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKENS } from "@market-holdem/sdk";

export const short = (k: PublicKey | string, n = 4) => {
  const s = typeof k === "string" ? k : k.toBase58();
  return `${s.slice(0, n)}…${s.slice(-n)}`;
};

export const sol = (lamports: bigint | number, digits = 3) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(digits);

/** Raw oracle integer → human price for a token. */
export const human = (tokenIndex: number, raw: bigint | number) => Number(raw) * 10 ** TOKENS[tokenIndex].exponent;

export function fmtPrice(p: number): string {
  if (!Number.isFinite(p) || p === 0) return "—";
  if (p >= 1000) return p.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (p >= 1) return p.toFixed(3);
  if (p >= 0.01) return p.toFixed(4);
  return p.toPrecision(3);
}

/** Relative change in percent with sign and enough decimals for intra-minute moves. */
export function fmtPct(pct: number, digits = 3): string {
  if (!Number.isFinite(pct)) return "—";
  const s = pct.toFixed(digits);
  return `${pct > 0 ? "+" : ""}${s}%`;
}

/** Change in basis points. */
export const bps = (pct: number) => `${pct >= 0 ? "+" : ""}${(pct * 100).toFixed(1)} bps`;

export const pctChange = (start: bigint | number, now: bigint | number) =>
  Number(start) === 0 ? 0 : ((Number(now) - Number(start)) / Number(start)) * 100;

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: PublicKey | string) =>
  `https://explorer.solana.com/address/${typeof a === "string" ? a : a.toBase58()}?cluster=devnet`;

export const BOT_NAMES = ["Vega", "Orion", "Lyra", "Nova", "Atlas", "Juno"];
