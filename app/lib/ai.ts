// The three AI opponents of USDC tables: public profile data only (no keys). Their wallets are
// server-managed (app/lib/server/ai.ts); the browser only ever sees their public addresses.
// `ai-roster.json` is written by `scripts/ai-setup.ts` when the devnet wallets are created.
import { PublicKey } from "@solana/web3.js";
import type { Cluster } from "@market-holdem/sdk";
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
  /** USDC tables the AIs keep open in the lobby, each hosted by one AI (0 = none). */
  hostTables: number;
  /** An AI-hosted table no human has joined after this long is cancelled (full refund). */
  hostIdleSecs: number;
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

/** Devnet: three AI-hosted tables kept open so the lobby always has games to join. */
const HOST_TABLES = 3;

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
    hostTables: HOST_TABLES,
    hostIdleSecs: 20 * 60,
  },
};

/**
 * Mainnet: on, for the owner's real-money demo (approved 2026-12-22). The three trial wallets from
 * scripts/mainnet-wallets.json (AI 1–3), funded once with 2 USDC + 0.025 SOL each; no treasury, so
 * no automatic top-ups: an AI stops joining when its own wallet is below the limits. Seats are
 * labelled "AI player" at real-money tables (docs/AI_PLAYERS.md).
 */
export const AI_MAINNET: AiClusterConfig = {
  cluster: "mainnet",
  enabled: true,
  genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  treasury: null,
  ais: [
    { id: "p1", name: "Marcus", username: "marcus_k", pubkey: new PublicKey("2aMkRXn9zPtEcNkvUZDY6TS8AmX5oRtSoL18oJu9BjHC") },
    { id: "p2", name: "Priya", username: "priya.v", pubkey: new PublicKey("EPEDEWJQcpMvMpPPdgP5ApxH2oS6ydqwDSh7pB2uye1f") },
    { id: "p3", name: "Leo", username: "leo_ash", pubkey: new PublicKey("3Dz3B3Vc6ySUY98bBPZW32JCYfwRKFddKB3RrZvxGQQi") },
  ],
  limits: {
    stakePerTable: 500_000n,
    minUsdc: 500_000n,
    // a game costs an AI ~0.0013 SOL (join rent + claim fee); keep room for ~2 joins
    minLamports: 3_000_000,
    maxUsdcPerAi: 0n, // no treasury on mainnet: nothing is topped up automatically
    maxTopUpPerRun: 0n,
    lamportsPerAi: 0,
    fillDelaySecs: [5, 10],
    // Off until the owner approves: each open table locks an AI's 0.5 USDC and costs it rent and fees.
    hostTables: 0,
    hostIdleSecs: 20 * 60,
  },
};

/** The AI set for a network: each network has its own wallets, limits and switch. */
export const aiConfig = (net: Cluster): AiClusterConfig => (net === "mainnet" ? AI_MAINNET : AI_DEVNET);

// addresses are unique across both rosters, so one lookup serves either network
const byKey = new Map([...AI_DEVNET.ais, ...AI_MAINNET.ais].map((a) => [a.pubkey.toBase58(), a]));
export const aiOf = (pk: PublicKey | string) => byKey.get(typeof pk === "string" ? pk : pk.toBase58()) ?? null;
export const isAi = (pk: PublicKey | string) => !!aiOf(pk);

/** Deterministic 5–10 s wait per table, so every server instance agrees. */
export const fillDelayFor = (tableId: bigint) => {
  const [lo, hi] = AI_DEVNET.limits.fillDelaySecs; // the same 5–10 s on both networks
  return lo + Number(tableId % BigInt(hi - lo + 1));
};
