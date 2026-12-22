// Display names for the game's own player wallets, by network. Public addresses only.
import { AI_DEVNET, AI_MAINNET } from "./ai";

const byNet = (c: typeof AI_DEVNET): Record<string, string> => Object.fromEntries(c.ais.map((a) => [a.pubkey.toBase58(), a.name]));
const MAINNET = byNet(AI_MAINNET);
const DEVNET = byNet(AI_DEVNET);

export const playerName = (wallet: string, network: "mainnet" | "devnet"): string | null =>
  (network === "mainnet" ? MAINNET : DEVNET)[wallet] ?? null;
