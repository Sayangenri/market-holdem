// Devnet E2E for the server-side AI players. Needs the app running (npm run app) with the AI
// keystore in app/.env.local, and the AI wallets funded (npm run ai:setup -- --fund).
//
//   npm run e2e:ai
//
// "Humans" are the scripted test wallets Alice, Bob, Carol, Dave (bots/keys); they play with the
// default strategy through their own keys. The AIs are driven ONLY through POST /api/ai/tick, as a
// browser would, so the server path is what's tested. The dev (CLI) wallet is the dealer.
// Every check reads balances and records from the chain. Results: scripts/e2e-ai-results.json.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import { advance, ata, formatUsdc, MarketHoldemClient, PROGRAM_ID, tablePda, TableState, TokenPayoutState, TxError, USDC_DEVNET, vaultPda } from "@market-holdem/sdk";
import { Bot, botKeypair, cliWallet, consoleLog } from "@market-holdem/bots";
import { AI_DEVNET, fillDelayFor } from "../app/lib/ai";
import { decodeKeystore, open } from "../app/lib/server/keystore";

const API = process.env.APP_URL ?? "http://localhost:3000";
const OUT = new URL("./e2e-ai-results.json", import.meta.url);
const results: any = { startedAt: new Date().toISOString(), cluster: "devnet", programId: PROGRAM_ID.toBase58(), api: API, scenarios: [], checks: [], txs: {} };
const plain = (v: any): any =>
  typeof v === "bigint" ? v.toString() : v instanceof PublicKey ? v.toBase58() : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;
