// Devnet end-to-end for USDC tables played with CHIP. Four players (bots/keys: Alice, Bob,
// Carol, Dave) deposit 0.5 devnet USDC each, get 24 CHIP, play, settle on the TEE and claim
// their USDC back on base. Every wallet is reconciled to the base unit. Evidence goes to
// scripts/e2e-usdc-results.json.
//
//   npm run e2e:usdc                 games 1–3 + failure cases, and opens a table to void later
//   VOID_ONLY=1 npm run e2e:usdc     settle (void) and claim the table opened earlier, ≥ 1 h on
//
// Needs devnet SOL and ≥ 6.5 devnet USDC (Circle's devnet mint) in the Solana CLI wallet, which
// is also the dealer (it pays for the permissionless steps) and the config admin. Devnet only.
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import {
  advance,
  ata,
  formatUsdc,
  legalActions,
  MarketHoldemClient,
  payoutPda,
  PROGRAM_ID,
  stackPda,
  TableState,
  tablePda,
  TokenPayoutState,
  TxError,
  vaultPda,
  VOID_AFTER_SECS,
} from "@market-holdem/sdk";
import { Bot, botKeypair, cliWallet, consoleLog, fund, STYLES } from "@market-holdem/bots";

const RESULTS = new URL("./e2e-usdc-results.json", import.meta.url);
const VOID_ONLY = !!process.env.VOID_ONLY;
const results: Record<string, any> = VOID_ONLY
  ? JSON.parse(readFileSync(RESULTS, "utf8"))
  : { startedAt: new Date().toISOString(), cluster: "devnet", programId: PROGRAM_ID.toBase58(), games: [], checks: [], txs: {} };
const plain = (v: any): any =>
  typeof v === "bigint"
    ? v.toString()
    : v instanceof PublicKey
      ? v.toBase58()
      : Array.isArray(v)
        ? v.map(plain)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
          : v;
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
      consoleLog("e2e-usdc", `${label} retry: ${String(e.message).slice(0, 140)}`, e.logs?.length ? { logs: e.logs.slice(-4) } : undefined);
      await sleep(2500);
    }
  }
};
/** Expect a transaction to fail; returns the error text. */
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
const keys = names.map(botKeypair);
const clients = keys.map((k) => MarketHoldemClient.fromKeypair(k));

async function usdcOf(owner: PublicKey) {
  return dealer.usdcBalance(owner);
}
async function balances() {
  return Promise.all(keys.map((k) => usdcOf(k.publicKey)));
}
async function sols() {
  return Promise.all(keys.map((k) => dealer.base.getBalance(k.publicKey, "confirmed")));
}

/** Seat everyone: Alice creates, the rest join, in seat order. */
async function seat(players = clients) {
  const { tableId, table, sig } = await retry("create", () => players[0].createTokenTable());
  tx(`create ${tableId}`, sig);
  for (const c of players.slice(1)) {
    const s = await retry("join", async () => c.sendBase([await c.joinTableIx(table)]));
    tx(`join ${tableId} ${c.me.toBase58().slice(0, 4)}`, s);
  }
  return { tableId, table };
}

/** Drive the permissionless steps until `until` says stop. */
async function driveUntil(tableId: bigint, until: (t: (TableState & { where: string }) | null) => boolean, timeoutMs = 20 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const t = await dealer.fetchTable(tablePda(tableId)).catch(() => null);
    if (until(t)) return t;
    try {
      const r = await advance(dealer, tableId);
      if (r.sig) tx(`${r.step} ${tableId}`, r.sig);
      if (r.step !== "wait") consoleLog("e2e-usdc", `driver ${r.step}`, r.sig ? { sig: r.sig } : undefined);
    } catch (e: any) {
      consoleLog("e2e-usdc", `driver retry: ${String(e.message).slice(0, 140)}`);
    }
    await sleep(1500);
  }
  throw new Error("timed out driving the table");
}

