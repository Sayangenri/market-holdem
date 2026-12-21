// Mainnet end to end: real 0.5 USDC tables, played to the end and reconciled to the base unit.
//   MARKET_HOLDEM_CLUSTER=mainnet MARKET_HOLDEM_BASE_RPC=https://api.mainnet-beta.solana.com npx tsx scripts/mainnet-e2e.ts [games=3]
//   RESUME_TABLE=<id> continues game 1 on a table that is already seated (no new deposits); results are appended.
// Seats: the deployment wallet (host; also the config admin and the 3% fee treasury) + the 3 AI
// wallets, each playing a strategy bot. The fee sponsor is the dealer: it pays the permissionless
// steps (delegations, start, deal, settle, pay_chips). Also: a cancel-and-refund test, an
// out-of-turn refusal, and SOAR leaderboard submission. Stops before a game if the dealer is low.
// Evidence: scripts/mainnet-e2e-results.json
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { advance, formatUsdc, legalActions, MarketHoldemClient, PROGRAM_ID, TableState, tablePda, TokenPayoutState, TxError, vaultPda } from "@market-holdem/sdk";
import { Bot, consoleLog, STYLES } from "@market-holdem/bots";
import { assertMainnet, mainnetKeys } from "./mainnet-keys";

const GAMES = Number(process.argv[2] ?? 3);
// a rate-limited public RPC must not kill a game mid-hand: log it, the loops retry
process.on("unhandledRejection", (e: any) => consoleLog("mainnet", `unhandled: ${String(e?.message ?? e).slice(0, 160)}`));
process.on("uncaughtException", (e: any) => consoleLog("mainnet", `uncaught: ${String(e?.message ?? e).slice(0, 160)}`));
const DEALER_MIN = 0.06 * LAMPORTS_PER_SOL;
const RESULTS = new URL("./mainnet-e2e-results.json", import.meta.url);
const plain = (v: any): any =>
  typeof v === "bigint" ? v.toString() : v instanceof PublicKey ? v.toBase58() : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;
const RESUME = process.env.RESUME_TABLE ? BigInt(process.env.RESUME_TABLE) : null;
const prev: any = RESUME ? JSON.parse(readFileSync(RESULTS, "utf8")) : null;
const results: any = prev ?? { startedAt: new Date().toISOString(), cluster: "mainnet-beta", programId: PROGRAM_ID.toBase58(), games: [], checks: [], txs: {} };
const save = () => writeFileSync(RESULTS, JSON.stringify(plain(results), null, 2));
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
      consoleLog("mainnet", `${label} retry: ${String(e.message).slice(0, 160)}`);
      await sleep(3000);
    }
  }
};
const fails = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return null;
  } catch (e: any) {
    return `${e.message} ${(e instanceof TxError ? e.logs : e.logs ?? []).join(" ")}`;
  }
};

const { deployer, sponsor, ais } = mainnetKeys();
const keys: Keypair[] = [deployer, ...ais];
const names = ["Host (deployment wallet)", "AI 1", "AI 2", "AI 3"];
const dealer = MarketHoldemClient.fromKeypair(sponsor);
const clients = keys.map((k) => MarketHoldemClient.fromKeypair(k));
await assertMainnet(dealer.base);
const cfg = await dealer.fetchConfig(true);
results.config = cfg;
if (prev) results.resumedAt = new Date().toISOString();
const treasury = cfg.treasury;
const usdcOf = (o: PublicKey) => dealer.usdcBalance(o);
const balances = () => Promise.all(keys.map((k) => usdcOf(k.publicKey)));
const sols = () => Promise.all([...keys, sponsor].map((k) => dealer.base.getBalance(k.publicKey, "confirmed")));
const feeOf = (pot: bigint) => {
  const r = (pot * BigInt(cfg.rakeBps)) / 10_000n;
  return r < cfg.rakeCap ? r : cfg.rakeCap;
};

if (!prev) check("config: mainnet USDC, 0.5 USDC entry, 3% house fee to the deployment wallet, TEE validator", cfg.rakeBps === 300 && cfg.minTokenBuyIn === 500_000n && treasury.equals(deployer.publicKey) && cfg.validator.equals(dealer.ep.teeValidator), {
  tokenMint: cfg.tokenMint,
  rakeBps: cfg.rakeBps,
  treasury,
});
if (!prev) results.startBalances = { usdc: (await balances()).map((x) => formatUsdc(x)), sol: (await sols()).map((x) => x / LAMPORTS_PER_SOL) };

