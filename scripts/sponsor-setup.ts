// Devnet only: create the fee-sponsor wallet and fund it from the CLI wallet.
//   npx tsx scripts/sponsor-setup.ts          # create the key if missing, print address + balance
//   npx tsx scripts/sponsor-setup.ts --fund   # also top it up to 0.5 SOL from the CLI wallet
// The key is an AES-256-GCM keystore in app/.env.local (SPONSOR_DEVNET_KEYSTORE + SPONSOR_DEVNET_KEYSTORE_KEY,
// mode 600, git-ignored). It is only ever opened by server code (app/lib/server/sponsor.ts).
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { MarketHoldemClient } from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";
import { decodeKeystore, encodeKeystore, open, seal } from "../app/lib/server/keystore";

const ENV = new URL("../app/.env.local", import.meta.url);
const LOG = new URL("./sponsor-funding.json", import.meta.url);
const TARGET = 0.5 * LAMPORTS_PER_SOL;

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

function sponsorKeypair(): Keypair {
  const env = readEnv();
  if (env.SPONSOR_DEVNET_KEYSTORE && env.SPONSOR_DEVNET_KEYSTORE_KEY) return open(decodeKeystore(env.SPONSOR_DEVNET_KEYSTORE), Buffer.from(env.SPONSOR_DEVNET_KEYSTORE_KEY, "base64")).sponsor;
  const kp = Keypair.generate();
  const key = randomBytes(32);
  writeEnv({ SPONSOR_DEVNET_KEYSTORE: encodeKeystore(seal({ sponsor: kp }, key)), SPONSOR_DEVNET_KEYSTORE_KEY: key.toString("base64") });
  key.fill(0);
  console.log("created the sponsor wallet in an encrypted keystore (app/.env.local, mode 600)");
  return kp;
}

const sponsor = sponsorKeypair();
const dev = cliWallet();
const client = MarketHoldemClient.fromKeypair(dev);
const bal = await client.base.getBalance(sponsor.publicKey, "confirmed");
console.log(`sponsor ${sponsor.publicKey.toBase58()} · ${bal / LAMPORTS_PER_SOL} SOL`);

if (process.argv.includes("--fund") && bal < TARGET) {
  const lamports = TARGET - bal;
  const sig = await client.sendBaseAs([SystemProgram.transfer({ fromPubkey: dev.publicKey, toPubkey: sponsor.publicKey, lamports })], dev);
  const after = await client.base.getBalance(sponsor.publicKey, "confirmed");
  const log: any[] = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : [];
  log.push({ at: new Date().toISOString(), from: dev.publicKey.toBase58(), to: sponsor.publicKey.toBase58(), sol: lamports / LAMPORTS_PER_SOL, sig, balanceAfter: after / LAMPORTS_PER_SOL });
  writeFileSync(LOG, JSON.stringify(log, null, 2));
  console.log(`funded ${lamports / LAMPORTS_PER_SOL} SOL · ${sig} · now ${after / LAMPORTS_PER_SOL} SOL`);
}