const save = () => writeFileSync(OUT, JSON.stringify(plain(results), null, 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail?: any) => {
  if (!ok) failed++;
  results.checks.push({ name, ok, detail: plain(detail), at: new Date().toISOString() });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail !== undefined ? " — " + JSON.stringify(plain(detail)) : ""}`);
  save();
};
const tx = (label: string, sig: string | null | undefined) => {
  if (sig) results.txs[label] = sig;
  save();
  return sig;
};
const retry = async <T>(label: string, f: () => Promise<T>, tries = 8): Promise<T> => {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e: any) {
      if (i >= tries) throw e;
      consoleLog("e2e-ai", `${label} retry: ${String(e.message).slice(0, 140)}`);
      await sleep(2500);
    }
  }
};
const fails = async (f: () => Promise<unknown>): Promise<string | null> => {
  try {
    await f();
    return null;
  } catch (e: any) {
    return `${e.message} ${(e instanceof TxError ? e.logs : e.logs ?? []).join(" ")}`;
  }
};

const funder = cliWallet();
const dealer = MarketHoldemClient.fromKeypair(funder);
const names = ["Alice", "Bob", "Carol", "Dave"];
const humans = names.map((n) => MarketHoldemClient.fromKeypair(botKeypair(n)));
const ais = AI_DEVNET.ais;
const aiName = new Map(ais.map((a) => [a.pubkey.toBase58(), a.name]));
const who = (pk: PublicKey) => aiName.get(pk.toBase58()) ?? names[humans.findIndex((h) => h.me.equals(pk))] ?? pk.toBase58().slice(0, 4);
// The test harness may sign with AI keys only for the two negative tests (duplicate join, draining
// a wallet); games never do: the AIs play through the server.
function aiClient(id: string) {
  const env = Object.fromEntries(
    readFileSync(new URL("../app/.env.local", import.meta.url), "utf8")
      .split("\n")
      .filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
  const keys = open(decodeKeystore(env.AI_DEVNET_KEYSTORE), Buffer.from(env.AI_DEVNET_KEYSTORE_KEY, "base64"));
  return MarketHoldemClient.fromKeypair(keys[id]);
}

async function tickApi(tableId: bigint): Promise<any> {
  const r = await fetch(`${API}/api/ai/tick`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tableId: tableId.toString() }) });
  return r.json();
}
const usdc = (pk: PublicKey) => dealer.usdcBalance(pk);
const snapshot = async () => {
  const pks = [...humans.map((h) => h.me), ...ais.map((a) => a.pubkey)];
  return new Map(await Promise.all(pks.map(async (pk) => [pk.toBase58(), await usdc(pk)] as const)));
};

async function setup() {
  const g = await dealer.base.getGenesisHash();
  check("cluster is devnet (genesis hash)", g === AI_DEVNET.genesisHash, g);
  const cfg = await dealer.fetchConfig(true);
  check("config: 0.5 USDC entry, 0% commission", cfg.minTokenBuyIn === 500_000n && cfg.rakeBps === 0);
  // humans: 2.0 devnet USDC each from the dev wallet (separate from the AI treasury)
  const target = 2_000_000n;
  const need = await Promise.all(humans.map(async (h) => ((await usdc(h.me)) < target ? target - (await usdc(h.me)) : 0n)));
  const ixs = humans.flatMap((h, i) =>
    need[i] === 0n
      ? []
      : [
          createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata(USDC_DEVNET, h.me), h.me, USDC_DEVNET),
          createTransferInstruction(ata(USDC_DEVNET, funder.publicKey), ata(USDC_DEVNET, h.me), funder.publicKey, need[i]),
        ],
  );
  if (ixs.length) tx("dev wallet → human test wallets (USDC)", await dealer.sendBase(ixs));
  for (const h of humans) if ((await dealer.base.getBalance(h.me)) < 0.08 * LAMPORTS_PER_SOL) await dealer.sendBase([
    (await import("@solana/web3.js")).SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: h.me, lamports: 0.1 * LAMPORTS_PER_SOL }),
  ]);
  const p = await (await fetch(`${API}/api/ai/profiles`)).json();
  results.aiProfilesBefore = p;
  check("AI profiles served with live balances, no keys, no strategies", p.ais?.length === 3 && !JSON.stringify(p).match(/secret|AI_KEYSTORE|style|conservative|aggressive|bluff/i), p.ais?.map((a: any) => `${a.name} ${a.usdc} USDC`));
}

/** Seat `n` humans (Alice hosts), then tick the server until it fills (or reports full). */
async function seatAndFill(n: number, label: string, opts: { concurrentTicks?: boolean } = {}) {
  const host = humans[0];
  const { tableId, table, sig } = await retry("create", () => host.createTokenTable());
  tx(`${label}: create ${tableId}`, sig);
  for (const h of humans.slice(1, n)) tx(`${label}: join ${tableId} ${who(h.me)}`, await retry("join", async () => h.sendBase([await h.joinTableIx(table)])));
  const lastJoin = Date.now();
  const first = await tickApi(tableId);
  const delay = fillDelayFor(tableId);
  let filled: any = null;
  const responses: any[] = [first];
  for (let i = 0; i < 40 && !filled; i++) {
    await sleep(1000);
    const r = opts.concurrentTicks ? await Promise.all([tickApi(tableId), tickApi(tableId), tickApi(tableId)]) : [await tickApi(tableId)];
    responses.push(...r);
    filled = r.find((x) => x.status === "filled" || x.status === "full") ?? null;
  }
  const waited = (Date.now() - lastJoin) / 1000;
  return { tableId, table, first, filled, waited, delay, responses };
}

async function driveGame(tableId: bigint, humanSeats: MarketHoldemClient[], label: string) {
  const bots = humanSeats.map(
    (h) => new Bot(botKeypair(who(h.me)), { name: who(h.me), useSession: false, thinkMs: [300, 900], log: (b, m) => consoleLog(`human ${b}`, m) }),
  );
  const playing = bots.map((b) => b.play(tableId, { timeoutMs: 30 * 60_000 }).catch((e) => consoleLog("e2e-ai", `human ended: ${e.message}`)));
  const aiActions: any[] = [];
  const deadline = Date.now() + 30 * 60_000;
  let t: (TableState & { where: string }) | null = null;
  while (Date.now() < deadline) {
    t = await dealer.fetchTable(tablePda(tableId)).catch(() => null);
    if (t?.where === "base" && t.phaseName === "Settled") break;
    try {
      const r = await advance(dealer, tableId);
      if (r.sig) tx(`${label}: ${r.step} ${tableId}`, r.sig);
    } catch (e: any) {
      consoleLog("e2e-ai", `driver retry: ${String(e.message).slice(0, 120)}`);
    }
    const a = await tickApi(tableId).catch((e) => ({ error: String(e) }));
    if (a.status === "acted") {
      aiActions.push(a);
      tx(`${label}: ${a.ai} ${a.action} #${aiActions.length}`, a.sig);
      consoleLog(`AI ${a.ai}`, a.action);
    } else if (a.error) consoleLog("e2e-ai", `tick error: ${a.error}`);
    await sleep(1200);
  }
  await Promise.race([Promise.all(playing), sleep(10_000)]);
  return { table: t!, aiActions };
}

