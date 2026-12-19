// Devnet bot wallets: persisted in keys/bots/ (git-ignored) so leftover devnet SOL is reused,
// funded from the local Solana CLI wallet. Devnet only — never point this at mainnet.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction } from "@solana/web3.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const KEYS_DIR = new URL("../../keys/bots/", import.meta.url);

export function loadKeypair(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

export const cliWallet = () => loadKeypair(process.env.WALLET ?? `${homedir()}/.config/solana/id.json`);

export function botKeypair(name: string): Keypair {
  mkdirSync(KEYS_DIR, { recursive: true });
  const file = new URL(`${name.toLowerCase()}.json`, KEYS_DIR);
  if (existsSync(file)) return loadKeypair(fileURLToPath(file));
  const kp = Keypair.generate();
  writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return kp;
}

/** Top each wallet up to `target` lamports from `funder` in one transaction. */
export async function fund(conn: Connection, funder: Keypair, wallets: PublicKey[], target: number) {
  if (!conn.rpcEndpoint.includes("devnet")) throw new Error(`refusing to fund on a non-devnet RPC: ${conn.rpcEndpoint}`);
  const balances = await Promise.all(wallets.map((w) => conn.getBalance(w, "confirmed")));
  const tx = new Transaction();
  wallets.forEach((w, i) => {
    if (balances[i] < target) tx.add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: w, lamports: target - balances[i] }));
  });
  if (!tx.instructions.length) return null;
  const need = balances.reduce((sum, b) => sum + Math.max(0, target - b), 0);
  const have = await conn.getBalance(funder.publicKey, "confirmed");
  if (have < need + 10_000) throw new Error(`funder has ${have / LAMPORTS_PER_SOL} SOL; airdrop devnet SOL first`);
  return sendAndConfirmTransaction(conn, tx, [funder], { commitment: "confirmed" });
}
