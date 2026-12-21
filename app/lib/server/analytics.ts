// Analytics, read live from the chain. Nothing here is estimated or stored: every number comes from
// the program's accounts (Table, TokenPayout, Config) on the base layer, plus the live state of
// tables currently delegated to the TEE validator. Cached for a minute per server instance.
import "server-only";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { configPda, decodeTable, decodeTokenPayout, endpointsFor, MarketHoldemClient, PROGRAM_ID, TableState, tablePda, TokenPayoutState, TOKENS } from "@market-holdem/sdk";
import { IDL } from "@market-holdem/sdk/src/idl/idl";

export type Network = "devnet" | "mainnet";
/** Public Solana mainnet RPC: used only to check whether the program exists there. */
const MAINNET_RPC = "https://api.mainnet-beta.solana.com";
const HOUR = 3600;
const DAY_COUNT = 14;

const disc = (name: string) => Buffer.from((IDL as any).accounts.find((a: any) => a.name === name).discriminator).toString("base64");
const usdc = (x: bigint) => Number(x) / 1e6;
const bit = (mask: number, i: number) => (mask & (1 << i)) !== 0;
const seatsOf = (mask: number) => [0, 1, 2, 3].filter((i) => bit(mask, i));
const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);

export interface RecentGame {
  id: string;
  address: string;
  kind: "usdc" | "demo" | "sol";
  at: number;
  tokens: string[];
  players: number;
  pot: number; // USDC for usdc tables, units (u) otherwise
  winners: { wallet: string; amount: number | null }[];
  status: "Paid out" | "Refunded" | "Cancelled" | "Open" | "Not started" | "Live" | "Stuck" | "Awaiting payout";
}

export interface Analytics {
  network: Network;
  deployed: boolean;
  readAt: number;
  note?: string;
  money?: {
    volume: number;
    paidToWinners: number;
    revenue: number;
    feeBps: number;
    claimed: number;
    unclaimed: number;
    refunded: number;
    averagePot: number;
    biggestPot: number;
  };
  /** The house fee on USDC pots: what the program took (TokenPayout.rake), and what reached the treasury. */
  revenue?: {
    feeBps: number;
    total: number;
    collected: number;
    pending: number;
    feeGames: number;
    perGame: number;
    potsTaxed: number;
    treasury: string | null;
    treasuryBalance: number | null;
    sinceFee: { games: number; volume: number };
    recent: { id: string; address: string; at: number; pot: number; fee: number; collected: boolean }[];
  };
  games?: { usdc: number; practice: number; sol: number; voided: number };
  players?: { total: number; returning: number; thisWeek: number };
  now?: { live: number; open: number; stuck: number };
  outcomes?: { label: string; count: number }[];
  byDay?: { day: string; volume: number; usdc: number; practice: number; revenue: number }[];
  tokens?: { symbol: string; hands: number; avgChangePct: number | null }[];
  magicblock?: { moves: number; crankTicks: number; vrfDeals: number; erGames: number };
  leaderboard?: { wallet: string; games: number; wins: number; net: number }[];
  protocol?: { program: string; feeBps: number; buyIn: number; paused: boolean; admin: string; validator: string; tokenMint: string };
  recent?: RecentGame[];
}

const cache = new Map<Network, { at: number; data: Analytics }>();

export async function analytics(network: Network): Promise<Analytics> {
  const hit = cache.get(network);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const data = network === "mainnet" ? await mainnet() : await devnet();
  cache.set(network, { at: Date.now(), data });
  return data;
}

function notLive(info: { executable: boolean } | null | undefined): Analytics {
  return {
    network: "mainnet",
    deployed: !!info?.executable,
    readAt: Date.now(),
    note:
      info === undefined
        ? "Couldn't reach mainnet right now."
        : info?.executable
          ? "The program is deployed on mainnet; game analytics appear here once mainnet play is switched on."
          : "Market Hold'em isn't deployed on mainnet yet. Real-money play launches after the devnet phase.",
  };
}

async function mainnet(): Promise<Analytics> {
  const conn = new Connection(MAINNET_RPC, "confirmed");
  const [info, config] = await Promise.all([conn.getAccountInfo(PROGRAM_ID).catch(() => undefined), conn.getAccountInfo(configPda()).catch(() => null)]);
  // deployed and configured: read it exactly like devnet, from mainnet
  if (info?.executable && config) {
    const data = await read("mainnet");
    return { ...data, note: "Live on mainnet: real USDC, 3% house fee. Trial games played by the team and its AI players." };
  }
  return notLive(info);
}

