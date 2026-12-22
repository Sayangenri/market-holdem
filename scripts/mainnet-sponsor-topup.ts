// Mainnet: the deployment wallet tops up the fee sponsor with SOL, in one transaction.
//   npx tsx scripts/mainnet-sponsor-topup.ts <SOL>
// Owner approved 0.2 SOL on 2026-12-22 after the sponsor fell below its 0.11 SOL floor. Refuses anything
// but mainnet, checks both addresses, and appends to scripts/sponsor-topups.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { mainnetKeys, MAINNET_GENESIS } from "./mainnet-keys";

const RPC = process.env.MARKET_HOLDEM_BASE_RPC ?? "https://solana-rpc.publicnode.com";
const DEPLOYER = "25eBahjsFx15pzqQAwk5NMrwYZunEXjvwPhqJ3aMBNvq";
const SPONSOR = new PublicKey("9JqEEUFFE8PjcEdjJ7mASfeTRenGV8XzAAHAJ1iBWptk");
const LOG = new URL("./sponsor-topups.json", import.meta.url);

const sol = Number(process.argv[2]);
if (!(sol > 0 && sol <= 0.5)) throw new Error("give the amount in SOL (0 < amount <= 0.5)");
const lamports = Math.round(sol * LAMPORTS_PER_SOL);

const { deployer } = mainnetKeys();
if (deployer.publicKey.toBase58() !== DEPLOYER) throw new Error("keystore is not the deployment wallet");
const conn = new Connection(RPC, "confirmed");
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) throw new Error("not mainnet");

const [fromBefore, toBefore] = await Promise.all([conn.getBalance(deployer.publicKey), conn.getBalance(SPONSOR)]);
if (fromBefore < lamports + 10_000) throw new Error(`deployment wallet holds only ${fromBefore / LAMPORTS_PER_SOL} SOL`);
const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: SPONSOR, lamports }));
const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
tx.recentBlockhash = blockhash;
tx.feePayer = deployer.publicKey;
tx.sign(deployer);
const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 10 });
// Poll the status rather than trusting the block-height race: a public RPC can report "expired" for a
// transfer that landed. Only call it failed once the blockhash is gone AND the history has no status.
for (;;) {
  const st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
  if (st?.err) throw new Error(`transfer ${sig} failed: ${JSON.stringify(st.err)}`);
  if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
  if ((await conn.getBlockHeight("confirmed")) > lastValidBlockHeight) {
    await new Promise((r) => setTimeout(r, 3000));
    const again = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (again && !again.err) break;
    throw new Error(`transfer ${sig} expired without landing; balances unchanged, safe to retry`);
  }
  await new Promise((r) => setTimeout(r, 1000));
}
const [fromAfter, toAfter] = await Promise.all([conn.getBalance(deployer.publicKey), conn.getBalance(SPONSOR)]);

const entry = {
  at: new Date().toISOString(),
  network: "mainnet",
  from: DEPLOYER,
  to: SPONSOR.toBase58(),
  sol,
  sig,
  deployer: { before: fromBefore / LAMPORTS_PER_SOL, after: fromAfter / LAMPORTS_PER_SOL },
  sponsor: { before: toBefore / LAMPORTS_PER_SOL, after: toAfter / LAMPORTS_PER_SOL },
};
const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : [];
writeFileSync(LOG, JSON.stringify([...(Array.isArray(log) ? log : [log]), entry], null, 2) + "\n");
console.log(JSON.stringify(entry, null, 2));
