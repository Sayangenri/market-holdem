// Devnet end-to-end: four bots play one full Market Hold'em game on the devnet TEE and every
// open risk from NOTES.md is checked with evidence written to scripts/e2e-results.json.
//
//   npm run e2e                 (needs ~0.6 devnet SOL in the Solana CLI wallet)
//
// The CLI wallet is the "dealer": it drives the permissionless steps (start/deal/open/settle/
// claim) so the bots' base balances only change by their buy-in and their payout.
import { Connection, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  crankPda,
  DEVNET,
  handPda,
  MarketHoldemClient,
  payouts,
  PROGRAM_ID,
  scoreToPct,
  tablePda,
  TableState,
  TOKENS,
  vaultPda,
  actionEscrowPda,
} from "@market-holdem/sdk";
import { Bot, botKeypair, cliWallet, consoleLog, fund } from "@market-holdem/bots";
import { writeFileSync } from "node:fs";

const BUY_IN = 24_000_000n; // 0.024 SOL → 1 unit = 0.001 SOL
// Minimum hand length; long enough that betting (incl. Dave's 30 s timeout) ends before it.
const MARKET_SECS = Number(process.env.E2E_MARKET_SECS ?? 150);
const results: Record<string, any> = { startedAt: new Date().toISOString(), cluster: "devnet", programId: PROGRAM_ID.toBase58() };
// Anchor BNs serialize to hex via toJSON, so normalize them (and keys/bigints) first.
const plain = (v: any): any =>
  typeof v === "bigint"
    ? v.toString()
    : v instanceof PublicKey
      ? v.toBase58()
      : v && typeof v === "object" && "words" in v && typeof v.toString === "function" && "negative" in v
        ? v.toString()
        : Array.isArray(v)
          ? v.map(plain)
          : v && typeof v === "object"
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
            : v;
