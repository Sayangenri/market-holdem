// Mainnet preparation: create the deployment wallet, the fee sponsor and the 3 AI player wallets. Creates keys only and
// never sends a transaction.
//   npx tsx scripts/mainnet-wallets.ts      # create any missing key, print addresses + live balances
// Keys are AES-256-GCM keystores in app/.env.mainnet.local (mode 600, git-ignored by `.env*`), kept apart
// from the devnet keys in app/.env.local:
//   MAINNET_DEPLOYER_KEYSTORE / _KEY  { deployer }  pays the deploy and is the program's upgrade authority;
//                                     at deploy time it is written to a temporary mode-600 file and removed after
//   MAINNET_SPONSOR_KEYSTORE / _KEY   { sponsor }
//   MAINNET_AI_KEYSTORE / _KEY        { ai1, ai2, ai3 }
// Private keys are never printed. Balances are read (read-only) from the public mainnet RPC.
// Funding plan: scripts/mainnet-wallets.json (addresses + amounts to send). No mainnet deploy or
// spend happens without the owner's explicit go-ahead (NOTES.md, "Mainnet").
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeKeystore, encodeKeystore, open, seal } from "../app/lib/server/keystore";

const ENV = new URL("../app/.env.mainnet.local", import.meta.url);
const OUT = new URL("./mainnet-wallets.json", import.meta.url);
const MAINNET_RPC = "https://api.mainnet-beta.solana.com";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** Circle's mainnet USDC mint (also `USDC_MAINNET` in the SDK). */
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

function readEnv(): Record<string, string> {
  if (!existsSync(ENV)) return {};
  return Object.fromEntries(
    readFileSync(ENV, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}
function writeEnv(vars: Record<string, string>) {
  const merged = { ...readEnv(), ...vars };
  writeFileSync(ENV, Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
  chmodSync(ENV, 0o600);
}
function keystore(prefix: string, names: string[]): Record<string, Keypair> {
  const env = readEnv();
  const ks = env[`${prefix}_KEYSTORE`];
  const k = env[`${prefix}_KEYSTORE_KEY`];
  if (ks && k) return open(decodeKeystore(ks), Buffer.from(k, "base64"));
  const keys = Object.fromEntries(names.map((n) => [n, Keypair.generate()]));
  const key = randomBytes(32);
  writeEnv({ [`${prefix}_KEYSTORE`]: encodeKeystore(seal(keys, key)), [`${prefix}_KEYSTORE_KEY`]: key.toString("base64") });
  key.fill(0);
  console.log(`created ${names.join(", ")} in an encrypted keystore (app/.env.mainnet.local, mode 600)`);
  return keys;
}

const { deployer } = keystore("MAINNET_DEPLOYER", ["deployer"]);
const { sponsor } = keystore("MAINNET_SPONSOR", ["sponsor"]);
const ai = keystore("MAINNET_AI", ["ai1", "ai2", "ai3"]);

const conn = new Connection(MAINNET_RPC, "confirmed");
const genesis = await conn.getGenesisHash();
if (genesis !== MAINNET_GENESIS) throw new Error(`RPC genesis ${genesis} is not mainnet`);
const row = async (role: string, pk: PublicKey, sol: number, usdc: number) => {
  const lamports = await conn.getBalance(pk);
  const tok = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, pk)).catch(() => null);
  return { role, address: pk.toBase58(), send: { sol, usdc }, balance: { sol: lamports / LAMPORTS_PER_SOL, usdc: tok ? Number(tok.value.uiAmountString) : 0 } };
};
const wallets = [
  await row("deployment", deployer.publicKey, 3.7, 0),
  await row("fee sponsor", sponsor.publicKey, 0.25, 0),
  await row("AI player 1", ai.ai1.publicKey, 0.02, 1.5),
  await row("AI player 2", ai.ai2.publicKey, 0.02, 1.5),
  await row("AI player 3", ai.ai3.publicKey, 0.02, 1.5),
];
writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), cluster: "mainnet-beta", usdcMint: USDC.toBase58(), funded: false, wallets }, null, 2));
console.table(wallets.map((w) => ({ role: w.role, address: w.address, "send SOL": w.send.sol, "send USDC": w.send.usdc, "has SOL": w.balance.sol, "has USDC": w.balance.usdc })));