async function devnet(): Promise<Analytics> {
  return read("devnet");
}

async function read(network: Network): Promise<Analytics> {
  const c = MarketHoldemClient.fromKeypair(
    Keypair.generate(),
    network === "mainnet" ? { ...endpointsFor("mainnet"), baseRpc: process.env.MAINNET_BASE_RPC || MAINNET_RPC } : endpointsFor("devnet"),
  );
  const now = Math.floor(Date.now() / 1000);

  const [baseTables, delegatedRaw, payoutAccs, cfg] = await Promise.all([
    c.listBaseTables(),
    // a heavy scan on mainnet; public RPCs may refuse it, then in-play tables just don't show
    c.base
      .getProgramAccounts(DELEGATION_PROGRAM_ID, {
        commitment: "confirmed",
        filters: [{ memcmp: { offset: 0, bytes: disc("Table"), encoding: "base64" } as any }],
      })
      .catch(() => []),
    c.base.getProgramAccounts(PROGRAM_ID, {
      commitment: "confirmed",
      filters: [{ memcmp: { offset: 0, bytes: disc("TokenPayout"), encoding: "base64" } as any }],
    }),
    c.fetchConfig(true),
  ]);

  // Tables delegated to the TEE: their base copy is frozen at delegation, so read the live state there.
  // Other programs' "Table" accounts share the discriminator: keep only addresses our program derives.
  const delegatedBase = delegatedRaw.flatMap((a) => {
    try {
      const t = decodeTable(c.coder, a.pubkey, a.account.data);
      return tablePda(t.tableId).equals(a.pubkey) ? [t] : [];
    } catch {
      return [];
    }
  });
  const tee = c.teeAuth.public_();
  const delegated: TableState[] = [];
  for (let i = 0; i < delegatedBase.length; i += 100) {
    const chunk = delegatedBase.slice(i, i + 100);
    const infos = await tee.getMultipleAccountsInfo(chunk.map((t) => t.address), "confirmed").catch(() => chunk.map(() => null));
    chunk.forEach((t, j) => {
      const info = infos[j];
      try {
        delegated.push(info ? decodeTable(c.coder, t.address, info.data) : t);
      } catch {
        delegated.push(t);
      }
    });
  }

  const payouts = payoutAccs.flatMap((a) => {
    try {
      return [decodeTokenPayout(c.coder, a.pubkey, a.account.data)];
    } catch {
      return [];
    }
  });
  const payoutByTable = new Map<string, TokenPayoutState>(payouts.map((p) => [p.table.toBase58(), p]));

  // ---- table outcomes
  const settled = baseTables.filter((t) => t.phaseName === "Settled");
  const played = settled.filter((t) => !t.voided);
  const voided = settled.filter((t) => t.voided);
  const cancelled = baseTables.filter((t) => t.phaseName === "Cancelled");
  const openBase = baseTables.filter((t) => t.phaseName === "Waiting");
  const age = (t: TableState) => now - (t.startedAt || t.createdAt);
  const inPlay = delegated.filter((t) => t.phaseName !== "Settled" && t.phaseName !== "Cancelled");
  const live = inPlay.filter((t) => age(t) < HOUR);
  const stuck = inPlay.filter((t) => age(t) >= HOUR);
  const awaiting = delegated.filter((t) => t.phaseName === "Settled");
  const open = openBase.filter((t) => now - t.createdAt < 10 * 60);
  const openExpired = openBase.length - open.length;

  // ---- money (USDC tables, from their payout records)
  const playedPayouts = payouts.filter((p) => p.settled && !p.voided);
  const volume = playedPayouts.reduce((s, p) => s + usdc(p.buyIn) * p.seats.filter((k) => !k.equals(PublicKey.default)).length, 0);
  const pots = playedPayouts.map((p) => usdc(p.pot - p.rake));
  const revenue = playedPayouts.reduce((s, p) => s + usdc(p.rake), 0);
  let claimed = 0;
  let unclaimed = 0;
  for (const p of payouts.filter((p) => p.settled)) {
    p.amounts.forEach((a, i) => (bit(p.claimed, i) ? (claimed += usdc(a)) : (unclaimed += usdc(a))));
  }
  // ---- house revenue: the fee each paid-out pot carried, and whether it was collected (claimed bit 4)
  const tableAt = new Map<string, number>([...baseTables, ...delegated].map((t) => [t.address.toBase58(), t.createdAt]));
  const feePayouts = playedPayouts.filter((p) => p.paid && p.rake > 0n);
  const collectedFee = feePayouts.filter((p) => bit(p.claimed, 4)).reduce((s, p) => s + usdc(p.rake), 0);
  const withFee = playedPayouts.filter((p) => p.rakeBps > 0);
  const hasTreasury = !cfg.treasury.equals(PublicKey.default);
  const treasuryBalance = hasTreasury ? await c.usdcBalance(cfg.treasury).then(usdc).catch(() => null) : null;
  const revenueBlock = {
    feeBps: cfg.rakeBps,
    total: revenue,
    collected: collectedFee,
    pending: revenue - collectedFee,
    feeGames: feePayouts.length,
    perGame: feePayouts.length ? revenue / feePayouts.length : 0,
    potsTaxed: feePayouts.reduce((s, p) => s + usdc(p.pot), 0),
    treasury: hasTreasury ? cfg.treasury.toBase58() : null,
    treasuryBalance,
    sinceFee: { games: withFee.length, volume: withFee.reduce((s, p) => s + usdc(p.buyIn) * p.seats.filter((k) => !k.equals(PublicKey.default)).length, 0) },
    recent: feePayouts
      .map((p) => {
        const addr = p.table.toBase58();
        const t = [...baseTables, ...delegated].find((x) => x.address.equals(p.table));
        return { id: t ? t.tableId.toString() : addr, address: addr, at: tableAt.get(addr) ?? 0, pot: usdc(p.pot), fee: usdc(p.rake), collected: bit(p.claimed, 4) };
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, 8),
  };
  const refunded = payouts.filter((p) => p.settled && p.voided).reduce((s, p) => s + p.amounts.reduce((a, b) => a + usdc(b), 0), 0);

  // ---- players: every USDC seat and every practice host (practice bots are throwaway keys)
  const seen = new Map<string, { games: number; last: number }>();
  const note = (w: PublicKey, at: number) => {
    if (w.equals(PublicKey.default)) return;
    const k = w.toBase58();
    const e = seen.get(k) ?? { games: 0, last: 0 };
    e.games++;
    e.last = Math.max(e.last, at);
    seen.set(k, e);
  };
  for (const t of played) {
    if (t.kind === "demo" || t.kind === "sol") note(t.host, t.createdAt);
    else t.seats.forEach((s) => note(s, t.createdAt));
  }

  // ---- by day (last 14 days, UTC)
  const days = Array.from({ length: DAY_COUNT }, (_, i) => day(now - (DAY_COUNT - 1 - i) * 86_400));
  const byDay = days.map((d) => ({ day: d, volume: 0, usdc: 0, practice: 0, revenue: 0 }));
  for (const p of feePayouts) {
    const row = byDay.find((r) => r.day === day(tableAt.get(p.table.toBase58()) ?? 0));
    if (row) row.revenue += usdc(p.rake);
  }
  for (const t of played) {
    const row = byDay.find((r) => r.day === day(t.createdAt));
    if (!row) continue;
    if (t.kind === "usdc") {
      row.usdc++;
      row.volume += usdc(t.buyIn) * t.seatCount;
    } else row.practice++;
  }

  // ---- tokens dealt and how they moved during hands
  const tok = TOKENS.map((t) => ({ symbol: t.symbol, hands: 0, sum: 0, n: 0 }));
  for (const t of played) {
    TOKENS.forEach((_, i) => {
      if (!bit(t.dealtMask, i)) return;
      tok[i].hands++;
      const s = t.startPrices[i];
      const e = t.endPrices[i];
      if (s > 0n && e > 0n) {
        tok[i].sum += (Number(e - s) / Number(s)) * 100;
        tok[i].n++;
      }
    });
  }

  // ---- leaderboard (USDC): net result per wallet from the payout records
  const lb = new Map<string, { games: number; wins: number; net: number }>();
  for (const p of playedPayouts) {
    p.seats.forEach((w, i) => {
      if (w.equals(PublicKey.default)) return;
      const k = w.toBase58();
      const e = lb.get(k) ?? { games: 0, wins: 0, net: 0 };
      e.games++;
      if (bit(p.winners, i)) e.wins++;
      e.net += usdc(p.amounts[i]) - usdc(p.buyIn);
      lb.set(k, e);
    });
  }

  // ---- recent games
  const status = (t: TableState): RecentGame["status"] =>
    t.phaseName === "Settled"
      ? t.voided
        ? "Refunded"
        : "Paid out"
      : t.phaseName === "Cancelled"
        ? "Cancelled"
        : now - t.createdAt < 10 * 60
          ? "Open"
          : "Not started";
  const recent: RecentGame[] = [
    ...baseTables.map((t) => ({ t, s: status(t) })),
    ...live.map((t) => ({ t, s: "Live" as const })),
    ...awaiting.map((t) => ({ t, s: "Awaiting payout" as const })),
  ]
    .sort((a, b) => b.t.createdAt - a.t.createdAt)
    .slice(0, 15)
    .map(({ t, s }) => {
      const p = payoutByTable.get(t.address.toBase58());
      const isUsdc = t.kind === "usdc";
      return {
        id: t.tableId.toString(),
        address: t.address.toBase58(),
        kind: t.kind,
        at: t.createdAt,
        tokens: TOKENS.filter((_, i) => bit(t.dealtMask, i)).map((k) => k.symbol),
        players: t.seatCount,
        pot: isUsdc ? usdc(p?.pot ?? t.pot) : Number(t.pot) / Number(t.unit || 1n),
        winners:
          s === "Paid out"
            ? seatsOf(t.winners).map((i) => ({ wallet: t.seats[i].toBase58(), amount: isUsdc && p ? usdc(p.amounts[i]) : null }))
            : [],
        status: s,
      };
    });

  return {
    network,
    deployed: true,
    readAt: Date.now(),
    money: {
      volume,
      paidToWinners: pots.reduce((a, b) => a + b, 0),
      revenue,
      feeBps: cfg.rakeBps,
      claimed,
      unclaimed,
      refunded,
      averagePot: pots.length ? pots.reduce((a, b) => a + b, 0) / pots.length : 0,
      biggestPot: pots.length ? Math.max(...pots) : 0,
    },
    revenue: revenueBlock,
    games: {
      usdc: played.filter((t) => t.kind === "usdc").length,
      practice: played.filter((t) => t.kind === "demo").length,
      sol: played.filter((t) => t.kind === "sol").length,
      voided: voided.length,
    },
    players: {
      total: seen.size,
      returning: [...seen.values()].filter((e) => e.games > 1).length,
      thisWeek: [...seen.values()].filter((e) => now - e.last < 7 * 86_400).length,
    },
    now: { live: live.length, open: open.length, stuck: stuck.length },
    outcomes: [
      { label: "Paid out", count: played.length },
      { label: "Live", count: live.length },
      { label: "Awaiting payout", count: awaiting.length },
      { label: "Open", count: open.length },
      { label: "Cancelled / never started", count: cancelled.length + openExpired },
      { label: "Refunded (voided)", count: voided.length },
      { label: "Stuck, refundable", count: stuck.length },
    ],
    byDay,
    tokens: tok
      .map((t) => ({ symbol: t.symbol, hands: t.hands, avgChangePct: t.n ? t.sum / t.n : null }))
      .sort((a, b) => b.hands - a.hands),
    magicblock: {
      moves: played.reduce((s, t) => s + t.actionCount, 0),
      crankTicks: played.reduce((s, t) => s + Number(t.ticks), 0),
      vrfDeals: played.filter((t) => t.dealt).length,
      erGames: played.length,
    },
    leaderboard: [...lb.entries()]
      .map(([wallet, e]) => ({ wallet, ...e }))
      .sort((a, b) => b.net - a.net || b.wins - a.wins)
      .slice(0, 10),
    protocol: {
      program: PROGRAM_ID.toBase58(),
      feeBps: cfg.rakeBps,
      buyIn: usdc(cfg.minTokenBuyIn),
      paused: cfg.paused,
      admin: cfg.admin.toBase58(),
      validator: cfg.validator.toBase58(),
      tokenMint: cfg.tokenMint.toBase58(),
    },
    recent,
  };
}
