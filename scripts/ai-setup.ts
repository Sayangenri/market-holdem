// Create (once) and fund the AI players' devnet wallets. DEVNET ONLY: refuses any other cluster.
//
//   npm run ai:setup            create the treasury + 3 AI wallets if missing, write the roster
//   npm run ai:setup -- --fund  also: dev wallet → treasury, treasury → each AI (capped top-ups)
//
// Keys:
//   - AI wallets: AES-256-GCM keystore in app/.env.local (AI_DEVNET_KEYSTORE + AI_DEVNET_KEYSTORE_KEY, mode 600,
//     git-ignored). Only the Next.js server reads it.
//   - AI treasury: macOS Keychain item "market-holdem-ai-treasury" (never on the server; only this
//     admin script signs with it).
// Every funding transfer is checked on-chain (pre/post token balances) and logged to
// scripts/ai-funding.json. Human deposits never touch these wallets: the treasury is funded only
// by the dev (CLI) wallet, the AIs only by the treasury.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import bs58 from "bs58";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import { ata, formatUsdc, MarketHoldemClient, USDC_DEVNET } from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";
import { decodeKeystore, encodeKeystore, open, seal } from "../app/lib/server/keystore";
import { AI_DEVNET } from "../app/lib/ai";

const ENV = new URL("../app/.env.local", import.meta.url);
const ROSTER = new URL("../app/lib/ai-roster.json", import.meta.url);
const LOG = new URL("./ai-funding.json", import.meta.url);
const KEYCHAIN = { account: "market-holdem", service: "market-holdem-ai-treasury" };
const TREASURY_USDC = 6_500_000n; // covers 3 × 2 USDC allocations + 0.5 spare
const TREASURY_LAMPORTS = 0.5 * LAMPORTS_PER_SOL;

// Public profiles only; each AI's playing style lives in app/lib/server/ai-strategy.ts.
const PROFILES = [
  { id: "sentinel", name: "Marcus", username: "marcus_k" },
  { id: "blaze", name: "Priya", username: "priya.v" },
  { id: "mirage", name: "Leo", username: "leo_ash" },
] as const;

const dev = cliWallet();
const client = MarketHoldemClient.fromKeypair(dev);
const conn = client.base;
const TOPUP_ONLY = process.argv.includes("--topup-only"); // skip dev → treasury (tests a low treasury)
const FUND = process.argv.includes("--fund") || TOPUP_ONLY;

const log: any[] = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : [];
const saveLog = () => writeFileSync(LOG, JSON.stringify(log, null, 2));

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
  const cur = readEnv();
  const merged = { ...cur, ...vars };
  writeFileSync(ENV, Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
  chmodSync(ENV, 0o600);
}

