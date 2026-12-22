// Server-side AI players for USDC tables. Their keys come from the encrypted keystore
// (keystore.ts) and never leave the server. Every entry point is idempotent and re-reads the
// table on-chain first, so any browser (or the e2e script) can call `tick` as often as it likes:
//
//   Waiting  → once a human is seated and nobody has joined for 5–10 s, fill the empty seats with
//              AIs that pass the spending checks. Each AI deposits the buy-in from its own wallet;
//              the deposit and its 24 CHIP are verified on-chain before it counts.
//   Betting  → if an AI is to act, it decides from its OWN hand (read on the TEE with its own auth
//              token) and public table data only, then acts like any player (same rules, timers).
//   Settled  → each AI claims its USDC back to its own wallet.
//
// One set of AIs per network (lib/ai.ts aiConfig, keys from lib/server/netkeys.ts).
// Safety: refuses to sign unless that network's config is enabled and the RPC's genesis matches it.
import "server-only";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { ata, fetchPrices, formatUsdc, MarketHoldemClient, stackPda, tablePda, TableState, TOKENS, Where } from "@market-holdem/sdk";
import { decide, defaultOpts, STYLES } from "@market-holdem/bots/browser";
import { aiConfig, AiProfile, fillDelayFor } from "../ai";
import { endpointsOf, type Net } from "../net";
import { assertNet, keystoreFor } from "./netkeys";
import { AI_STRATEGY } from "./ai-strategy";

type Live = TableState & { where: Where };
export interface AiPlayer {
  profile: AiProfile;
  client: MarketHoldemClient;
}

const playersByNet = new Map<Net, AiPlayer[]>();

export function load(net: Net): AiPlayer[] {
  const have = playersByNet.get(net);
  if (have) return have;
  const keys = keystoreFor("AI", net);
  if (!keys) throw new Error(`AI keystore for ${net} not configured on this server`);
  const players = aiConfig(net).ais.map((profile) => {
    // keys are matched by address, so the public roster carries no internal names
    const kp = Object.values(keys).find((k) => k.publicKey.equals(profile.pubkey));
    if (!kp) throw new Error(`keystore has no key for ${profile.pubkey.toBase58()}`);
    if (!AI_STRATEGY[profile.pubkey.toBase58()]) throw new Error(`no strategy for ${profile.pubkey.toBase58()}`);
    return { profile, client: MarketHoldemClient.fromKeypair(kp, endpointsOf(net)) };
  });
  playersByNet.set(net, players);
  return players;
}

/** Signing gate: AIs must be enabled on `net` and the RPC must really serve `net`. */
export async function assertCluster(net: Net) {
  if (!aiConfig(net).enabled) throw new Error(`AI players are disabled on ${net}`);
  load(net);
  await assertNet(net);
}

const reader = (net: Net) => load(net)[0].client;
const seatedAi = (net: Net, t: TableState) =>
  load(net)
    .map((p) => ({ p, seat: t.seats.slice(0, t.seatCount).findIndex((s) => s.equals(p.profile.pubkey)) }))
    .filter((x) => x.seat >= 0);
const humanSeats = (net: Net, t: TableState) => t.seats.slice(0, t.seatCount).filter((s) => !load(net).some((p) => p.profile.pubkey.equals(s)));

// one tick per table at a time on this instance (on-chain checks catch the rest)
const locks = new Map<string, Promise<unknown>>();
export function exclusive<T>(key: string, f: () => Promise<T>): Promise<T | { status: "busy" }> {
  if (locks.has(key)) return Promise.resolve({ status: "busy" as const });
  const p = f().finally(() => locks.delete(key));
  locks.set(key, p);
  return p;
}

export interface Funds {
  usdc: bigint;
  lamports: number;
}
export async function fundsOf(net: Net, pk: PublicKey): Promise<Funds> {
  const c = reader(net);
  const [usdc, lamports] = await Promise.all([c.usdcBalance(pk).catch(() => 0n), c.base.getBalance(pk, "confirmed")]);
  return { usdc, lamports };
}

/** Why an AI may not take a seat right now, or null if it may. */
export function spendBlock(net: Net, f: Funds, buyIn: bigint): string | null {
  const L = aiConfig(net).limits;
  if (buyIn !== L.stakePerTable) return `buy-in ${formatUsdc(buyIn)} USDC is not the AI stake ${formatUsdc(L.stakePerTable)}`;
  if (f.usdc < L.minUsdc || f.usdc < buyIn) return `insufficient USDC (${formatUsdc(f.usdc)})`;
  if (f.lamports < L.minLamports) return `insufficient SOL (${f.lamports / LAMPORTS_PER_SOL})`;
  return null;
}

