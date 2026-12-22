import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { type Cluster, formatUsdc, TableKind, TOKENS } from "@market-holdem/sdk";
import { USDC_NET } from "./net";

export const short = (k: PublicKey | string, n = 4) => {
  const s = typeof k === "string" ? k : k.toBase58();
  return `${s.slice(0, n)}…${s.slice(-n)}`;
};

export const sol = (lamports: bigint | number, digits = 3) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(digits);

type Priced = { kind: TableKind; unit: bigint };
const units = (t: Priced, v: bigint | number) => {
  const u = Number(t.unit) || 1;
  const n = Number(v) / u;
  return Number.isInteger(n) ? n.toString() : n.toFixed(2);
};

/**
 * An in-game amount (pot, bets, contributions): lamports on SOL tables; on USDC tables the CHIP
 * it is played with (1 unit = 1 CHIP); on demo tables virtual credits, never called USDC.
 */
export const money = (t: Priced, v: bigint | number, digits = 3) =>
  t.kind === "usdc" ? `${units(t, v)} CHIP` : t.kind === "demo" ? `${units(t, v)} credits` : `${sol(v, digits)} SOL`;

/** A real deposit or payout: SOL, USDC, or demo credits. */
export const stake = (t: Priced, v: bigint | number, digits = 3) =>
  t.kind === "usdc" ? `${formatUsdc(BigInt(v))} USDC` : t.kind === "demo" ? `${units(t, v)} demo credits` : `${sol(v, digits)} SOL`;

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

// Explorer links follow the network of the page in front (set by the player provider as it renders);
// pass `net` to pin one explicitly.
let pageNet: Cluster = USDC_NET;
export const setExplorerNet = (net: Cluster) => {
  pageNet = net;
};
const qs = (net: Cluster) => (net === "mainnet" ? "" : "?cluster=devnet");
export const explorerTx = (sig: string, net: Cluster = pageNet) => `https://explorer.solana.com/tx/${sig}${qs(net)}`;
export const explorerAddr = (a: PublicKey | string, net: Cluster = pageNet) =>
  `https://explorer.solana.com/address/${typeof a === "string" ? a : a.toBase58()}${qs(net)}`;

export const BOT_NAMES = ["Vega", "Orion", "Lyra", "Nova", "Atlas", "Juno"];