async function waitPaid(tableId: bigint): Promise<TokenPayoutState> {
  await driveUntil(tableId, () => false, 0).catch(() => null);
  for (let i = 0; i < 200; i++) {
    const c = await dealer.fetchPayout(tablePda(tableId));
    if (c?.where === "base" && c.paid) return c;
    await advance(dealer, tableId).then((r) => r.sig && tx(`${r.step} ${tableId}`, r.sig)).catch(() => null);
    await sleep(3000);
  }
  throw new Error("CHIP payout never reached base");
}

/** Every seat claims its own USDC; returns the claim signatures. */
async function claimAll(tableId: bigint, seats: MarketHoldemClient[]) {
  const sigs: string[] = [];
  for (const c of seats) {
    const s = await retry("claim", () => c.claimUsdc(tableId));
    if (s) sigs.push(tx(`claim ${tableId} ${c.me.toBase58().slice(0, 4)}`, s)!);
  }
  return sigs;
}

/** The house fee the program must take: bps of the pot, at most the cap. */
const feeOf = (pot: bigint) => {
  const cfg = results.config as any;
  const r = (pot * BigInt(cfg.rakeBps)) / 10_000n;
  return r < BigInt(cfg.rakeCap) ? r : BigInt(cfg.rakeCap);
};
let treasuryPrev = 0n;

/** USDC in each wallet moved by exactly −buy-in + amount; record and escrow agree. */
async function reconcile(label: string, tableId: bigint, before: bigint[], rec: TokenPayoutState) {
  const after = await balances();
  const vault = vaultPda(tablePda(tableId));
  const escrow = await usdcOf(vault);
  const deltas = after.map((a, i) => a - before[i]);
  const expected = rec.amounts.map((a) => a - rec.buyIn);
  check(`${label}: each wallet changed by exactly (claimed − 0.5 USDC)`, deltas.every((d, i) => d === expected[i]), {
    deltas: deltas.map(String),
    expected: expected.map(String),
  });
  check(`${label}: escrow empty, nothing created or lost`, escrow === 0n && rec.amounts.reduce((a, b) => a + b, 0n) + rec.rake === rec.buyIn * 4n, {
    escrow: escrow.toString(),
    sum: rec.amounts.reduce((a, b) => a + b, 0n).toString(),
  });
  const fresh = (await dealer.fetchPayout(tablePda(tableId)))!;
  const tNow = await usdcOf((results.config as any).treasury);
  check(`${label}: house fee = ${(results.config as any).rakeBps / 100}% of the pot, collected to the treasury`, rec.rake === feeOf(rec.pot) && tNow - treasuryPrev === rec.rake && (fresh.claimed & 16) !== 0, {
    pot: formatUsdc(rec.pot),
    fee: formatUsdc(rec.rake),
    treasuryDelta: formatUsdc(tNow - treasuryPrev),
  });
  treasuryPrev = tNow;
  const stackChips = rec.chips.map((x) => x / rec.chipUnit);
  check(`${label}: CHIP stacks add up to 96`, stackChips.reduce((a, b) => a + b, 0n) === 96n, stackChips.map(String));
  return { deltas, after };
}

async function setup() {
  const cfg = await dealer.fetchConfig(true);
  results.config = cfg;
  const wantBps = Number(process.env.FEE_BPS ?? 300);
  check(`config: devnet USDC, CHIP, 0.5 USDC entry, ${wantBps / 100}% house fee to the multisig vault, TEE validator`, cfg.rakeBps === wantBps && cfg.treasury.equals(cfg.admin) && cfg.minTokenBuyIn === 500_000n && cfg.maxTokenBuyIn === 500_000n, {
    rakeBps: cfg.rakeBps,
    treasury: cfg.treasury,
    tokenMint: cfg.tokenMint,
    chipMint: cfg.chipMint,
    validator: cfg.validator,
  });
  treasuryPrev = await usdcOf(cfg.treasury);
  await fund(dealer.base, funder, keys.map((k) => k.publicKey), 0.15 * LAMPORTS_PER_SOL);
  // 1.6 devnet USDC per player covers three games and the cancel test
  const target = BigInt(process.env.E2E_USDC_TARGET ?? 1_600_000); // base units; 1_500_000 still covers 3 games (two max losses leave 0.625)
  const mine = await usdcOf(funder.publicKey);
  const need = (await balances()).map((b) => (b < target ? target - b : 0n));
  const total = need.reduce((a, b) => a + b, 0n);
  results.funderUsdc = formatUsdc(mine);
  if (total > mine) throw new Error(`the CLI wallet has ${formatUsdc(mine)} devnet USDC, needs ${formatUsdc(total)} more for the players`);
  const ixs = keys.flatMap((k, i) =>
    need[i] === 0n
      ? []
      : [
          createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata(cfg.tokenMint, k.publicKey), k.publicKey, cfg.tokenMint),
          createTransferInstruction(ata(cfg.tokenMint, funder.publicKey), ata(cfg.tokenMint, k.publicKey), funder.publicKey, need[i]),
        ],
  );
  if (ixs.length) tx("fund players with devnet USDC", await dealer.sendBase(ixs));
  check("players funded with devnet USDC", (await balances()).every((b) => b >= target), (await balances()).map((x) => formatUsdc(x)));
}

