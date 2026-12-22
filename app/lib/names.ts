// Display names for the game's own player wallets, by network. Public addresses only.
import { AI_DEVNET } from "./ai";

/** Mainnet trial players (scripts/mainnet-wallets.json, AI 1–3), shown by name like devnet's. */
const MAINNET: Record<string, string> = {
  "2aMkRXn9zPtEcNkvUZDY6TS8AmX5oRtSoL18oJu9BjHC": "Marcus",
  EPEDEWJQcpMvMpPPdgP5ApxH2oS6ydqwDSh7pB2uye1f: "Priya",
  "3Dz3B3Vc6ySUY98bBPZW32JCYfwRKFddKB3RrZvxGQQi": "Leo",
};
const DEVNET: Record<string, string> = Object.fromEntries(AI_DEVNET.ais.map((a) => [a.pubkey.toBase58(), a.name]));

export const playerName = (wallet: string, network: "mainnet" | "devnet"): string | null =>
  (network === "mainnet" ? MAINNET : DEVNET)[wallet] ?? null;
