// Separate books for the AI-player system, rebuilt from the chain (nothing is taken on trust from
// the test log except which tables to look at):
//   1. AI treasury funding   — scripts/ai-funding.json, each transfer re-read from its transaction
//   2. AI wallet balances    — live
//   3. Per table, per seat   — deposit, CHIP at the end, USDC claimed, net; split human / AI
//   4. Totals                — human deposits vs claims, AI stakes vs claims, escrow left
//
//   npx tsx scripts/ai-ledger.ts      → scripts/ai-ledger.json + a markdown summary on stdout
import { readFileSync, writeFileSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { formatUsdc, MarketHoldemClient, tablePda, USDC_DEVNET, vaultPda } from "@market-holdem/sdk";
import { botKeypair, cliWallet } from "@market-holdem/bots";
import { AI_DEVNET } from "../app/lib/ai";

const c = MarketHoldemClient.fromKeypair(cliWallet());
const e2e = JSON.parse(readFileSync(new URL("./e2e-ai-results.json", import.meta.url), "utf8"));
const funding: any[] = JSON.parse(readFileSync(new URL("./ai-funding.json", import.meta.url), "utf8"));
const ai = new Map(AI_DEVNET.ais.map((a) => [a.pubkey.toBase58(), a.name]));
const humanNames = new Map(["Alice", "Bob", "Carol", "Dave"].map((n) => [botKeypair(n).publicKey.toBase58(), n]));
const name = (pk: string) => ai.get(pk) ?? humanNames.get(pk) ?? pk.slice(0, 4);
const u = (x: bigint) => formatUsdc(x < 0n ? -x : x);
const signed = (x: bigint) => `${x < 0n ? "−" : "+"}${u(x)}`;

async function main() {
  // 1. treasury funding, re-verified from each transaction's balance changes
  const fundingRows = [];
  for (const f of funding.filter((x) => x.sig)) {
    const tx = await c.base.getParsedTransaction(f.sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const owner = f.checks?.[0]?.owner;
    const tok = (arr: any[] | null | undefined) => BigInt(arr?.find((b) => b.owner === owner && b.mint === USDC_DEVNET.toBase58())?.uiTokenAmount.amount ?? "0");
    const delta = tx ? tok(tx.meta?.postTokenBalances) - tok(tx.meta?.preTokenBalances) : null;
    fundingRows.push({ at: f.at, label: f.label, sig: f.sig, to: owner, usdc: delta === null ? null : formatUsdc(delta), onChainOk: !!tx && !tx.meta?.err && String(delta) === f.checks[0].usdcDelta });
  }
  const refused = funding.filter((x) => !x.sig).map((x) => ({ at: x.at, label: x.label, reason: x.reason }));
  // 2. live balances
  const wallets = [["AI treasury", AI_DEVNET.treasury!.toBase58()], ...AI_DEVNET.ais.map((a) => [a.name, a.pubkey.toBase58()])];
  const balances = await Promise.all(wallets.map(async ([n, pk]) => ({ wallet: n, pubkey: pk, usdc: formatUsdc(await c.usdcBalance(new PublicKey(pk))) })));
  // 3. tables
  const tables = [];
  const tot = { humanDeposits: 0n, humanClaims: 0n, aiStakes: 0n, aiClaims: 0n, escrowLeft: 0n };
  for (const s of e2e.scenarios.filter((x: any) => x.tableId)) {
    const table = tablePda(BigInt(s.tableId));
    const rec = await c.fetchPayout(table);
    const t = await c.fetchTable(table);
    if (!rec || !t) continue;
    const cancelled = t.phaseName === "Cancelled";
    const escrow = await c.usdcBalance(vaultPda(table));
    tot.escrowLeft += escrow;
    const seats = rec.seats.slice(0, t.seatCount).map((p, i) => {
      const pk = p.toBase58();
      const kind = ai.has(pk) ? "AI" : "human";
      const claimed = cancelled ? rec.buyIn : rec.amounts[i]; // a cancel refunds the deposit directly
      if (kind === "AI") {
        tot.aiStakes += rec.buyIn;
        tot.aiClaims += claimed;
      } else {
        tot.humanDeposits += rec.buyIn;
        tot.humanClaims += claimed;
      }
      return {
        seat: i,
        player: name(pk),
        kind,
        deposit: u(rec.buyIn),
        chipsEnd: cancelled ? "refunded" : String(rec.chips[i] / rec.chipUnit),
        usdcBack: u(claimed),
        net: signed(claimed - rec.buyIn),
        claimed: cancelled || !!(rec.claimed & (1 << i)),
      };
    });
    tables.push({ scenario: s.label, tableId: s.tableId, phase: t.phaseName, voided: rec.voided, escrowLeft: u(escrow), seats });
  }
  const out = {
    generatedAt: new Date().toISOString(),
    cluster: "devnet",
    treasuryFunding: fundingRows,
    refusedTopUps: refused,
    balances,
    tables,
    totals: {
      humanDeposits: u(tot.humanDeposits),
      humanUsdcBack: u(tot.humanClaims),
      humanNet: signed(tot.humanClaims - tot.humanDeposits),
      aiStakes: u(tot.aiStakes),
      aiUsdcBack: u(tot.aiClaims),
      aiNet: signed(tot.aiClaims - tot.aiStakes),
      escrowLeft: u(tot.escrowLeft),
      balanced: tot.humanDeposits + tot.aiStakes === tot.humanClaims + tot.aiClaims + tot.escrowLeft,
    },
  };
  writeFileSync(new URL("./ai-ledger.json", import.meta.url), JSON.stringify(out, null, 2));
  console.log("## Treasury funding (verified on-chain)");
  for (const f of fundingRows) console.log(`- ${f.onChainOk ? "✅" : "❌"} ${f.label} — \`${f.sig.slice(0, 8)}…\``);
  for (const r of refused) console.log(`- ⛔ ${r.label}: ${r.reason}`);
  console.log("\n## Balances now");
  for (const b of balances) console.log(`- ${b.wallet}: ${b.usdc} USDC`);
  for (const t of tables) {
    console.log(`\n## ${t.scenario} (#${t.tableId.slice(-6)}, ${t.phase}, escrow ${t.escrowLeft})`);
    console.log("| Seat | Player | Kind | Deposit | CHIP end | USDC back | Net |\n|---|---|---|---|---|---|---|");
    for (const s of t.seats) console.log(`| ${s.seat} | ${s.player} | ${s.kind} | ${s.deposit} | ${s.chipsEnd} | ${s.usdcBack} | ${s.net} |`);
  }
  console.log("\n## Totals", JSON.stringify(out.totals, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