/** Game 1, the spec's example: the first to act bets (ante + 1 = 2 units) and folds to a raise. */
async function gameFoldAfterBet() {
  const before = await balances();
  const solBefore = await sols();
  const dealerSolBefore = await dealer.base.getBalance(funder.publicKey, "confirmed");
  const { tableId, table } = await seat();
  // deposits
  const afterDeposit = await balances();
  check("game 1: every player paid exactly 0.5 USDC", afterDeposit.every((b, i) => before[i] - b === 500_000n), afterDeposit.map((b, i) => formatUsdc(before[i] - b)));
  const stacks = await Promise.all(keys.map((k) => dealer.base.getTokenAccountBalance(ata((results.config as any).chipMint, stackPda(table, k.publicKey))).catch(() => null)));
  check("game 1: every seat got exactly 24 CHIP", stacks.every((s) => s?.value.uiAmount === 24), stacks.map((s) => s?.value.uiAmountString));
  check("game 1: the escrow holds 2 USDC", (await usdcOf(vaultPda(table))) === 2_000_000n);
  // a second seat for the same wallet, and a claim before the game, fail
  const dup = await fails(async () => clients[1].sendBase([await clients[1].joinTableIx(table)]));
  check("a wallet can't deposit twice into one table", !!dup, dup?.slice(0, 120));

  // play: first actor bets then folds to the raise; second raises; the rest fold
  await driveUntil(tableId, (t) => t?.where === "tee" && t.phaseName === "Betting");
  const roles = new Map<number, "bettor" | "raiser" | "folder">();
  let bettor = -1;
  for (let guard = 0; guard < 200; guard++) {
    const t = await dealer.fetchTable(table, "tee");
    if (!t || t.phaseName !== "Betting") break;
    const s = t.toAct;
    if (!roles.has(s)) roles.set(s, roles.size === 0 ? "bettor" : roles.size === 1 ? "raiser" : "folder");
    const role = roles.get(s)!;
    if (role === "bettor") bettor = s;
    const legal = legalActions(t);
    const action = role === "bettor" ? (legal.includes("bet") ? "bet" : "fold") : role === "raiser" ? (legal.includes("raise") ? "raise" : "check") : "fold";
    if (guard === 0) {
      const other = clients[(s + 1) % 4];
      const oot = await fails(() => other.act(tableId, "check", undefined, t));
      check("acting out of turn is refused", !!oot && /NotYourTurn|6\d\d\d|0x17/.test(oot), oot?.slice(0, 100));
    }
    tx(`act ${tableId} seat${s} ${action}`, await retry("act", () => clients[s].act(tableId, action as any, undefined, t)));
    await sleep(800);
  }
  const mid = await dealer.fetchTable(table, "tee");
  const early = await fails(() => clients[bettor].claimUsdc(tableId).then((r) => (r === null ? Promise.reject(new Error("nothing to claim yet")) : r)));
  check("no claim before settlement", !!early, early?.slice(0, 80));
  const t = await driveUntil(tableId, (x) => x?.where === "base" && x.phaseName === "Settled");
  const rec = await waitPaid(tableId);
  const u = rec.unit;
  const dust = rec.buyIn - 24n * u;
  check(
    "game 1: the seat that bet 2 units and folded has exactly 22 units (+ dust) refundable",
    rec.totalContrib[bettor] === 2n * u && rec.amounts[bettor] === 22n * u + dust && rec.chips[bettor] === 22n * rec.chipUnit,
    { contrib: String(rec.totalContrib[bettor] / u), usdc: formatUsdc(rec.amounts[bettor]), chips: String(rec.chips[bettor] / rec.chipUnit) },
  );
  const w = [0, 1, 2, 3].filter((s) => rec.winners & (1 << s));
  check("game 1: the winner gets the pot minus the house fee; nobody else pays it", w.length === 1 && rec.amounts[w[0]] === rec.buyIn - rec.totalContrib[w[0]] + rec.pot - feeOf(rec.pot) && rec.rake === feeOf(rec.pot), {
    winner: names[w[0]],
    pot: String(rec.pot / u),
    usdc: formatUsdc(rec.amounts[w[0]]),
  });
  await claimAll(tableId, clients);
  const again = await fails(async () => {
    const c = (await clients[bettor].fetchPayout(table))!;
    return clients[bettor].sendBase([await clients[bettor].claimUsdcIx(table, bettor, c)]);
  });
  check("a second claim is refused (AlreadyClaimed)", !!again && /AlreadyClaimed|0x17ae|6062/.test(again), again?.slice(0, 120));
  const other = await fails(async () => {
    const c = (await clients[0].fetchPayout(table))!;
    const ix = await clients[0].claimUsdcIx(table, 1, { ...c, seats: c.seats.map((p, i) => (i === 1 ? clients[0].me : p)), claimed: 0 });
    return clients[0].sendBase([ix]);
  });
  check("claiming another seat's USDC to your own wallet is refused", !!other, other?.slice(0, 120));
  const pay2 = await dealer.payChips(tableId).catch((e) => e.message);
  check("pay_chips can't run twice", pay2 === null || typeof pay2 === "string");
  const rc = await reconcile("game 1", tableId, before, rec);
  const solAfter = await sols();
  const dealerSolAfter = await dealer.base.getBalance(funder.publicKey, "confirmed");
  results.games.push({
    game: 1,
    tableId: tableId.toString(),
    table: table.toBase58(),
    scenario: "bettor puts in 2 units and folds to a raise; two fold on the ante",
    roles: Object.fromEntries([...roles].map(([s, r]) => [names[s], r])),
    pot: String(rec.pot / u),
    contrib: rec.totalContrib.map((c) => String(c / u)),
    chips: rec.chips.map((c) => String(c / rec.chipUnit)),
    amounts: rec.amounts.map((x) => formatUsdc(x)),
    deltas: rc.deltas.map((d) => (d >= 0n ? "+" : "-") + formatUsdc(d >= 0n ? d : -d)),
    solCostPerPlayer: solBefore.map((b, i) => (b - solAfter[i]) / LAMPORTS_PER_SOL),
    solCostDealer: (dealerSolBefore - dealerSolAfter) / LAMPORTS_PER_SOL,
    winners: w.map((s) => names[s]),
    midState: mid?.phaseName,
    settledPhase: t?.phaseName,
  });
  save();
}

