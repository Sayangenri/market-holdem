// Mainnet keys, opened from the encrypted keystores in app/.env.mainnet.local (see mainnet-wallets.ts).
// Server/script use only; never import from browser code.
import { readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { decodeKeystore, open } from "../app/lib/server/keystore";

export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export function mainnetKeys(): { deployer: Keypair; sponsor: Keypair; ais: Keypair[] } {
  const env = Object.fromEntries(
    readFileSync(new URL("../app/.env.mainnet.local", import.meta.url), "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
  const ks = (p: string) => open(decodeKeystore(env[`${p}_KEYSTORE`]), Buffer.from(env[`${p}_KEYSTORE_KEY`], "base64"));
  const ai = ks("MAINNET_AI");
  return { deployer: ks("MAINNET_DEPLOYER").deployer, sponsor: ks("MAINNET_SPONSOR").sponsor, ais: [ai.ai1, ai.ai2, ai.ai3] };
}

/** Refuse to run unless the SDK is pointed at mainnet and the RPC really is mainnet. */
export async function assertMainnet(conn: { getGenesisHash(): Promise<string> }) {
  if (process.env.MARKET_HOLDEM_CLUSTER !== "mainnet") throw new Error("set MARKET_HOLDEM_CLUSTER=mainnet");
  const g = await conn.getGenesisHash();
  if (g !== MAINNET_GENESIS) throw new Error(`RPC genesis ${g} is not mainnet`);
}
