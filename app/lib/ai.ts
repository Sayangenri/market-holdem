// The three AI opponents of USDC tables: public profile data only (no keys). Their wallets are
// server-managed (app/lib/server/ai.ts); the browser only ever sees their public addresses.
// `ai-roster.json` is written by `scripts/ai-setup.ts` when the devnet wallets are created.
import { PublicKey } from "@solana/web3.js";
import { CLUSTER } from "@market-holdem/sdk";
import roster from "./ai-roster.json";

/** Public profile only. Each AI's playing style is server-only (server/ai-strategy.ts). */
export interface AiProfile {
  id: string;
  name: string;
  username: string;
  pubkey: PublicKey;
}

export interface AiLimits {
  /** Exact USDC (base units) an AI puts into one table: the table's buy-in, never more. */
  stakePerTable: bigint;
  /** An AI never joins with less USDC than this in its wallet. */
  minUsdc: bigint;
  /** …or less SOL than this (fees and the stack account's rent). */
  minLamports: number;
  /** The treasury tops each AI up to at most this much USDC (its whole allocation at risk). */
  maxUsdcPerAi: bigint;
  /** Most USDC the treasury may send out in one top-up run (all AIs together). */
  maxTopUpPerRun: bigint;
  /** SOL the treasury tops each AI up to. */
  lamportsPerAi: number;
  /** Seconds to wait for other humans after the last join before AIs fill seats (5–10). */
  fillDelaySecs: [number, number];
}

export interface AiClusterConfig {
  cluster: "devnet" | "mainnet";
  /** Server refuses to sign anything unless this is true AND the RPC's genesis hash matches. */
  enabled: boolean;
  genesisHash: string;
  treasury: PublicKey | null;
  ais: AiProfile[];
  limits: AiLimits;
}

export const AI_DEVNET: AiClusterConfig = {
  cluster: "devnet",
  enabled: true,
  genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  treasury: roster.treasury ? new PublicKey(roster.treasury) : null,
  ais: roster.ais.map((a) => ({ ...a, pubkey: new PublicKey(a.pubkey) })),
  limits: {
    stakePerTable: 500_000n,
    minUsdc: 500_000n,
    minLamports: 20_000_000,
    maxUsdcPerAi: 2_000_000n,
    maxTopUpPerRun: 6_500_000n,
    lamportsPerAi: 120_000_000,
    fillDelaySecs: [5, 10],
  },
};

/**
 * Mainnet: prepared, NOT active. No wallets exist and nothing is funded. Turning it on needs
 * your approval, a funding budget, KMS-held keys and legal clearance (docs/AI_PLAYERS.md).
 */
export const AI_MAINNET: AiClusterConfig = {
  cluster: "mainnet",
  enabled: false,
  genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  treasury: null,
  ais: [],
  limits: {
    stakePerTable: 500_000n,
    minUsdc: 500_000n,
    minLamports: 20_000_000,
    maxUsdcPerAi: 0n, // set from the approved budget
    maxTopUpPerRun: 0n,
    lamportsPerAi: 0,
    fillDelaySecs: [5, 10],
  },
};

/** Mainnet stays disabled (`AI_MAINNET.enabled = false`) until the owner switches it on. */
export const AI = CLUSTER === "mainnet" ? AI_MAINNET : AI_DEVNET;

const byKey = new Map(AI.ais.map((a) => [a.pubkey.toBase58(), a]));
export const aiOf = (pk: PublicKey | string) => byKey.get(typeof pk === "string" ? pk : pk.toBase58()) ?? null;
export const isAi = (pk: PublicKey | string) => !!aiOf(pk);

/** Deterministic 5–10 s wait per table, so every server instance agrees. */
export const fillDelayFor = (tableId: bigint) => {
  const [lo, hi] = AI.limits.fillDelaySecs;
  return lo + Number(tableId % BigInt(hi - lo + 1));
};
