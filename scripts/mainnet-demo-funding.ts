// MAINNET, real funds. One transaction from the deployment wallet, approved by the owner on
// 2026-12-22: the owner's demo wallet gets 1 USDC + 0.03 SOL (and its USDC account is opened,
// rent read live), and the fee sponsor gets 0.10 SOL. Refuses if not mainnet, if the demo
// wallet already holds USDC (no double send), or if the deployment wallet is short. Every balance
// change is checked against the expected amounts and the result appended to mainnet-funding.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeKeystore, open } from "../app/lib/server/keystore";

const RPC = process.env.MARKET_HOLDEM_BASE_RPC ?? "https://api.mainnet-beta.solana.com";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const DEMO = new PublicKey("6qfzctfJCdgqGtBMKaSAE91tBmhA7bRPGRKpCDMjGFi9");
const DEMO_USDC = 1_000_000n;
const DEMO_LAMPORTS = 0.03 * LAMPORTS_PER_SOL;
const SPONSOR_LAMPORTS = 0.1 * LAMPORTS_PER_SOL;
const LOG = new URL("./mainnet-funding.json", import.meta.url);

const env = Object.fromEntries(
  readFileSync(new URL("../app/.env.mainnet.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const ks = (p: string) => open(decodeKeystore(env[`${p}_KEYSTORE`]), Buffer.from(env[`${p}_KEYSTORE_KEY`], "base64"));
const { deployer } = ks("MAINNET_DEPLOYER");
const { sponsor } = ks("MAINNET_SPONSOR");

const conn = new Connection(RPC, "confirmed");
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) throw new Error("not mainnet");
const usdcOf = async (o: PublicKey) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, o)).catch(() => null))?.value.amount ?? "0");
const snap = async () => ({
  deployer: { sol: await conn.getBalance(deployer.publicKey), usdc: await usdcOf(deployer.publicKey) },
  demo: { sol: await conn.getBalance(DEMO), usdc: await usdcOf(DEMO) },
  sponsor: { sol: await conn.getBalance(sponsor.publicKey) },
});
const show = (s: Awaited<ReturnType<typeof snap>>) =>
  `deployment ${s.deployer.sol / 1e9} SOL ${Number(s.deployer.usdc) / 1e6} USDC | demo ${s.demo.sol / 1e9} SOL ${Number(s.demo.usdc) / 1e6} USDC | sponsor ${s.sponsor.sol / 1e9} SOL`;

const before = await snap();
console.log("before:", show(before));
if (before.demo.usdc > 0n) {
  console.log("the demo wallet already holds USDC; nothing sent");
  process.exit(0);
}
if (before.deployer.usdc < DEMO_USDC) throw new Error("deployment wallet is short of USDC");
if (before.deployer.sol < DEMO_LAMPORTS + SPONSOR_LAMPORTS + 0.01 * LAMPORTS_PER_SOL) throw new Error("deployment wallet is short of SOL");
if (process.argv.includes("--dry-run")) process.exit(0);

const demoAta = getAssociatedTokenAddressSync(USDC, DEMO);
const tx = new Transaction().add(
  createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, demoAta, DEMO, USDC),
  createTransferCheckedInstruction(getAssociatedTokenAddressSync(USDC, deployer.publicKey), USDC, demoAta, deployer.publicKey, DEMO_USDC, 6),
  SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: DEMO, lamports: DEMO_LAMPORTS }),
  SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: sponsor.publicKey, lamports: SPONSOR_LAMPORTS }),
);
const sig = await sendAndConfirmTransaction(conn, tx, [deployer], { commitment: "confirmed" });
const after = await snap();
console.log("sig:", sig);
console.log("after: ", show(after));

const meta = (await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))!.meta!;
const checks = {
  demoUsdc: after.demo.usdc - before.demo.usdc === DEMO_USDC,
  demoSol: after.demo.sol - before.demo.sol === DEMO_LAMPORTS,
  sponsorSol: after.sponsor.sol - before.sponsor.sol === SPONSOR_LAMPORTS,
  deployerUsdc: before.deployer.usdc - after.deployer.usdc === DEMO_USDC,
  // SOL out = both transfers + the new USDC account's rent (read live: 0.000754475 SOL on 2026-12-22) + the fee
  deployerSol: before.deployer.sol - after.deployer.sol === DEMO_LAMPORTS + SPONSOR_LAMPORTS + (await conn.getMinimumBalanceForRentExemption(165)) + meta.fee,
};
console.log("fee:", meta.fee / 1e9, "SOL; checks:", checks);
const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : [];
log.push({
  at: new Date().toISOString(),
  label: "deployment wallet → demo wallet 1 USDC + 0.03 SOL (+ USDC account rent), → fee sponsor 0.10 SOL",
  sig,
  explorer: `https://explorer.solana.com/tx/${sig}`,
  feeSol: meta.fee / 1e9,
  before: JSON.parse(JSON.stringify(before, (_, v) => (typeof v === "bigint" ? v.toString() : v))),
  after: JSON.parse(JSON.stringify(after, (_, v) => (typeof v === "bigint" ? v.toString() : v))),
  checks,
});
writeFileSync(LOG, JSON.stringify(log, null, 2) + "\n");
if (!Object.values(checks).every(Boolean)) throw new Error("balance check failed; see the log");
