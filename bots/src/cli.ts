// Fill a table with bots and play it out.
//   npm run bots -- --new [--buy-in 0.024] [--market-secs 180]
//                                              create a table and fill all 4 seats with bots
//   npm run bots -- --table <id> [--driver]    fill the empty seats of an existing table
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { DEFAULT_MARKET_SECS, MarketHoldemClient, tablePda } from "@market-holdem/sdk";
import { Bot } from "./bot";
import { botKeypair, cliWallet, fund } from "./wallets";

const NAMES = ["Alice", "Bob", "Carol", "Dave"];
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const buyIn = BigInt(Math.round(Number(arg("--buy-in") ?? "0.024") * LAMPORTS_PER_SOL));
  const existing = arg("--table");
  const funder = cliWallet();
  const probe = MarketHoldemClient.fromKeypair(funder);

  let tableId: bigint;
  let seated: string[] = [];
  if (existing) {
    tableId = BigInt(existing);
    const t = await probe.fetchTable(tablePda(tableId), "base");
    if (!t || t.phaseName !== "Waiting") throw new Error("table is not waiting for players");
    seated = t.seats.slice(0, t.seatCount).map((s) => s.toBase58());
  } else {
    tableId = 0n; // set by the first bot
  }

  const bots = NAMES.map((name) => new Bot(botKeypair(name), { name }))
    .filter((b) => !seated.includes(b.pubkey.toBase58()))
    .slice(0, existing ? 4 - seated.length : 4);
  await fund(probe.base, funder, bots.map((b) => b.pubkey), Number(buyIn) + 0.06 * LAMPORTS_PER_SOL);

  if (!existing) {
    const r = await bots[0].client.createTable(buyIn, Number(arg("--market-secs") ?? DEFAULT_MARKET_SECS));
    tableId = r.tableId;
    console.log(`created table ${tableId} (${r.table.toBase58()})`);
  }
  for (const b of existing ? bots : bots.slice(1)) {
    await b.client.joinTable(tableId);
    console.log(`${b.name} joined`);
  }
  await Promise.all(bots.map((b) => b.openSession()));
  // One bot drives the permissionless steps unless the caller drives them.
  if (!existing || process.argv.includes("--driver")) (bots[0].opts as any).driver = true;
  await Promise.all(bots.map((b) => b.play(tableId)));
  console.log("table finished");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