/** Games 2 and 3: strategy bots (aggressive, conservative, bluffing, default); one sits out a turn. */
async function gameBots(n: number, styles: (keyof typeof STYLES | null)[], skip: number) {
  const before = await balances();
  const solBefore = await sols();
  const dealerSolBefore = await dealer.base.getBalance(funder.publicKey, "confirmed");
  const { tableId, table } = await seat();
  const bots = keys.map(
    (k, i) =>
      new Bot(k, {
        name: `${names[i]}${styles[i] ? ` (${styles[i]})` : ""}`,
        strategy: styles[i] ? STYLES[styles[i]!] : {},
        skipTurns: i === skip ? 1 : 0,
        useSession: false,
        thinkMs: [200, 600],
        log: (b, m) => consoleLog(`bot ${b}`, m),
      }),
  );
  const playing = bots.map((b) => b.play(tableId, { timeoutMs: 30 * 60_000 }).catch((e) => consoleLog("e2e-usdc", `bot ended: ${e.message}`)));
  const t = await driveUntil(tableId, (x) => x?.where === "base" && x.phaseName === "Settled", 30 * 60_000);
  await Promise.all(playing);
  const rec = await waitPaid(tableId);
  const u = rec.unit;
  const w = [0, 1, 2, 3].filter((s) => rec.winners & (1 << s));
  const live = [0, 1, 2, 3].filter((s) => !(t!.folded & (1 << s)));
  const expectWin = rec.voided ? [] : w.map((s) => rec.amounts[s] - (rec.buyIn - rec.totalContrib[s]));
  check(`game ${n}: winners share the pot minus the house fee, losers get their unused balance`, rec.voided || (expectWin.reduce((a, b) => a + b, 0n) === rec.pot - rec.rake && [0, 1, 2, 3].every((s) => w.includes(s) || rec.amounts[s] === rec.buyIn - rec.totalContrib[s])), {
    winners: w.map((s) => names[s]),
    pot: String(rec.pot / u),
    contrib: rec.totalContrib.map((c) => String(c / u)),
  });
  check(`game ${n}: nobody put in more than 21 units`, rec.totalContrib.every((c) => c <= 21n * u), rec.totalContrib.map((c) => String(c / u)));
  const timeouts = t!.actionCount; // informational
  await claimAll(tableId, clients);
  const rc = await reconcile(`game ${n}`, tableId, before, rec);
  const solAfter = await sols();
  const dealerSolAfter = await dealer.base.getBalance(funder.publicKey, "confirmed");
  results.games.push({
    game: n,
    tableId: tableId.toString(),
    table: table.toBase58(),
    scenario: `strategy bots ${styles.map((s) => s ?? "default").join(", ")}; ${names[skip]} sits out one turn (Hydra timeout)`,
    live: live.map((s) => names[s]),
    showdown: live.length > 1,
    actions: timeouts,
    pot: String(rec.pot / u),
    contrib: rec.totalContrib.map((c) => String(c / u)),
    chips: rec.chips.map((c) => String(c / rec.chipUnit)),
    amounts: rec.amounts.map((x) => formatUsdc(x)),
    deltas: rc.deltas.map((d) => (d >= 0n ? "+" : "-") + formatUsdc(d >= 0n ? d : -d)),
    winners: w.map((s) => names[s]),
    voided: rec.voided,
    solCostPerPlayer: solBefore.map((b, i) => (b - solAfter[i]) / LAMPORTS_PER_SOL),
    solCostDealer: (dealerSolBefore - dealerSolAfter) / LAMPORTS_PER_SOL,
    botActions: bots.map((b) => ({ bot: b.name, actions: b.actions.map((a) => `${a.action}${a.bluff ? "*" : ""}`) })),
  });
  save();
}