async function driveUntil(tableId: bigint, until: (t: (TableState & { where: string }) | null) => boolean, timeoutMs = 25 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const t = await dealer.fetchTable(tablePda(tableId)).catch(() => null);
    if (until(t)) return t;
    try {
      const r = await advance(dealer, tableId);
      if (r.sig) tx(`${r.step} ${tableId}`, r.sig);
      if (r.step !== "wait") consoleLog("mainnet", `driver ${r.step}`, r.sig ? { sig: r.sig } : undefined);
    } catch (e: any) {
      consoleLog("mainnet", `driver retry: ${String(e.message).slice(0, 160)}`);
    }
    await sleep(2500);
  }
  throw new Error("timed out driving the table");
}
async function waitPaid(tableId: bigint): Promise<TokenPayoutState> {
  for (let i = 0; i < 300; i++) {
    const c = await dealer.fetchPayout(tablePda(tableId));
    if (c?.where === "base" && c.paid) return c;
    await advance(dealer, tableId).then((r) => r.sig && tx(`${r.step} ${tableId}`, r.sig)).catch(() => null);
    await sleep(3000);
  }
  throw new Error("payout never reached base");
}

async function game(n: number, styles: (keyof typeof STYLES)[]) {
  const dealerSol = await dealer.base.getBalance(sponsor.publicKey, "confirmed");
  if (dealerSol < DEALER_MIN) {
    check(`game ${n}: skipped, the dealer has ${dealerSol / LAMPORTS_PER_SOL} SOL`, false);
    return false;
  }
  const resume = n === 1 && RESUME !== null;
  let usdcBefore = await balances();
  const solBefore = await sols();
  let tableId: bigint, table: PublicKey;
  if (resume) {
    // already seated: the 0.5 deposits were taken (and checked) by the first run; count them back in
    tableId = RESUME!;
    table = tablePda(tableId);
    usdcBefore = usdcBefore.map((b) => b + 500_000n);
    check(`game ${n}: resumed seated table, escrow still holds 2 USDC`, (await usdcOf(vaultPda(table))) === 2_000_000n);
  } else {
    const r = await retry("create", () => clients[0].createTokenTable());
    tableId = r.tableId;
    table = r.table;
    tx(`create ${tableId}`, r.sig);
    for (const c of clients.slice(1)) tx(`join ${tableId} ${c.me.toBase58().slice(0, 4)}`, await retry("join", async () => c.sendBase([await c.joinTableIx(table)])));
    const afterDeposit = await balances();
    check(`game ${n}: every seat paid exactly 0.5 USDC into escrow`, afterDeposit.every((b, i) => usdcBefore[i] - b === 500_000n) && (await usdcOf(vaultPda(table))) === 2_000_000n);
  }

  const bots = keys.map((k, i) => new Bot(k, { name: `${names[i]} (${styles[i]})`, strategy: STYLES[styles[i]], useSession: false, thinkMs: [300, 900], log: (b, m) => consoleLog(`bot ${b}`, m) }));
  const playing = bots.map((b) => b.play(tableId, { timeoutMs: 30 * 60_000, pollMs: 1500 }).catch((e) => consoleLog("mainnet", `bot ended: ${e.message}`)));
  if (n === 1) {
    // one out-of-turn attempt while betting (refused in simulation: costs nothing)
    const t = await driveUntil(tableId, (x) => x?.where === "tee" && x.phaseName === "Betting");
    const other = clients[(t!.toAct + 1) % 4];
    const oot = await fails(() => other.act(tableId, legalActions(t!).includes("check") ? "check" : "fold", undefined, t!));
    check("acting out of turn is refused on mainnet", !!oot, oot?.slice(0, 100));
  }
  const settled = await driveUntil(tableId, (x) => x?.where === "base" && x.phaseName === "Settled", 30 * 60_000);
  await Promise.all(playing);
  const rec = await waitPaid(tableId);
  const u = rec.unit;
  const w = [0, 1, 2, 3].filter((s) => rec.winners & (1 << s));
  const fee = feeOf(rec.pot);
  check(`game ${n}: fee = 3% of the pot; winners get pot − fee; everyone gets back what they didn't bet`, rec.voided || (rec.rake === fee && [0, 1, 2, 3].every((s) => w.includes(s) || rec.amounts[s] === rec.buyIn - rec.totalContrib[s]) && w.reduce((a, s) => a + rec.amounts[s] - (rec.buyIn - rec.totalContrib[s]), 0n) === rec.pot - fee), {
    pot: formatUsdc(rec.pot),
    fee: formatUsdc(rec.rake),
    winners: w.map((s) => names[s]),
  });
  check(`game ${n}: nobody put in more than 21 units; CHIP adds up to 96`, rec.totalContrib.every((c) => c <= 21n * u) && rec.chips.reduce((a, b) => a + b, 0n) === 96n * rec.chipUnit);

  // claims: each seat claims its own; the first claim also collects the fee to the treasury
  for (const c of clients) tx(`claim ${tableId} ${c.me.toBase58().slice(0, 4)}`, await retry("claim", () => c.claimUsdc(tableId)));
  const after = await balances();
  const fresh = (await dealer.fetchPayout(table))!;
  const escrow = await usdcOf(vaultPda(table));
  const deltas = after.map((a, i) => a - usdcBefore[i]);
  // the deployment wallet is also the treasury, so its change includes the fee
  const expected = rec.amounts.map((a, i) => a - rec.buyIn + (keys[i].publicKey.equals(treasury) ? rec.rake : 0n));
  check(`game ${n}: every wallet changed by exactly its payout − 0.5 USDC (+ the fee for the treasury); escrow empty`, deltas.every((d, i) => d === expected[i]) && escrow === 0n && (fresh.claimed & 0b11111) === 0b11111, {
    deltas: deltas.map((d) => (d >= 0n ? "+" : "-") + formatUsdc(d >= 0n ? d : -d)),
  });
  const lb = await dealer.submitLeaderboard(tableId).catch((e) => e.message as string);
  if (Array.isArray(lb)) lb.forEach((r) => tx(`leaderboard ${tableId} seat ${r.seat}`, r.sig));

  const solAfter = await sols();
  results.games.push({
    game: n,
    tableId: tableId.toString(),
    table: table.toBase58(),
    styles,
    showdown: [0, 1, 2, 3].filter((s) => !(settled!.folded & (1 << s))).length > 1,
    pot: formatUsdc(rec.pot),
    fee: formatUsdc(rec.rake),
    contrib: rec.totalContrib.map((c) => String(c / u)),
    amounts: rec.amounts.map((x) => formatUsdc(x)),
    deltas: deltas.map((d) => (d >= 0n ? "+" : "-") + formatUsdc(d >= 0n ? d : -d)),
    winners: w.map((s) => names[s]),
    voided: rec.voided,
    leaderboard: Array.isArray(lb) ? lb.length : lb,
    solCost: Object.fromEntries([...names, "Dealer (fee sponsor)"].map((nm, i) => [nm, (solBefore[i] - solAfter[i]) / LAMPORTS_PER_SOL])),
    botActions: bots.map((b) => ({ bot: b.name, actions: b.actions.map((a) => `${a.action}${a.bluff ? "*" : ""}`) })),
  });
  save();
  return true;
}