/** Practice tables stake nothing: an AI only needs devnet SOL for the transaction fees. */
export function practiceBlock(net: Net, f: Funds): string | null {
  if (net !== "devnet") return "Practice tables are devnet only";
  if (f.lamports < aiConfig(net).limits.minLamports) return `insufficient SOL (${f.lamports / LAMPORTS_PER_SOL})`;
  return null;
}

async function lastActivitySecs(net: Net, table: PublicKey): Promise<number> {
  const [s] = await reader(net).base.getSignaturesForAddress(table, { limit: 1 }, "confirmed");
  return s?.blockTime ?? Math.floor(Date.now() / 1000);
}

/** The AI's deposit, proven from the join transaction and the stack it funded. */
async function verifyDeposit(p: AiPlayer, sig: string, t: Live) {
  const c = p.client;
  let parsed = null;
  for (let i = 0; i < 15 && !parsed; i++) {
    parsed = await c.base.getParsedTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!parsed) await new Promise((r) => setTimeout(r, 1000));
  }
  const tok = (arr: any[] | null | undefined) => BigInt(arr?.find((b) => b.owner === p.profile.pubkey.toBase58() && b.mint === t.tokenMint.toBase58())?.uiTokenAmount.amount ?? "0");
  const paid = parsed ? tok(parsed.meta?.preTokenBalances) - tok(parsed.meta?.postTokenBalances) : -1n;
  const chips = await c.base.getTokenAccountBalance(ata(t.chipMint, stackPda(t.address, p.profile.pubkey)), "confirmed").catch(() => null);
  return { usdcPaid: paid.toString(), chips: chips?.value.uiAmountString ?? null, ok: paid === t.buyIn && chips?.value.uiAmount === 24 };
}

export interface SeatResult {
  ai: string;
  pubkey: string;
  joined: boolean;
  sig?: string;
  reason?: string;
  deposit?: { usdcPaid: string; chips: string | null; ok: boolean };
}

async function fill(net: Net, t: Live): Promise<object> {
  // before launch, AIs never deposit real USDC (lib/net.ts USDC_LIVE)
  if (net === "mainnet" && process.env.NEXT_PUBLIC_USDC_LIVE !== "1") return { status: "closed", reason: "real-money play isn't open yet" };
  const humans = humanSeats(net, t);
  if (!humans.length) return { status: "waiting", reason: "no human seated; AIs only join tables with a human" };
  const vacant = 4 - t.seatCount;
  if (vacant <= 0) return { status: "full" };
  const delay = fillDelayFor(t.tableId);
  const idle = Math.floor(Date.now() / 1000) - (await lastActivitySecs(net, t.address));
  if (idle < delay) return { status: "waiting", fillInSecs: delay - idle, vacant };
  const results: SeatResult[] = [];
  for (const p of load(net)) {
    const cur = await reader(net).fetchTable(t.address, "base");
    if (!cur || cur.phaseName !== "Waiting" || cur.seatCount >= 4) break;
    const base = { ai: p.profile.name, pubkey: p.profile.pubkey.toBase58() };
    if (cur.seats.slice(0, cur.seatCount).some((s) => s.equals(p.profile.pubkey))) {
      results.push({ ...base, joined: false, reason: "already seated" });
      continue;
    }
    const f = await fundsOf(net, p.profile.pubkey);
    const block = cur.kind === "demo" ? practiceBlock(net, f) : spendBlock(net, f, cur.buyIn);
    if (block) {
      results.push({ ...base, joined: false, reason: block });
      continue;
    }
    try {
      const sig = await p.client.sendBase([await p.client.joinTableIx(t.address, cur)]);
      const deposit = cur.kind === "demo" ? undefined : await verifyDeposit(p, sig, cur);
      results.push({ ...base, joined: true, sig, deposit });
    } catch (e: any) {
      results.push({ ...base, joined: false, reason: `join failed: ${String(e?.message ?? e).slice(0, 160)}` });
    }
  }
  const after = await reader(net).fetchTable(t.address, "base");
  return { status: "filled", seats: results, seatCount: after?.seatCount ?? null };
}

