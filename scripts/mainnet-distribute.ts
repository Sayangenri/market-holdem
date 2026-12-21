// Mainnet: the deployment wallet sends each AI player its float, in one transaction.
//   npx tsx scripts/mainnet-distribute.ts
// Amounts agreed with the owner on 2026-12-21: 2 USDC + 0.025 SOL per AI. Creates each AI's USDC account
// if missing (rent paid by the deployment wallet). Refuses to run twice (an AI already holding USDC
// is skipped) and refuses anything but mainnet. Log: scripts/mainnet-funding.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeKeystore, open } from "../app/lib/server/keystore";

const RPC = process.env.MARKET_HOLDEM_BASE_RPC ?? "https://api.mainnet-beta.solana.com";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDC_PER_AI = 2_000_000n; // 2 USDC (6 decimals)
const LAMPORTS_PER_AI = 0.025 * LAMPORTS_PER_SOL;
const LOG = new URL("./mainnet-funding.json", import.meta.url);

const env = Object.fromEntries(
  readFileSync(new URL("../app/.env.mainnet.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const ks = (p: string) => open(decodeKeystore(env[`${p}_KEYSTORE`]), Buffer.from(env[`${p}_KEYSTORE_KEY`], "base64"));
const { deployer } = ks("MAINNET_DEPLOYER");
const ai = ks("MAINNET_AI");
const ais = [ai.ai1, ai.ai2, ai.ai3];

const conn = new Connection(RPC, "confirmed");
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) throw new Error("not mainnet");
const usdcOf = async (o: PublicKey) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, o)).catch(() => null))?.value.amount ?? "0");

const todo = [];
for (const k of ais) if ((await usdcOf(k.publicKey)) === 0n) todo.push(k);
if (!todo.length) {
  console.log("every AI already holds USDC; nothing sent");
  process.exit(0);
}
const fromAta = getAssociatedTokenAddressSync(USDC, deployer.publicKey);
const [solBefore, usdcBefore] = [await conn.getBalance(deployer.publicKey), await usdcOf(deployer.publicKey)];
if (usdcBefore < USDC_PER_AI * BigInt(todo.length)) throw new Error(`deployment wallet has ${usdcBefore} USDC base units, needs ${USDC_PER_AI * BigInt(todo.length)}`);
if (solBefore < LAMPORTS_PER_AI * todo.length + 0.01 * LAMPORTS_PER_SOL) throw new Error(`deployment wallet has ${solBefore / LAMPORTS_PER_SOL} SOL, not enough`);

const tx = new Transaction();
for (const k of todo) {
  const ata = getAssociatedTokenAddressSync(USDC, k.publicKey);
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, k.publicKey, USDC),
    createTransferCheckedInstruction(fromAta, USDC, ata, deployer.publicKey, USDC_PER_AI, 6),
    SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: k.publicKey, lamports: LAMPORTS_PER_AI }),
  );
}
const sig = await sendAndConfirmTransaction(conn, tx, [deployer], { commitment: "confirmed" });

const after = [];
for (const k of ais) after.push({ ai: k.publicKey.toBase58(), sol: (await conn.getBalance(k.publicKey)) / LAMPORTS_PER_SOL, usdc: Number(await usdcOf(k.publicKey)) / 1e6 });
const entry = {
  at: new Date().toISOString(),
  label: `deployment wallet → ${todo.length} AI players: 2 USDC + 0.025 SOL each`,
  sig,
  explorer: `https://explorer.solana.com/tx/${sig}`,
  deployer: { sol: (await conn.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL, usdc: Number(await usdcOf(deployer.publicKey)) / 1e6 },
  ais: after,
};
const log: any[] = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : [];
log.push(entry);
writeFileSync(LOG, JSON.stringify(log, null, 2));
console.log(JSON.stringify(entry, null, 2));
