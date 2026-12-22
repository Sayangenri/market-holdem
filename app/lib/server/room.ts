// The poker room: every table on one network that a player can join or watch, and (USDC only) the
// AI-hosted tables kept open so the lobby always has games to join.
//
//   list(net)  waiting tables (owned by the program on base) + tables in play (delegated to the TEE,
//              read live there), with each seat's display name. Cached a few seconds.
//   keep(net)  if fewer than `hostTables` AI-hosted USDC tables are waiting, one more AI opens one
//              (its own 0.5 USDC, same spending checks as joining). AI-hosted tables nobody joined for
//              `hostIdleSecs` are cancelled: every buy-in is refunded by the program. AIs still only
//              fill seats once a human sits down (server/ai.ts `fill`).
import "server-only";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { decodeTable, DEFAULT_USDC_BUY_IN, MarketHoldemClient, tablePda, TableState } from "@market-holdem/sdk";
import { IDL } from "@market-holdem/sdk/src/idl/idl";
import { aiConfig, aiOf } from "../ai";
import { endpointsOf, type Net, PRACTICE_NET, USDC_NET } from "../net";
import { assertCluster, exclusive, fundsOf, load, practiceBlock, spendBlock } from "./ai";

export interface RoomSeat {
  pubkey: string;
  name: string | null;
  ai: boolean;
}
export interface RoomTable {
  tableId: string;
  kind: TableState["kind"];
  buyIn: string;
  marketSecs: number;
  createdAt: number;
  host: string;
  phase: TableState["phaseName"];
  where: "base" | "tee";
  seatCount: number;
  seats: RoomSeat[];
  aiHosted: boolean;
}

// Mainnet's free endpoints refuse these scans from browsers; the server reads Solana directly.
const scanRpc = (net: Net) => (net === "mainnet" ? (process.env.MAINNET_BASE_RPC ?? "https://api.mainnet-beta.solana.com") : endpointsOf(net).baseRpc);
const readers = new Map<Net, MarketHoldemClient>();
const reader = (net: Net) => {
  let c = readers.get(net);
  if (!c) readers.set(net, (c = MarketHoldemClient.fromKeypair(Keypair.generate(), endpointsOf(net))));
  return c;
};
const disc = () => Buffer.from((IDL as any).accounts.find((a: any) => a.name === "Table").discriminator).toString("base64");

/** In-play tables older than this are left out (a stuck game, not a running one). */
const PLAYING_MAX_AGE = 2 * 3600;
const WAITING_MAX_AGE = 30 * 60;

async function scan(net: Net): Promise<TableState[]> {
  const c = reader(net);
  const conn = new Connection(scanRpc(net), "confirmed");
  const now = Math.floor(Date.now() / 1000);
  const [base, delegatedRaw] = await Promise.all([
    c.listBaseTables(conn),
    conn
      .getProgramAccounts(DELEGATION_PROGRAM_ID, { commitment: "confirmed", filters: [{ memcmp: { offset: 0, bytes: disc(), encoding: "base64" } as any }] })
      .catch(() => []),
  ]);
  // other programs' "Table" accounts share the discriminator: keep only addresses ours derives
  const frozen = delegatedRaw.flatMap((a) => {
    try {
      const t = decodeTable(c.coder, a.pubkey, a.account.data);
      return tablePda(t.tableId).equals(a.pubkey) && now - t.createdAt < PLAYING_MAX_AGE ? [t] : [];
    } catch {
      return [];
    }
  });
  const tee = c.teeAuth.public_();
  const playing: TableState[] = [];
  for (let i = 0; i < frozen.length; i += 100) {
    const chunk = frozen.slice(i, i + 100);
    const infos = await tee.getMultipleAccountsInfo(chunk.map((t) => t.address), "confirmed").catch(() => chunk.map(() => null));
    chunk.forEach((t, j) => {
      try {
        playing.push(Object.assign(infos[j] ? decodeTable(c.coder, t.address, infos[j]!.data) : t, { where: "tee" as const }));
      } catch {
        /* skip */
      }
    });
  }
  // waiting tables nobody touched for half an hour are abandoned, not open (AI-hosted ones are cancelled sooner)
  const waiting = base.filter((t) => t.phaseName === "Waiting" && now - t.createdAt < WAITING_MAX_AGE).map((t) => Object.assign(t, { where: "base" as const }));
  return [...waiting, ...playing.filter((t) => t.phaseName !== "Settled" && t.phaseName !== "Cancelled")];
}