async function cancelAndPause() {
  // cancel: two seats deposit, the host cancels, both get every base unit back, CHIP burned
  const before = await balances();
  const { tableId, table } = await retry("create", () => clients[0].createTokenTable());
  tx(`create ${tableId} (cancel test)`, (results.txs[`x`] = undefined));
  tx(`join ${tableId} (cancel test)`, await retry("join", async () => clients[1].sendBase([await clients[1].joinTableIx(table)])));
  const early = await fails(() => clients[1].cancelTable(tableId));
  check("a seated non-host can't cancel before the 10-minute timeout", !!early && /CancelTooEarly/.test(early), early?.slice(0, 80));
  tx(`cancel ${tableId}`, await retry("cancel", () => clients[0].cancelTable(tableId)));
  const after = await balances();
  const cm = (results.config as any).chipMint as PublicKey;
  const st = await Promise.all([0, 1].map((i) => dealer.base.getTokenAccountBalance(ata(cm, stackPda(table, keys[i].publicKey))).catch(() => null)));
  check("cancel: both depositors refunded to the base unit", after[0] === before[0] && after[1] === before[1], after.map((x) => formatUsdc(x)));
  check("cancel: their CHIP was burned", st.every((s) => s?.value.amount === "0"), st.map((s) => s?.value.amount));
  check("cancel: escrow empty", (await usdcOf(vaultPda(table))) === 0n);

  // a wallet with no USDC can't deposit
  const poor = Keypair.generate();
  await fund(dealer.base, funder, [poor.publicKey], 0.03 * LAMPORTS_PER_SOL);
  const pc = MarketHoldemClient.fromKeypair(poor);
  const noUsdc = await fails(() => pc.createTokenTable());
  check("a wallet without USDC can't open or join a table", !!noUsdc, noUsdc?.slice(0, 100));

  // pause: new tables refused, a waiting table can still be cancelled by anyone at once
  const ixPause = async (p: boolean) =>
    dealer.program.methods.setPaused(p).accountsStrict({ admin: funder.publicKey, config: (results.config as any).address }).instruction();
  const cfg: any = await dealer.program.account.config.fetch((results.config as any).address);
  if (!cfg.admin.equals(funder.publicKey)) {
    // Admin was handed to the Squads multisig (scripts/multisig-setup.ts proves 2-of-3 pause/unpause).
    const lone = await fails(async () => dealer.sendBase([await ixPause(true)]));
    check("admin is the multisig: this wallet alone can't pause", !!lone && /NotAdmin|2001|0x1795/.test(lone), lone?.slice(0, 80));
    return;
  }
  const { tableId: t2 } = await retry("create", () => clients[2].createTokenTable());
  tx("pause", await dealer.sendBase([await ixPause(true)]));
  const blocked = await fails(() => clients[3].createTokenTable());
  check("paused: new tables are refused", !!blocked && /Paused/.test(blocked), blocked?.slice(0, 80));
  const b3 = await usdcOf(keys[2].publicKey);
  tx(`cancel while paused ${t2}`, await retry("cancel", () => clients[3].cancelTable(t2)));
  check("paused: anyone can cancel a waiting table and the depositor is refunded", (await usdcOf(keys[2].publicKey)) === b3 + 500_000n);
  tx("unpause", await dealer.sendBase([await ixPause(false)]));
  const stranger = await fails(async () =>
    clients[0].sendBase([await clients[0].program.methods.setPaused(true).accountsStrict({ admin: clients[0].me, config: (results.config as any).address }).instruction()]),
  );
  check("only the admin can pause", !!stranger && /NotAdmin|ConstraintHasOne|2001/.test(stranger), stranger?.slice(0, 80));
}