async function waitPaid(tableId: bigint): Promise<TokenPayoutState> {
  for (let i = 0; i < 200; i++) {
    const c = await dealer.fetchPayout(tablePda(tableId));
    if (c?.where === "base" && c.paid) return c;
    await advance(dealer, tableId).then((r) => r.sig && tx(`${r.step} ${tableId}`, r.sig)).catch(() => null);
    await sleep(3000);
  }
  throw new Error("payout never reached base");
}

/** Full game with `n` humans and 4 − n AIs; reconciles every wallet to the base unit. */
async function scenario(n: number, opts: { concurrentTicks?: boolean } = {}) {
  const label = `${n} human${n > 1 ? "s" : ""} + ${4 - n} AI`;
  console.log(`\n=== ${label} ===`);
  const before = await snapshot();
  const s = await seatAndFill(n, label, opts);
  check(`${label}: the server waits for more humans first`, s.first.status === "waiting" && typeof s.first.fillInSecs === "number", s.first);
  check(`${label}: AIs fill only after the 5–10 s wait`, s.filled?.status === "filled" && s.waited >= s.delay - 1, { waited: s.waited.toFixed(1), delay: s.delay });
  const t0 = (await dealer.fetchTable(s.table, "base").catch(() => null)) ?? (await dealer.fetchTable(s.table))!;
  const seatOwners = t0.seats.slice(0, t0.seatCount).map(who);
  const aiSeats = t0.seats.slice(0, t0.seatCount).filter((p) => aiName.has(p.toBase58()));
  check(`${label}: exactly ${4 - n} AI seat(s), table full`, t0.seatCount === 4 && aiSeats.length === 4 - n, seatOwners);
  check(`${label}: no AI seated twice`, new Set(aiSeats.map((p) => p.toBase58())).size === aiSeats.length);
  const joined = (s.filled.seats ?? []).filter((x: any) => x.joined);
  joined.forEach((j: any) => tx(`${label}: ${j.ai} deposit`, j.sig));
  check(`${label}: every AI deposit verified on-chain (0.5 USDC out, 24 CHIP in)`, joined.length === 4 - n && joined.every((j: any) => j.deposit?.ok), joined.map((j: any) => ({ ai: j.ai, ...j.deposit })));
  if (opts.concurrentTicks) {
    const busy = s.responses.filter((r) => r.status === "busy").length;
    check(`${label}: concurrent fill requests did not double-seat (busy replies: ${busy})`, new Set(aiSeats.map(String)).size === 4 - n);
  }
  const { table: tEnd, aiActions } = await driveGame(s.tableId, humans.slice(0, n), label);
  const rec = await waitPaid(s.tableId);
  // AIs claim through the server; humans claim themselves
  let aiClaims: any = null;
  for (let i = 0; i < 20; i++) {
    const r = await tickApi(s.tableId);
    if (r.status === "claimed") aiClaims = r;
    if (r.status === "done") break;
    await sleep(2000);
  }
  aiClaims?.seats?.forEach((c: any) => tx(`${label}: ${c.ai} claim`, c.sig));
  for (const h of humans.slice(0, n)) tx(`${label}: claim ${who(h.me)}`, await retry("claim", () => h.claimUsdc(s.tableId)));
  const again = await tickApi(s.tableId);
  check(`${label}: a second AI claim is a no-op`, again.status === "done", again);
  const after = await snapshot();
  const seats = rec.seats.map((p) => p.toBase58());
  const rows = seats.map((pk, i) => ({
    seat: i,
    player: who(new PublicKey(pk)),
    kind: aiName.has(pk) ? "AI" : "human",
    deposit: formatUsdc(rec.buyIn),
    contributed: String(rec.totalContrib[i] / rec.unit) + "u",
    chipsEnd: String(rec.chips[i] / rec.chipUnit),
    claimed: formatUsdc(rec.amounts[i]),
    net: formatUsdc(rec.amounts[i] - rec.buyIn < 0n ? rec.buyIn - rec.amounts[i] : rec.amounts[i] - rec.buyIn),
    netSign: rec.amounts[i] >= rec.buyIn ? "+" : "−",
    walletDelta: (after.get(pk)! - before.get(pk)!).toString(),
  }));
  const ok = seats.every((pk, i) => after.get(pk)! - before.get(pk)! === rec.amounts[i] - rec.buyIn);
  check(`${label}: every wallet (human and AI) changed by exactly claimed − 0.5 USDC`, ok, rows.map((r) => `${r.player}: ${r.walletDelta}`));
  const escrow = await usdc(vaultPda(s.table));
  const sum = rec.amounts.reduce((a, b) => a + b, 0n) + rec.rake;
  check(`${label}: escrow empty, claims sum to 2 USDC`, escrow === 0n && sum === 2_000_000n, { escrow: escrow.toString(), sum: sum.toString() });
  check(`${label}: nobody contributed more than 21 units`, rec.totalContrib.every((c) => c <= 21n * rec.unit));
  const aiStyles = [...new Set(aiActions.map((a) => a.ai))];
  check(`${label}: the AIs played their own turns via the server`, aiActions.length > 0 || [0, 1, 2, 3].every((x) => !aiSeats.some((p) => p.equals(rec.seats[x])) || (tEnd.folded & (1 << x)) !== 0), {
    actions: aiActions.map((a) => `${a.ai}:${a.action}`),
  });
  results.scenarios.push({
    label,
    tableId: s.tableId.toString(),
    table: s.table.toBase58(),
    waitedSecs: Number(s.waited.toFixed(1)),
    fillDelaySecs: s.delay,
    voided: rec.voided,
    winners: [0, 1, 2, 3].filter((x) => rec.winners & (1 << x)).map((x) => rows[x].player),
    pot: String(rec.pot / rec.unit) + "u",
    seats: rows,
    aiActions: aiActions.map((a) => ({ ai: a.ai, action: a.action, sig: a.sig })),
    aiStyles,
  });
  save();
  return s.tableId;
}