async function cancelTest() {
  const before = await balances();
  const { tableId, table } = await retry("create", () => clients[0].createTokenTable());
  tx(`create ${tableId} (cancel test)`, "created");
  tx(`join ${tableId} (cancel test)`, await retry("join", async () => clients[1].sendBase([await clients[1].joinTableIx(table)])));
  const early = await fails(() => clients[1].cancelTable(tableId));
  check("a seated non-host can't cancel before the 10-minute timeout", !!early && /CancelTooEarly/.test(early), early?.slice(0, 80));
  tx(`cancel ${tableId}`, await retry("cancel", () => clients[0].cancelTable(tableId)));
  const after = await balances();
  check("cancel: both depositors refunded to the base unit, escrow empty", after[0] === before[0] && after[1] === before[1] && (await usdcOf(vaultPda(table))) === 0n);
}

const styleSets: (keyof typeof STYLES)[][] = [
  ["conservative", "aggressive", "bluffing", "conservative"],
  ["aggressive", "conservative", "aggressive", "bluffing"],
  ["bluffing", "conservative", "aggressive", "aggressive"],
  ["conservative", "bluffing", "conservative", "aggressive"],
  ["aggressive", "aggressive", "bluffing", "conservative"],
];
try {
  for (let n = 1; n <= GAMES; n++) if (!(await game(n, styleSets[(n - 1) % styleSets.length]))) break;
  await cancelTest();
} catch (e: any) {
  results.error = String(e?.message ?? e);
  console.error(e);
}
results.endBalances = { usdc: (await balances()).map((x) => formatUsdc(x)), sol: (await sols()).map((x) => x / LAMPORTS_PER_SOL) };
results.finishedAt = new Date().toISOString();
results.failed = results.checks.filter((c: any) => !c.ok).length;
save();
console.log(`\n${results.checks.length - results.failed}/${results.checks.length} checks passed`);
process.exit(failed || results.error ? 1 : 0);
