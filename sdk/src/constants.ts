// Every id/endpoint here was confirmed live on devnet (see NOTES.md "IDs and endpoints").
import { PublicKey } from "@solana/web3.js";
import { IDL } from "./idl/idl";

export const PROGRAM_ID = new PublicKey(IDL.address);

export const DEVNET = {
  /** Base-layer RPC (MagicBlock's devnet proxy: no airdrop/429 issues seen in the spike). */
  baseRpc: "https://rpc.magicblock.app/devnet",
  /** Magic Router: routes base-layer transactions; the TEE is not in its routes. */
  routerRpc: "https://devnet-router.magicblock.app",
  /** Private Ephemeral Rollup (TEE). Needs `?token=` from `getAuthToken`. */
  teeRpc: "https://devnet-tee.magicblock.app",
  /** TEE validator identity (`getIdentity` on devnet-tee) — the delegation target. */
  teeValidator: new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo"),
} as const;

/**
 * Mainnet, checked live 2026-12-21 by scripts/mainnet-check.ts (mainnet-check-results.json):
 * mainnet-tee (and mainnet-tee-as) report identity MTEWG…xzo, the same TEE validator as devnet, and
 * serve the same 16 oracle feed accounts, fresh; the router answers getRoutes. MagicBlock's mainnet
 * base RPC returned 403 (regional block) from the dev machine, so `NEXT_PUBLIC_MAINNET_RPC` (and
 * `NEXT_PUBLIC_MAINNET_BROWSER_RPC`) can point the base layer at another mainnet RPC.
 */
export const MAINNET = {
  baseRpc: "https://rpc.magicblock.app/mainnet",
  routerRpc: "https://router.magicblock.app",
  teeRpc: "https://mainnet-tee.magicblock.app",
  teeValidator: new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo"),
} as const;

export type Cluster = "devnet" | "mainnet";
export const GENESIS: Record<Cluster, string> = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};

// Read as literal `process.env.NEXT_PUBLIC_*` so Next.js inlines them into the browser bundle
// (an indirect `env.X` read is left as-is and is undefined in the browser).
const read = (f: () => string | undefined) => {
  try {
    return f();
  } catch {
    return undefined; // no `process` at all
  }
};
// Per-network base RPCs, each set on its own; a site serving both networks configures each one.
// In the browser the *_BROWSER_RPC value wins: some RPCs serve servers but refuse browser origins.
const browser = typeof window !== "undefined";
const RPC_OVERRIDE: Record<Cluster, string | undefined> = {
  mainnet: (browser ? read(() => process.env.NEXT_PUBLIC_MAINNET_BROWSER_RPC) : undefined) || read(() => process.env.NEXT_PUBLIC_MAINNET_RPC),
  devnet: (browser ? read(() => process.env.NEXT_PUBLIC_DEVNET_BROWSER_RPC) : undefined) || read(() => process.env.NEXT_PUBLIC_DEVNET_RPC),
};
/**
 * The cluster a script talks to by default (`MARKET_HOLDEM_CLUSTER`). The web app never uses it:
 * it names the network of every client it makes (app/lib/net.ts).
 */
export const CLUSTER: Cluster = read(() => process.env.MARKET_HOLDEM_CLUSTER) === "mainnet" ? "mainnet" : "devnet";

/** Endpoints for `cluster`, with that cluster's own base-RPC override from the environment. */
export function endpointsFor(cluster: Cluster = CLUSTER) {
  // scripts: MARKET_HOLDEM_BASE_RPC belongs to their MARKET_HOLDEM_CLUSTER only
  const base = RPC_OVERRIDE[cluster] ?? (cluster === CLUSTER ? read(() => process.env.MARKET_HOLDEM_BASE_RPC) : undefined);
  const ep = cluster === "mainnet" ? MAINNET : DEVNET;
  return { ...ep, baseRpc: base || ep.baseRpc };
}

/** `ephemeral_rollups_sdk::vrf::consts::DEFAULT_EPHEMERAL_QUEUE`. */
export const EPHEMERAL_VRF_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
/** `hydra_api::ephemeral::ID`. */
export const HYDRA_EPHEMERAL_ID = new PublicKey("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
export const ORACLE_PROGRAM_ID = new PublicKey("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/** gum session-keys program (`session_keys::ID`). */
export const SESSION_PROGRAM_ID = new PublicKey("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
export const SLOT_HASHES_SYSVAR = new PublicKey("SysvarS1otHashes111111111111111111111111111");
export const INSTRUCTIONS_SYSVAR = new PublicKey("Sysvar1nstructions1111111111111111111111111");

// Mirrors programs/market_holdem/src/state.rs.
export const MAX_SEATS = 4;
export const HAND_SIZE = 3;
export const BUY_IN_UNITS = 24n;
export const MIN_BUY_IN = 10_000_000n;
export const MAX_BUY_IN = 10_000_000_000n;
export const TURN_SLOTS = 3_000;
export const ACTION_ESCROW_INDEX = 255;
/** Default minimum hand length (seconds from open_betting) — 3 minutes of market movement. */
export const DEFAULT_MARKET_SECS = 180;
export const MAX_MARKET_SECS = 30 * 60;
/** Lamports put in the vault's Magic Action escrow at start (pays the payout action's base fee). */
export const DEFAULT_ESCROW_TOP_UP = 2_000_000;