function treasuryKeypair(): Keypair {
  try {
    const s = execFileSync("security", ["find-generic-password", "-a", KEYCHAIN.account, "-s", KEYCHAIN.service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return Keypair.fromSecretKey(bs58.decode(s));
  } catch {
    const kp = Keypair.generate();
    execFileSync("security", ["add-generic-password", "-a", KEYCHAIN.account, "-s", KEYCHAIN.service, "-w", bs58.encode(kp.secretKey)], { stdio: "ignore" });
    console.log("created the AI treasury key in the macOS Keychain");
    return kp;
  }
}

function aiKeypairs(): Record<string, Keypair> {
  const env = readEnv();
  if (env.AI_DEVNET_KEYSTORE && env.AI_DEVNET_KEYSTORE_KEY) return open(decodeKeystore(env.AI_DEVNET_KEYSTORE), Buffer.from(env.AI_DEVNET_KEYSTORE_KEY, "base64"));
  const keys = Object.fromEntries(PROFILES.map((p) => [p.id, Keypair.generate()]));
  const key = randomBytes(32);
  writeEnv({ AI_DEVNET_KEYSTORE: encodeKeystore(seal(keys, key)), AI_DEVNET_KEYSTORE_KEY: key.toString("base64") });
  key.fill(0);
  console.log("created 3 AI wallets in an encrypted keystore (app/.env.local, mode 600)");
  return keys;
}

/** Send, then prove the transfer on-chain from the transaction's own balance changes. */
async function sendVerified(label: string, tx: Transaction, signer: Keypair, expect: { owner: PublicKey; usdc?: bigint; lamports?: number }[]) {
  const sig = await client.sendBaseAs(tx.instructions, signer);
  let parsed = null;
  for (let i = 0; i < 20 && !parsed; i++) {
    parsed = await conn.getParsedTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!parsed) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!parsed || parsed.meta?.err) throw new Error(`${label}: ${sig} not confirmed or failed`);
  const keys = parsed.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const checks = expect.map((e) => {
    const out: any = { owner: e.owner.toBase58() };
    if (e.usdc !== undefined) {
      const tok = (arr: any[] | null | undefined) =>
        BigInt(arr?.find((b) => b.owner === e.owner.toBase58() && b.mint === USDC_DEVNET.toBase58())?.uiTokenAmount.amount ?? "0");
      const delta = tok(parsed!.meta!.postTokenBalances) - tok(parsed!.meta!.preTokenBalances);
      out.usdcDelta = delta.toString();
      out.ok = delta === e.usdc;
    }
    if (e.lamports !== undefined) {
      const i = keys.indexOf(e.owner.toBase58());
      const delta = parsed!.meta!.postBalances[i] - parsed!.meta!.preBalances[i];
      out.lamportsDelta = delta;
      out.ok = (out.ok ?? true) && delta === e.lamports;
    }
    return out;
  });
  const ok = checks.every((c) => c.ok);
  log.push({ at: new Date().toISOString(), label, from: signer.publicKey.toBase58(), sig, slot: parsed.slot, verified: ok, checks });
  saveLog();
  console.log(`${ok ? "✅" : "❌"} ${label} ${sig}`);
  if (!ok) throw new Error(`${label}: on-chain amounts don't match`);
  return sig;
}

async function usdc(owner: PublicKey) {
  return client.usdcBalance(owner);
}

async function main() {
  const genesis = await conn.getGenesisHash();
  if (genesis !== AI_DEVNET.genesisHash) throw new Error(`not devnet (genesis ${genesis}); refusing`);
  const treasury = treasuryKeypair();
  const ais = aiKeypairs();
  writeFileSync(
    ROSTER,
    JSON.stringify({ cluster: "devnet", treasury: treasury.publicKey.toBase58(), ais: PROFILES.map((p, i) => ({ id: `p${i + 1}`, name: p.name, username: p.username, pubkey: ais[p.id].publicKey.toBase58() })) }, null, 2) + "\n",
  );
  console.log("treasury", treasury.publicKey.toBase58());
  for (const p of PROFILES) console.log(p.name.padEnd(9), ais[p.id].publicKey.toBase58());
  if (!FUND) return;

  const L = AI_DEVNET.limits;
  // 1. dev wallet → treasury (top up to the treasury target)
  if (!TOPUP_ONLY) {
    const tBal = await usdc(treasury.publicKey);
    const tSol = await conn.getBalance(treasury.publicKey, "confirmed");
    const needUsdc = tBal < TREASURY_USDC ? TREASURY_USDC - tBal : 0n;
    const needSol = tSol < TREASURY_LAMPORTS ? TREASURY_LAMPORTS - tSol : 0;
    if (needUsdc > (await usdc(dev.publicKey))) throw new Error("dev wallet lacks devnet USDC for the treasury");
    const tx = new Transaction();
    if (needSol) tx.add(SystemProgram.transfer({ fromPubkey: dev.publicKey, toPubkey: treasury.publicKey, lamports: needSol }));
    if (needUsdc)
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(dev.publicKey, ata(USDC_DEVNET, treasury.publicKey), treasury.publicKey, USDC_DEVNET),
        createTransferInstruction(ata(USDC_DEVNET, dev.publicKey), ata(USDC_DEVNET, treasury.publicKey), dev.publicKey, needUsdc),
      );
    if (tx.instructions.length)
      await sendVerified(`dev wallet → AI treasury: ${formatUsdc(needUsdc)} USDC, ${needSol / LAMPORTS_PER_SOL} SOL`, tx, dev, [
        { owner: treasury.publicKey, usdc: needUsdc, lamports: needSol },
      ]);
  }
  // 2. treasury → each AI, capped per AI and per run
  let sent = 0n;
  for (const p of PROFILES) {
    const pk = ais[p.id].publicKey;
    const bal = await usdc(pk);
    const sol = await conn.getBalance(pk, "confirmed");
    let needUsdc = bal < L.maxUsdcPerAi ? L.maxUsdcPerAi - bal : 0n;
    if (sent + needUsdc > L.maxTopUpPerRun) needUsdc = L.maxTopUpPerRun - sent;
    const needSol = sol < L.lamportsPerAi ? L.lamportsPerAi - sol : 0;
    const tUsdc = await usdc(treasury.publicKey);
    if (needUsdc > tUsdc) {
      log.push({ at: new Date().toISOString(), label: `AI treasury → ${p.name}: REFUSED`, reason: `treasury has ${formatUsdc(tUsdc)} USDC, needs ${formatUsdc(needUsdc)}` });
      saveLog();
      throw new Error(`insufficient treasury balance: ${formatUsdc(tUsdc)} USDC, ${p.name} needs ${formatUsdc(needUsdc)}`);
    }
    if (!needUsdc && !needSol) {
      console.log(`${p.name}: already funded (${formatUsdc(bal)} USDC, ${sol / LAMPORTS_PER_SOL} SOL)`);
      continue;
    }
    const tx = new Transaction();
    if (needSol) tx.add(SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: pk, lamports: needSol }));
    if (needUsdc > 0n)
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(USDC_DEVNET, pk), pk, USDC_DEVNET),
        createTransferInstruction(ata(USDC_DEVNET, treasury.publicKey), ata(USDC_DEVNET, pk), treasury.publicKey, needUsdc),
      );
    await sendVerified(`AI treasury → ${p.name}: ${formatUsdc(needUsdc)} USDC, ${needSol / LAMPORTS_PER_SOL} SOL`, tx, treasury, [{ owner: pk, usdc: needUsdc, lamports: needSol }]);
    sent += needUsdc;
  }
  for (const [n, pk] of [["treasury", treasury.publicKey], ...PROFILES.map((p) => [p.name, ais[p.id].publicKey])] as [string, PublicKey][])
    console.log(n.padEnd(9), formatUsdc(await usdc(pk)), "USDC", (await conn.getBalance(pk, "confirmed")) / LAMPORTS_PER_SOL, "SOL");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