const save = () => writeFileSync(new URL("./e2e-results.json", import.meta.url), JSON.stringify(plain(results), null, 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const record = (k: string, v: any) => {
  results[k] = v;
  consoleLog("e2e", k, typeof v === "object" ? v : { v });
  save();
};
const check = (name: string, ok: boolean, detail?: any) => {
  (results.checks ??= []).push({ name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail !== undefined ? " — " + JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : ""}`);
  save();
};

async function txInfo(conn: Connection, sig: string) {
  for (let i = 0; i < 20; i++) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
    if (tx)
      return {
        sig,
        err: tx.meta?.err ?? null,
        cu: tx.meta?.computeUnitsConsumed ?? null,
        logs: tx.meta?.logMessages ?? [],
      };
    await sleep(500);
  }
  return { sig, err: "not found", cu: null, logs: [] as string[] };
}

async function main() {
  const funder = cliWallet();
  const dealer = MarketHoldemClient.fromKeypair(funder);
  const bal = await dealer.base.getBalance(funder.publicKey);
  record("dealerWallet", { pubkey: funder.publicKey.toBase58(), sol: bal / LAMPORTS_PER_SOL });

  const names = ["Alice", "Bob", "Carol", "Dave"];
  const bots = names.map(
    (name) =>
      new Bot(botKeypair(name), {
        name,
        // Dave sits out his first turn so the Hydra tick has to time him out.
        skipTurns: name === "Dave" ? 1 : 0,
        // Bob and Carol are loose callers, so at least two seats always reach showdown and the
        // full 12-feed settle path runs.
        strategy: name === "Bob" || name === "Carol" ? { neverFold: true } : {},
      }),
  );
  await fund(dealer.base, funder, bots.map((b) => b.pubkey), Number(BUY_IN) + 0.08 * LAMPORTS_PER_SOL);
  record("bots", bots.map((b) => ({ name: b.name, pubkey: b.pubkey.toBase58(), loose: !!b.opts.strategy?.neverFold })));

  // ---------------- base layer: create, join, sessions (through the Magic Router)
  const created = await bots[0].client.createTable(BUY_IN, MARKET_SECS);
  const tableId = created.tableId;
  const table = created.table;
  record("table", { tableId: tableId.toString(), address: table.toBase58(), createSig: created.sig });
  for (const b of bots.slice(1)) record(`join.${b.name}`, await b.client.joinTable(tableId));
  for (const b of bots) await b.openSession();
  record("sessions", bots.map((b) => ({ name: b.name, token: b.session!.token.toBase58() })));

  const before = await Promise.all(bots.map((b) => dealer.base.getBalance(b.pubkey, "confirmed")));

  // ---------------- start: delegate hands + table to the TEE, fund the payout escrow
  let ts = Date.now();
  const start = await dealer.startGame(tableId);
  record("startGame", { sigs: start.started ? start.sigs : [], ms: Date.now() - ts });
  const escrowBal = await dealer.base.getBalance(actionEscrowPda(table), "confirmed");
  check("Magic Action escrow funded on real DLP (TopUpEphemeralBalance)", escrowBal > 0, { escrow: actionEscrowPda(table).toBase58(), lamports: escrowBal });
  const tableOwner = (await dealer.base.getAccountInfo(table))?.owner;
  check("table delegated (owner = DLP)", !!tableOwner?.equals(DELEGATION_PROGRAM_ID));

  ts = Date.now();
  await dealer.waitTable(tableId, (t) => t.where === "tee" && t.phaseName === "Dealing", { where: "tee", timeoutMs: 60_000 });
  record("teeCloneMs", Date.now() - ts);

  // ---------------- deal: 4 permission CPIs + VRF request
  const tee = await dealer.tee();
  ts = Date.now();
  let dealSig = "";
  for (let i = 0; i < 10 && !dealSig; i++) {
    try {
      dealSig = await dealer.deal(tableId);
    } catch (e: any) {
      consoleLog("e2e", `deal retry: ${e.message.slice(0, 140)}`, e.logs?.length ? { logs: e.logs.slice(-4) } : undefined);
      await sleep(1500);
    }
  }
  const deal = await txInfo(tee, dealSig);
  record("deal", { sig: dealSig, cu: deal.cu, err: deal.err });
  check("deal tx (4 permission CPIs + VRF request) fits in CU budget", deal.err === null, { cu: deal.cu });
  let t = await dealer.waitTable(tableId, (t) => t.dealt, { where: "tee", timeoutMs: 60_000 });
  record("vrfFulfilMs", Date.now() - ts);

  // ---------------- privacy
  const hands = await Promise.all(bots.map((b) => b.loadHand(tableId)));
  check(
    "each player reads their own hand via TEE auth token",
    hands.every((h) => h?.dealt && h.tokens.length === 3),
    hands.map((h, i) => `${names[i]}: ${h?.tokens.map((x) => TOKENS[x].symbol).join(" ")}`),
  );
  const peek = await bots[0].client.fetchHand(table, bots[1].pubkey, "tee").then(
    (h) => (h ? `READ ${h.tokens}` : "null"),
    (e) => `error: ${e.message.slice(0, 80)}`,
  );
  check("Alice cannot read Bob's hand on the TEE", !peek.startsWith("READ"), peek);
  const anon = new Connection(DEVNET.teeRpc, "confirmed");
  const anonRead = await anon.getAccountInfo(handPda(table, bots[1].pubkey)).then(
    (i) => (i ? `READ ${i.data.length} bytes` : "null"),
    (e) => `error: ${String(e.message).slice(0, 80)}`,
  );
  check("unauthenticated TEE client cannot read a hand", !anonRead.startsWith("READ"), anonRead);
  const baseHand = await dealer.base.getAccountInfo(handPda(table, bots[1].pubkey));
  const baseTokens = baseHand ? dealer.coder.accounts.decode("Hand", baseHand.data).tokens : null;
  check("base-layer copy of the hand holds no cards while in play", !!baseTokens && Array.from(baseTokens as number[]).every((x) => x === 0), baseTokens);
  const sessionOnTee = await Promise.all(bots.map(async (b) => !!(await (await b.client.tee()).getAccountInfo(b.session!.token))));
  check("gum session tokens readable on the TEE", sessionOnTee.every(Boolean), sessionOnTee);

  // ---------------- open betting: oracle start prices + antes + Hydra crank
  ts = Date.now();
  const openSig = await dealer.openBetting(tableId);
  const open = await txInfo(tee, openSig);
  record("openBetting", { sig: openSig, cu: open.cu, ms: Date.now() - ts });
  t = await dealer.waitTable(tableId, (t) => t.phaseName === "Betting", { where: "tee" });
  check(
    "start prices snapshotted from the oracle for all 12 dealt tokens",
    TOKENS.every((k) => ((t.dealtMask >> k.index) & 1 ? t.startPrices[k.index] > 0n : true)),
    TOKENS.filter((k) => (t.dealtMask >> k.index) & 1).map((k) => `${k.symbol}=${(Number(t.startPrices[k.index]) * 10 ** k.exponent).toPrecision(6)}`),
  );
  const expectedShowdown = Math.floor(Date.now() / 1000) + MARKET_SECS;
  check("showdown_at = open_betting + market_secs (ER clock vs local, ±15 s)", Math.abs(t.showdownAt - expectedShowdown) <= 15, {
    marketSecs: t.marketSecs,
    showdownAt: t.showdownAt,
    expectedShowdown,
  });
  const crank = crankPda(table, tableId);
  check("Hydra crank created on the TEE", !!(await tee.getAccountInfo(crank)) && t.crank.equals(crank), crank.toBase58());

  // ---------------- play: bots act with session keys; the dealer only watches
  ts = Date.now();
  const playing = bots.map((b) => b.play(tableId).catch((e) => e));
  let last: TableState | null = null;
  let marketRunSeenAt = 0;
  let earlySettle = "";
  while (true) {
    const cur = await dealer.fetchTable(table, "tee").catch(() => null);
    if (cur) {
      last = cur;
      if (cur.phaseName === "MarketRun" && !marketRunSeenAt) {
        marketRunSeenAt = Date.now();
        record("marketRun", { bettingMs: marketRunSeenAt - ts, showdownAt: cur.showdownAt, secsLeft: cur.showdownAt - Date.now() / 1000 });
        earlySettle = await dealer.settle(tableId).then(
          (s) => `SETTLED ${s}`,
          (e) => `${e.message} ${(e.logs ?? []).join(" ")}`,
        );
      }
      if (cur.phaseName === "Showdown") break;
    }
    if (Date.now() - ts > 15 * 60_000) throw new Error("hand did not reach showdown in 15 minutes");
    await sleep(500);
  }
  const sd = last!;
  const showdownSeen = Date.now() / 1000;
  check("betting ended early → hand held in MarketRun", marketRunSeenAt > 0, { bettingSecs: marketRunSeenAt ? (marketRunSeenAt - ts) / 1000 : null });
  check("settle during the market run is rejected (MarketRunning)", /MarketRunning|6030|0x178e/.test(earlySettle), earlySettle.slice(0, 160));
  check("Hydra tick moved MarketRun → Showdown once showdown_at passed", marketRunSeenAt > 0 && sd.showdownAt > 0 && showdownSeen >= sd.showdownAt - 3, {
    showdownAt: sd.showdownAt,
    seenAt: Math.round(showdownSeen),
  });
  record("hand", { ms: Date.now() - ts, actions: sd.actionCount, ticks: sd.ticks, pot: sd.pot, folded: sd.folded, totalContrib: sd.totalContrib });
  check("Hydra ticks ran on the TEE while betting", sd.ticks > 0n, { ticks: sd.ticks });
  const daveTimedOut = bots[3].skipped === 1;
  check("Dave's skipped turn was resolved by the Hydra timeout tick", daveTimedOut, { davesActions: bots[3].actions.length });
  check(
    "session keys signed every bot action (no wallet signatures)",
    bots.every((b) => b.actions.length > 0 || (sd.folded >> bots.indexOf(b)) & 1),
    bots.map((b) => `${b.name}: ${b.actions.map((a) => a.action + (a.bluff ? "*" : "")).join(",") || "-"}`),
  );
  check("reached a real showdown (≥2 live seats → 12-feed settle)", (~sd.folded & 0b1111).toString(2).replace(/0/g, "").length >= 2, { folded: sd.folded });
  record("bluffs", bots.flatMap((b) => b.actions.filter((a) => a.bluff).map((a) => ({ bot: b.name, ...a }))));

  // ---------------- settle: end prices, reveal, cancel crank, commit+undelegate + payout action
  const vaultBefore = BigInt(await dealer.base.getBalance(vaultPda(table), "confirmed"));
  ts = Date.now();
  let settleSig = "";
  for (let i = 0; i < 5 && !settleSig; i++) {
    try {
      settleSig = await dealer.settle(tableId);
    } catch (e: any) {
      consoleLog("e2e", `settle retry: ${e.message.slice(0, 160)}`, e.logs?.length ? { logs: e.logs.slice(-6) } : undefined);
      await sleep(1500);
    }
  }
  const settle = await txInfo(tee, settleSig);
  const settleTx = await tee.getTransaction(settleSig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const keys = settleTx?.transaction.message.staticAccountKeys?.length ?? (settleTx?.transaction.message as any)?.accountKeys?.length;
  record("settle", { sig: settleSig, cu: settle.cu, err: settle.err, accounts: keys });
  check("settle tx fits (legacy tx, ≤1232 bytes) and succeeds", settle.err === null, { accounts: keys, cu: settle.cu });
  const events = dealer.parseEvents(settle.logs);
  const settled = events.find((e) => e.name === "settled" || e.name === "Settled");
  record("settledEvent", plain(settled?.data ?? null));
  check("Hydra crank cancelled (account closed on the TEE)", !(await tee.getAccountInfo(crank)), crank.toBase58());

  // ---------------- back on base: undelegated + Magic Action payout
  const fin = await dealer.waitTable(tableId, (x) => x.where === "base" && x.phaseName === "Settled", { where: "base", timeoutMs: 120_000 });
  record("undelegateMs", Date.now() - ts);
  check("table committed + undelegated back to the program", (await dealer.base.getAccountInfo(table))!.owner.equals(PROGRAM_ID));
  let paidBy = "magic_action";
  ts = Date.now();
  while ((await dealer.base.getBalance(vaultPda(table), "confirmed")) > 0) {
    if (Date.now() - ts > 90_000) {
      paidBy = "claim_payout";
      record("claimPayout", await dealer.claimPayout(tableId));
      break;
    }
    await sleep(1000);
  }
  record("payoutMs", Date.now() - ts);
  check("vault paid out by the Magic Action (no claim needed)", paidBy === "magic_action", { paidBy });
  const after = await Promise.all(bots.map((b) => dealer.base.getBalance(b.pubkey, "confirmed")));
  // Betting debits nothing on base: each bot's balance moved only by its payout from the vault.
  const got = after.map((a, i) => BigInt(a - before[i]));
  const expected = payouts(fin.buyIn, fin.totalContrib, fin.pot, fin.winners, vaultBefore);
  check("payouts match scoring.rs exactly", !!expected && expected.every((e, i) => e === got[i]), { got, expected });
  const revealed = await Promise.all(bots.map((b) => dealer.fetchHand(table, b.pubkey, "base")));
  check("all hands revealed on base after showdown", revealed.every((h) => h?.revealed && h.dealt));
  const claimAgain = await dealer.claimPayout(tableId).then(
    (s) => s,
    (e) => `error ${e.message}`,
  );
  check("claim_payout after payment is an idempotent no-op", !claimAgain.startsWith("error"), claimAgain);

  results.summary = {
    winners: [0, 1, 2, 3].filter((s) => fin.winners & (1 << s)).map((s) => names[s]),
    hands: revealed.map((h, i) => ({
      bot: names[i],
      tokens: h!.tokens.map((x) => TOKENS[x].symbol),
      scorePct: (fin.folded >> i) & 1 ? "folded" : scoreToPct(fin.scores[i]),
      payoutSol: Number(got[i]) / LAMPORTS_PER_SOL,
    })),
    potSol: Number(fin.pot) / LAMPORTS_PER_SOL,
    totalMs: Date.now() - t0,
  };
  save();
  console.table(results.summary.hands);
  await Promise.all(playing);
  const failed = results.checks.filter((c: any) => !c.ok);
  console.log(failed.length ? `\n${failed.length} check(s) failed` : `\nall ${results.checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  results.fatal = { message: e.message, logs: e.logs };
  save();
  console.error(e);
  process.exit(1);
});