async function act(net: Net, t: Live): Promise<object> {
  const me = seatedAi(net, t).find((x) => x.seat === t.toAct);
  if (!me) return { status: "not-ai-turn", toAct: t.toAct };
  const { p, seat } = me;
  // own hand only: the hand permission lists just this AI, so this read fails for anyone else's hand
  const hand = await p.client.fetchHand(t.address, p.profile.pubkey, "tee");
  if (!hand?.dealt) return { status: "hand-not-readable" };
  const prices = await fetchPrices(await p.client.tee());
  const live = TOKENS.map((_, i) => (prices[i]?.raw && prices[i]!.raw > 0n ? prices[i]!.raw : t.startPrices[i]));
  const d = decide(t, seat, hand.tokens, live, { ...defaultOpts(), ...STYLES[AI_STRATEGY[p.profile.pubkey.toBase58()]] });
  await new Promise((r) => setTimeout(r, 600 + Math.random() * 900)); // think time, well inside the turn
  const fresh = await p.client.fetchTable(t.address, "tee");
  if (!fresh || fresh.phaseName !== "Betting" || fresh.toAct !== seat || fresh.actionCount !== t.actionCount) return { status: "turn-moved-on" };
  const sig = await p.client.act(t.tableId, d.action, undefined, fresh);
  console.info(`[ai] ${p.profile.id} table ${t.tableId} ${d.action}${d.bluff ? " (bluff)" : ""}: ${d.reason}`);
  return { status: "acted", ai: p.profile.name, seat, action: d.action, sig };
}

async function claim(net: Net, t: Live): Promise<object> {
  const out: object[] = [];
  for (const { p, seat } of seatedAi(net, t)) {
    try {
      const sig = await p.client.claimUsdc(t.tableId, seat);
      out.push({ ai: p.profile.name, seat, sig, claimed: !!sig });
    } catch (e: any) {
      out.push({ ai: p.profile.name, seat, error: String(e?.message ?? e).slice(0, 160) });
    }
  }
  return { status: "claimed", seats: out };
}

/** Do whatever the AIs should do at this table now. Safe to call repeatedly. */
export async function tick(net: Net, tableId: bigint): Promise<object> {
  await assertCluster(net);
  const t = await reader(net).fetchTable(tablePda(tableId));
  if (!t) return { status: "missing" };
  // USDC tables, plus free Practice tables on devnet
  const practice = t.kind === "demo" && net === "devnet";
  if (t.kind !== "usdc" && !practice) return { status: "ignored", reason: "AI players only sit at USDC and Practice tables" };
  if (practice && t.phaseName === "Settled") return { status: "done" };
  const key = `${net}:${tableId}`;
  if (t.where === "base" && t.phaseName === "Waiting") return exclusive(`${key}:fill`, () => fill(net, t));
  if (t.where === "tee" && t.phaseName === "Betting") return exclusive(`${key}:act:${t.actionCount}`, () => act(net, t));
  if (t.where === "base" && t.phaseName === "Settled") {
    if (!seatedAi(net, t).length) return { status: "no-ai" };
    const c = await reader(net).fetchPayout(t.address);
    if (!c || c.where !== "base" || !c.paid) return { status: "awaiting-payout" };
    if (seatedAi(net, t).every(({ seat }) => c.claimed & (1 << seat))) return { status: "done" };
    return exclusive(`${key}:claim`, () => claim(net, t));
  }
  return { status: "nothing-to-do", phase: t.phaseName, where: t.where };
}

/** Public profile + live on-chain balances + recent transactions for each AI and the treasury. */
export async function profiles(net: Net) {
  const AI = aiConfig(net);
  const c = reader(net);
  const row = async (pk: PublicKey) => {
    const [f, sigs] = await Promise.all([fundsOf(net, pk), c.base.getSignaturesForAddress(pk, { limit: 10 }, "confirmed").catch(() => [])]);
    return {
      usdc: formatUsdc(f.usdc),
      sol: f.lamports / LAMPORTS_PER_SOL,
      canPlay: spendBlock(net, f, AI.limits.stakePerTable) === null,
      history: sigs.map((s) => ({ sig: s.signature, at: s.blockTime, ok: !s.err })),
    };
  };
  return {
    cluster: AI.cluster,
    enabled: AI.enabled,
    treasury: AI.treasury ? { pubkey: AI.treasury.toBase58(), ...(await row(AI.treasury)) } : null,
    ais: await Promise.all(
      AI.ais.map(async (a) => ({ id: a.id, name: a.name, username: a.username, pubkey: a.pubkey.toBase58(), ...(await row(a.pubkey)) })),
    ),
    limits: Object.fromEntries(Object.entries(AI.limits).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])),
  };
}