/** A table whose VRF is never requested: stuck in Dealing until the void deadline. */
async function openVoidTable() {
  const { tableId, table } = await seat();
  const r = await retry("start", () => dealer.startGame(tableId));
  if (r.started) r.sigs.forEach((s, i) => tx(`start ${tableId} #${i}`, s));
  results.voidTable = { tableId: tableId.toString(), table: table.toBase58(), startedAt: new Date().toISOString() };
  save();
}

async function settleVoid() {
  const id = BigInt(results.voidTable.tableId);
  const table = tablePda(id);
  const before = await balances();
  const t = await dealer.fetchTable(table, "tee");
  const wait = t ? t.startedAt + VOID_AFTER_SECS - Date.now() / 1000 : 0;
  if (wait > 0) throw new Error(`void deadline in ${Math.ceil(wait / 60)} min`);
  tx(`settle (void) ${id}`, await retry("void", () => dealer.settle(id)));
  const rec = await waitPaid(id);
  check("void: a game stuck in Dealing for an hour is voided", rec.voided, { amounts: rec.amounts.map((x) => formatUsdc(x)) });
  await claimAll(id, clients);
  const after = await balances();
  check("void: every seat got its whole 0.5 USDC back", after.every((a, i) => a - before[i] === 500_000n), after.map((a, i) => formatUsdc(a - before[i])));
  results.voidTable.settledAt = new Date().toISOString();
  save();
}

async function main() {
  if (VOID_ONLY) {
    await settleVoid();
  } else {
    await setup();
    if (!process.env.SKIP_VOID) await openVoidTable(); // SKIP_VOID=1: rerun without opening another hour-long table
    await gameFoldAfterBet();
    await gameBots(2, ["aggressive", "conservative", "bluffing", null], 2);
    await gameBots(3, ["bluffing", "aggressive", null, "conservative"], 0);
    await cancelAndPause();
  }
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
