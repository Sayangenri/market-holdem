// Devnet only: try to misuse the fee sponsor (every attempt must be refused), then open a real
// practice table from a brand-new wallet holding 0 SOL, paid for by the sponsor.
//   npx tsx scripts/sponsor-check.ts [http://localhost:3000]
import { writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { FeeSponsor, MarketHoldemClient, SponsorRefused } from "@market-holdem/sdk";

const BASE = process.argv[2] ?? "http://localhost:3000";
const results: { check: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ check: name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const status = await (await fetch(`${BASE}/api/sponsor`)).json();
check("sponsorship is on", !!status.enabled, JSON.stringify(status));
const sponsor = new PublicKey(status.feePayer);

const post = async (tx: Transaction) => {
  const r = await fetch(`${BASE}/api/sponsor`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false }).toString("base64") }),
  });
  return { status: r.status, body: await r.json() };
};

const attacker = Keypair.generate();
const victim = MarketHoldemClient.fromKeypair(attacker);
const { blockhash } = await victim.base.getLatestBlockhash("confirmed");
const build = (feePayer: PublicKey, ...ixs: any[]) => {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = feePayer;
  tx.recentBlockhash = blockhash;
  return tx;
};
const createIx = (await victim.createDemoTableIx(60)).ix;

// 1. plain drain: sponsor → attacker, nothing else
let tx = build(sponsor, SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: attacker.publicKey, lamports: 0.2 * LAMPORTS_PER_SOL }));
let r = await post(tx);
check("a bare transfer out of the sponsor is refused", r.status === 403, r.body.error);

// 2. drain hidden behind a real game instruction, above the cap
tx = build(sponsor, SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: attacker.publicKey, lamports: 0.3 * LAMPORTS_PER_SOL }), createIx);
tx.partialSign(attacker);
r = await post(tx);
check("a transfer above the cap is refused even with a game instruction", r.status === 403, r.body.error);

// 3. take over the sponsor account (assign it to another program)
tx = build(sponsor, SystemProgram.assign({ accountPubkey: sponsor, programId: attacker.publicKey }), createIx);
tx.partialSign(attacker);
r = await post(tx);
check("assigning the sponsor account is refused", r.status === 403, r.body.error);

// 4. the sponsor as an account in a non-System instruction (e.g. as a payer inside our program)
const sneaky = (await victim.createDemoTableIx(60)).ix;
sneaky.keys = sneaky.keys.map((k) => (k.pubkey.equals(attacker.publicKey) ? { ...k, pubkey: sponsor } : k));
tx = build(sponsor, sneaky);
r = await post(tx);
check("the sponsor inside a game instruction is refused", r.status === 403, r.body.error);

// 5. fee payer isn't the sponsor
tx = build(attacker.publicKey, createIx);
tx.partialSign(attacker);
r = await post(tx);
check("a transaction not paid by the sponsor is refused", r.status === 403, r.body.error);

// 6. player signature missing
tx = build(sponsor, createIx);
r = await post(tx);
check("a transaction the player didn't sign is refused", r.status === 403, r.body.error);

// 7. a program we don't sponsor
tx = build(sponsor, { programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("hi") }, createIx);
tx.partialSign(attacker);
r = await post(tx);
check("an instruction for another program is refused", r.status === 403, r.body.error);

// 8. the real thing: a 0-SOL wallet opens a practice table, a session key, and funds a dealer + 3 bots
const player = Keypair.generate();
const client = MarketHoldemClient.fromKeypair(player);
const sp: FeeSponsor = {
  feePayer: sponsor,
  async cosign(t) {
    const res = await post(t);
    if (res.status !== 200) throw new SponsorRefused(res.body.error);
    return Transaction.from(Buffer.from(res.body.tx, "base64"));
  },
};
client.sponsor = sp;
const sponsorBefore = await client.base.getBalance(sponsor, "confirmed");
check("the new player wallet starts with 0 SOL", (await client.base.getBalance(player.publicKey, "confirmed")) === 0);
const { ix: create, tableId } = await client.createDemoTableIx(60);
const dealer = Keypair.generate();
const bots = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
const fund = (to: PublicKey, l: number) => SystemProgram.transfer({ fromPubkey: client.funder, toPubkey: to, lamports: l });
let sig = "";
try {
  // the session key signs its own creation, like the app's flow
  const s = await client.createSessionIx(4 * 3600, 5_000_000);
  sig = await client.sendBase([create, s.ix, fund(dealer.publicKey, 0.05 * LAMPORTS_PER_SOL), ...bots.map((b) => fund(b.publicKey, 0.012 * LAMPORTS_PER_SOL))], [s.session.signer]);
} catch (e: any) {
  check("a 0-SOL wallet can open a practice table", false, `${e.message} ${(e.logs ?? []).slice(-4).join(" ")}`);
}
if (sig) {
  const table = await client.fetchTable(tableId, "base").catch(() => null);
  check("a 0-SOL wallet can open a practice table", client.lastSponsored && !!table, `table ${tableId} · ${sig}`);
  const playerAfter = await client.base.getBalance(player.publicKey, "confirmed");
  const sponsorAfter = await client.base.getBalance(sponsor, "confirmed");
  check("the player keeps only the rent-exempt minimum", playerAfter === 890_880, `${playerAfter} lamports`);
  check("the sponsor paid fees, rent and the helpers' funding", sponsorBefore - sponsorAfter > 0.08 * LAMPORTS_PER_SOL, `${(sponsorBefore - sponsorAfter) / LAMPORTS_PER_SOL} SOL`);
  // give the helpers' SOL back to the sponsor so the check costs little
  for (const k of [dealer, ...bots]) {
    const c = MarketHoldemClient.fromKeypair(k);
    const b = await c.base.getBalance(k.publicKey, "confirmed");
    if (b > 5000) await c.sendBaseAs([SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: sponsor, lamports: b - 5000 })], k);
  }
  const back = await client.base.getBalance(sponsor, "confirmed");
  check("after sweeping the helpers back, a table cost the sponsor little", sponsorBefore - back < 0.03 * LAMPORTS_PER_SOL, `${(sponsorBefore - back) / LAMPORTS_PER_SOL} SOL net`);
}

writeFileSync(new URL("./sponsor-check-results.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), sponsor: sponsor.toBase58(), results }, null, 2));
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