async function fourHumans() {
  const label = "4 humans + 0 AI";
  console.log(`\n=== ${label} ===`);
  const before = await snapshot();
  const { tableId, table, sig } = await retry("create", () => humans[0].createTokenTable());
  tx(`${label}: create ${tableId}`, sig);
  for (const h of humans.slice(1)) tx(`${label}: join ${tableId} ${who(h.me)}`, await retry("join", async () => h.sendBase([await h.joinTableIx(table)])));
  await sleep((fillDelayFor(tableId) + 2) * 1000);
  const r = await tickApi(tableId);
  const t = await dealer.fetchTable(table, "base");
  check(`${label}: no AI added to a table humans filled`, r.status === "full" && t!.seats.every((p) => !aiName.has(p.toBase58())), r);
  const mid = await snapshot();
  check(`${label}: AI balances untouched`, ais.every((a) => mid.get(a.pubkey.toBase58()) === before.get(a.pubkey.toBase58())));
  // full tables are started by the dealer; this one is cancelled before start to save devnet SOL
  tx(`${label}: cancel ${tableId}`, await retry("cancel", () => humans[0].cancelTable(tableId)));
  const after = await snapshot();
  check(`${label}: cancel refunded every human in full`, humans.every((h) => after.get(h.me.toBase58()) === before.get(h.me.toBase58())));
  results.scenarios.push({ label, tableId: tableId.toString(), result: "no AI joined; cancelled and refunded" });
}