const view = (t: TableState & { where?: "base" | "tee" }): RoomTable => {
  const seats = t.seats.slice(0, t.seatCount).map((p) => {
    const ai = aiOf(p);
    return { pubkey: p.toBase58(), name: ai?.name ?? null, ai: !!ai };
  });
  return {
    tableId: t.tableId.toString(),
    kind: t.kind,
    buyIn: t.buyIn.toString(),
    marketSecs: t.marketSecs,
    createdAt: t.createdAt,
    host: t.host.toBase58(),
    phase: t.phaseName,
    where: t.where ?? "base",
    seatCount: t.seatCount,
    seats,
    aiHosted: !!aiOf(t.host),
  };
};

const cache = new Map<Net, { at: number; p: Promise<TableState[]> }>();
function tables(net: Net, maxAgeMs = 4000) {
  const hit = cache.get(net);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.p;
  const p = scan(net);
  cache.set(net, { at: Date.now(), p });
  p.catch(() => cache.delete(net));
  return p;
}

export async function list(net: Net): Promise<RoomTable[]> {
  const ts = await tables(net);
  return ts.map(view).sort((a, b) => Number(b.phase === "Waiting") - Number(a.phase === "Waiting") || b.createdAt - a.createdAt);
}

const isHuman = (p: PublicKey) => !aiOf(p);
const lastKeep = new Map<Net, number>();

/**
 * Open or close AI-hosted tables: free Practice tables on devnet, USDC tables on the USDC network
 * (mainnet: off unless hostTables is raised). At most one change per call; safe to call often.
 */
export async function keep(net: Net): Promise<object> {
  const cfg = aiConfig(net);
  const kind = net === PRACTICE_NET ? ("demo" as const) : ("usdc" as const);
  if ((kind === "usdc" && net !== USDC_NET) || !cfg.enabled || cfg.limits.hostTables <= 0) return { status: "off" };
  if (net === "mainnet" && process.env.NEXT_PUBLIC_USDC_LIVE !== "1") return { status: "closed" };
  const since = Date.now() - (lastKeep.get(net) ?? 0);
  if (since < 15_000) return { status: "recent" };
  lastKeep.set(net, Date.now());
  return exclusive(`${net}:keep`, async () => {
    await assertCluster(net);
    const ts = await tables(net, 0);
    const now = Math.floor(Date.now() / 1000);
    const hosted = ts.filter((t) => t.kind === kind && t.phaseName === "Waiting" && aiOf(t.host) && !t.seats.slice(0, t.seatCount).some(isHuman));
    const players = load(net);

    // an AI-hosted table nobody joined in time: its host cancels it, the program refunds every seat
    const stale = hosted.find((t) => now - t.createdAt > cfg.limits.hostIdleSecs);
    if (stale) {
      const host = players.find((p) => p.profile.pubkey.equals(stale.host));
      if (!host) return { status: "stale-without-key", tableId: stale.tableId.toString() };
      const sig = await host.client.cancelTable(stale.tableId);
      cache.delete(net);
      return { status: "cancelled", ai: host.profile.name, tableId: stale.tableId.toString(), sig };
    }

    if (hosted.length >= cfg.limits.hostTables) return { status: "enough", hosted: hosted.length };
    // the next AI that isn't already hosting a waiting table and passes the spending checks
    for (const p of players) {
      if (hosted.some((t) => t.host.equals(p.profile.pubkey))) continue;
      const f = await fundsOf(net, p.profile.pubkey);
      if (kind === "demo" ? practiceBlock(net, f) : spendBlock(net, f, DEFAULT_USDC_BUY_IN)) continue;
      // one table per hand length, so there is always a 1, 3 and 5 minute game to pick from
      const lengths = [60, 180, 300];
      const marketSecs = lengths.find((s) => !hosted.some((t) => t.marketSecs === s)) ?? lengths[hosted.length % 3];
      const { tableId, sig } =
        kind === "demo" ? await p.client.createDemoTable(marketSecs) : await p.client.createTokenTable(DEFAULT_USDC_BUY_IN, marketSecs);
      cache.delete(net);
      console.info(`[room] ${p.profile.id} opened ${net} table ${tableId}`);
      return { status: "opened", ai: p.profile.name, tableId: tableId.toString(), sig };
    }
    return { status: "no-ai-available", hosted: hosted.length };
  });
}

