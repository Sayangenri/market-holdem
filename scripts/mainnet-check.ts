// Mainnet readiness: read-only checks of everything the game depends on. Sends no transactions.
//   npx tsx scripts/mainnet-check.ts
// Evidence: scripts/mainnet-check-results.json
import { writeFileSync } from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, HYDRA_PROGRAM_ID, PERMISSION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { EPHEMERAL_VRF_QUEUE, ORACLE_PROGRAM_ID, PROGRAM_ID, SESSION_PROGRAM_ID, TOKENS, USDC_MAINNET, VRF_PROGRAM_ID } from "@market-holdem/sdk";
import { SOAR_PROGRAM_ID } from "@market-holdem/sdk/src/soar";

const PUBLIC = "https://api.mainnet-beta.solana.com";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const SQUADS = new PublicKey("SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf");
const ENDPOINTS = [
  "https://rpc.magicblock.app/mainnet",
  "https://router.magicblock.app",
  "https://mainnet-tee.magicblock.app",
  "https://mainnet-tee-as.magicblock.app",
  "https://as.magicblock.app",
  "https://eu.magicblock.app",
  "https://us.magicblock.app",
];

const results: any = { at: new Date().toISOString(), checks: [] };
let failed = 0;
const check = (group: string, name: string, ok: boolean, detail?: any) => {
  if (!ok) failed++;
  results.checks.push({ group, name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} [${group}] ${name}${detail !== undefined ? " — " + JSON.stringify(detail).slice(0, 180) : ""}`);
};
const rpc = async (url: string, method: string, params: any[] = []) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  const text = await r.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: r.status, body, text: text.slice(0, 120) };
};

// 1. base layer
const base = new Connection(PUBLIC, "confirmed");
check("base", "public mainnet RPC is mainnet", (await base.getGenesisHash()) === MAINNET_GENESIS);

// 2. MagicBlock endpoints reachable from here
const reachable: Record<string, boolean> = {};
for (const url of ENDPOINTS) {
  // the router answers getIdentity, not getVersion
  const r = await rpc(url, url.includes("router.") ? "getIdentity" : "getVersion").catch((e) => ({ status: 0, body: null, text: String(e.message) }));
  reachable[url] = r.status === 200 && !!r.body?.result;
  check("endpoint", url, reachable[url], r.body?.result ?? { status: r.status, text: r.text });
}

// 3. programs the game calls, deployed and executable on mainnet
const programs: [string, PublicKey][] = [
  ["Delegation", DELEGATION_PROGRAM_ID],
  ["Permission (PER)", PERMISSION_PROGRAM_ID],
  ["Ephemeral SPL Token", EPHEMERAL_SPL_TOKEN_PROGRAM_ID],
  ["Hydra", HYDRA_PROGRAM_ID],
  ["VRF", VRF_PROGRAM_ID],
  ["Pricing oracle", ORACLE_PROGRAM_ID],
  ["Session keys", SESSION_PROGRAM_ID],
  ["SOAR", SOAR_PROGRAM_ID],
  ["Squads v4", SQUADS],
];
for (const [name, id] of programs) {
  const a = await base.getAccountInfo(id);
  check("program", `${name} ${id.toBase58()}`, !!a?.executable, a ? { executable: a.executable } : "not found");
}
const ours = await base.getAccountInfo(PROGRAM_ID);
check("program", `Market Hold'em ${PROGRAM_ID.toBase58()} address is free (not yet deployed)`, !ours, ours ? "already exists" : "free");
const usdc = await base.getParsedAccountInfo(USDC_MAINNET);
check("token", `USDC ${USDC_MAINNET.toBase58()} is a 6-decimal mint`, (usdc.value?.data as any)?.parsed?.info?.decimals === 6);
const vrfQueue = await base.getAccountInfo(new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh"));
check("vrf", "base VRF queue exists", !!vrfQueue, vrfQueue ? { owner: vrfQueue.owner.toBase58() } : "not found");

// 4. on the mainnet TEE: identity (the delegation target), VRF queue and every price feed, fresh
const tees = ["https://mainnet-tee.magicblock.app", "https://mainnet-tee-as.magicblock.app"].filter((u) => reachable[u]);
results.tee = {};
for (const tee of tees) {
  const id = await rpc(tee, "getIdentity");
  results.tee[tee] = { identity: id.body?.result?.identity ?? null };
  check("tee", `${tee} identity`, !!id.body?.result?.identity, id.body?.result ?? id.text);
  const conn = new Connection(tee, "confirmed");
  const q = await conn.getAccountInfo(EPHEMERAL_VRF_QUEUE).catch(() => null);
  check("tee", `${tee} ephemeral VRF queue`, !!q, q ? { owner: q.owner.toBase58() } : "not found");
  const infos = await conn.getMultipleAccountsInfo(TOKENS.map((t) => t.feed)).catch(() => TOKENS.map(() => null));
  const now = Math.floor(Date.now() / 1000);
  TOKENS.forEach((t, i) => {
    const a = infos[i];
    // PriceUpdateV2-compatible layout: 8 disc + 32 write_authority + 1 verification(Full=1 byte variant)
    // then feed_id[32], price i64, conf u64, exponent i32, publish_time i64 — read via the SDK's decoder
    let age: number | null = null;
    try {
      const d = a!.data;
      // offsets per PriceUpdateV2 with VerificationLevel::Full (1 byte): 8+32+1 = 41 → feed_id 41..73,
      // price 73, conf 81, exponent 89, publish_time 93
      age = now - Number(d.readBigInt64LE(93));
    } catch {}
    check("feed", `${tee.replace("https://", "")} ${t.symbol} ${t.feed.toBase58()}`, !!a && a.owner.equals(ORACLE_PROGRAM_ID) && age !== null && age < 120, {
      owner: a?.owner.toBase58() ?? null,
      ageSeconds: age,
    });
  });
}
if (!tees.length) check("tee", "a mainnet TEE endpoint is reachable", false, "none reachable from this machine");

results.summary = { passed: results.checks.length - failed, total: results.checks.length };
writeFileSync(new URL("./mainnet-check-results.json", import.meta.url), JSON.stringify(results, null, 2));
console.log(`\n${results.summary.passed}/${results.summary.total} checks passed`);