async function negativeTests() {
  console.log("\n=== negative tests ===");
  // 1. insufficient AI wallet balance: Mirage sends 1.8 USDC back to the dev wallet, keeping 0.2
  const mirage = aiClient("mirage");
  const mBal = await usdc(mirage.me);
  const drain = mBal - 200_000n;
  if (drain > 0n)
    tx(
      "negative: Mirage returns USDC (leaves 0.2) to test an underfunded AI",
      await mirage.sendBase([createTransferInstruction(ata(USDC_DEVNET, mirage.me), ata(USDC_DEVNET, funder.publicKey), mirage.me, drain)]),
    );
  const before = await snapshot();
  const s = await seatAndFill(1, "underfunded AI");
  const mRes = s.filled?.seats?.find((x: any) => x.ai === ais.find((a) => a.pubkey.equals(mirage.me))!.name);
  const t = await dealer.fetchTable(s.table, "base");
  check("an AI with < 0.5 USDC is skipped, the others still join", !!mRes && !mRes.joined && /insufficient USDC/.test(mRes.reason) && t!.seatCount === 3, s.filled?.seats);
  check("the underfunded AI's balance is untouched", (await usdc(mirage.me)) === before.get(mirage.me.toBase58()));
  // 2. duplicate seat: an AI already at the table tries to join again directly → refused on chain
  const sentinel = aiClient("sentinel");
  const dup = await fails(async () => sentinel.sendBase([await sentinel.joinTableIx(s.table)]));
  check("an AI can't take a second seat at the same table (refused on-chain)", !!dup, dup?.slice(0, 140));
  const again = await tickApi(s.tableId);
  check("a repeat fill request adds nobody", again.status !== "filled" || again.seats.every((x: any) => !x.joined), again);
  // 3. bad requests and wrong table kinds are refused without signing
  const bad = await (await fetch(`${API}/api/ai/tick`, { method: "POST", body: JSON.stringify({ tableId: "-1" }) })).json();
  check("malformed tableId rejected", !!bad.error, bad);
  const missing = await tickApi(123n);
  check("unknown table: nothing signed", missing.status === "missing", missing);
  // clean up: the host cancels; everyone (human + 2 AIs) is refunded on-chain
  tx("underfunded AI: cancel", await retry("cancel", () => humans[0].cancelTable(s.tableId)));
  const after = await snapshot();
  check("cancel refunds the AIs' and the human's deposits in full", [...before.keys()].every((k) => after.get(k) === before.get(k)), [...after].map(([k, v]) => `${aiName.get(k) ?? k.slice(0, 4)}:${v - before.get(k)!}`));
  // 4. insufficient TREASURY balance: the treasury holds 0.5 USDC, Mirage needs 1.8 → top-up refused
  let refused = "";
  try {
    execFileSync("npx", ["tsx", "scripts/ai-setup.ts", "--topup-only"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e: any) {
    refused = String(e.stderr ?? e.message);
  }
  check("a top-up larger than the treasury balance is refused before signing", /insufficient treasury balance/.test(refused), refused.split("\n").find((l) => l.includes("insufficient")));
  check("Mirage still underfunded after the refused top-up", (await usdc(mirage.me)) === 200_000n);
  // restore: dev wallet → treasury → Mirage, each transfer verified and logged
  execFileSync("npx", ["tsx", "scripts/ai-setup.ts", "--fund"], { encoding: "utf8", stdio: "inherit" });
  check("after a funded top-up Mirage can play again", (await usdc(mirage.me)) >= 500_000n, formatUsdc(await usdc(mirage.me)));
}

async function main() {
  // --skip=1 skips scenario 1 (e.g. when it already passed in an earlier run)
  const skip = new Set((process.argv.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean));
  await setup();
  if (!skip.has("1")) await scenario(1, { concurrentTicks: true });
  await scenario(2);
  await scenario(3);
  await fourHumans();
  await negativeTests();
  const p = await (await fetch(`${API}/api/ai/profiles`)).json();
  results.aiProfilesAfter = p;
  results.finishedAt = new Date().toISOString();
  results.failed = results.checks.filter((c: any) => !c.ok).length;
  save();
  console.log(`\n${results.checks.length - results.failed}/${results.checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  results.error = String(e?.message ?? e);
  save();
  process.exit(1);
});
