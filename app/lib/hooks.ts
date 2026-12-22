"use client";
import { endpointsOf, type Net } from "./net";
import { useEffect, useRef, useState } from "react";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  advance,
  fetchPrices,
  FeedPrice,
  HandState,
  MarketHoldemClient,
  tablePda,
  TableState,
  TOKENS,
  Where,
} from "@market-holdem/sdk";
import { Bot, Style, STYLES } from "@market-holdem/bots/browser";
import { helpers } from "./storage";
import { BOT_NAMES } from "./format";

export const BOT_STYLES: Style[] = ["aggressive", "conservative", "bluffing"];

export type LiveTable = TableState & { where: Where };

/** Poll the table wherever it lives (base while waiting/settled, the TEE in between). */
export function useTable(client: MarketHoldemClient, tableId: bigint | null, ms = 600) {
  const [table, setTable] = useState<LiveTable | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (tableId === null) return;
    let stop = false;
    const tick = async () => {
      while (!stop) {
        try {
          const t = await client.fetchTable(tablePda(tableId));
          if (stop) break;
          setMissing(!t);
          if (t) setTable(t);
        } catch {
          /* transient RPC errors: keep polling */
        }
        await new Promise((r) => setTimeout(r, ms));
      }
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [client, tableId, ms]);
  return { table, missing };
}

/** ER slot clock: samples the TEE slot and interpolates, so turn timers count down smoothly. */
export function useErClock(conn: Connection) {
  const sample = useRef<{ slot: number; at: number; msPerSlot: number } | null>(null);
  const [, force] = useState(0);
  useEffect(() => {
    let stop = false;
    const run = async () => {
      while (!stop) {
        try {
          const slot = await conn.getSlot("confirmed");
          const at = Date.now();
          const prev = sample.current;
          let msPerSlot = prev?.msPerSlot ?? 10;
          if (prev && slot > prev.slot) msPerSlot = 0.7 * msPerSlot + 0.3 * ((at - prev.at) / (slot - prev.slot));
          sample.current = { slot, at, msPerSlot };
          force((x) => x + 1);
        } catch {
          /* ignore */
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [conn]);
  return {
    now(): number | null {
      const s = sample.current;
      return s ? s.slot + (Date.now() - s.at) / s.msPerSlot : null;
    },
    msPerSlot: () => sample.current?.msPerSlot ?? 10,
  };
}

export interface PricePoint {
  t: number;
  raw: bigint;
}

/** Live prices from the TEE (the same oracle accounts the program scores) + rolling history. */
export function usePrices(conn: Connection, ms = 1000) {
  const [prices, setPrices] = useState<(FeedPrice | null)[]>([]);
  const history = useRef<PricePoint[][]>(TOKENS.map(() => []));
  useEffect(() => {
    let stop = false;
    const run = async () => {
      while (!stop) {
        try {
          const p = await fetchPrices(conn);
          if (stop) break;
          const now = Date.now();
          p.forEach((x, i) => {
            if (!x) return;
            const h = history.current[i];
            if (!h.length || h[h.length - 1].raw !== x.raw || now - h[h.length - 1].t > 5000) h.push({ t: now, raw: x.raw });
            if (h.length > 1200) h.splice(0, h.length - 1200);
          });
          setPrices(p);
        } catch {
          /* ignore */
        }
        await new Promise((r) => setTimeout(r, ms));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [conn, ms]);
  return { prices, history: history.current };
}

/** My private hand: read on the TEE with my auth token while in play, from base once revealed. */
export function useMyHand(client: MarketHoldemClient | null, table: LiveTable | null, authed: boolean) {
  const [hand, setHand] = useState<HandState | null>(null);
  const seated = !!client && !!table && table.seats.slice(0, table.seatCount).some((s) => s.equals(client.me));
  const key = table?.address.toBase58();
  const where = table?.where;
  const dealt = table?.dealt;
  useEffect(() => {
    if (!client || !table || !seated) return;
    if (!dealt) return;
    if (where === "tee" && !authed) return;
    if (hand?.dealt && where === "tee") return;
    let stop = false;
    const run = async () => {
      for (let i = 0; i < 30 && !stop; i++) {
        const h = await client.fetchHand(table.address, client.me, where).catch(() => null);
        if (h?.dealt) {
          setHand(h);
          return;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, seated, dealt, where, authed]);
  return hand;
}

/** Every seat's hand, readable by anyone once revealed on base after showdown. */
export function useRevealedHands(client: MarketHoldemClient, table: LiveTable | null) {
  const [hands, setHands] = useState<(HandState | null)[] | null>(null);
  const settled = table?.where === "base" && table.phaseName === "Settled";
  useEffect(() => {
    if (!table || !settled || hands) return;
    void Promise.all(table.seats.map((p) => client.fetchHand(table.address, p, "base").catch(() => null))).then(setHands);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, table?.address.toBase58()]);
  return hands;
}

export interface HelperStep {
  step: string;
  sig?: string;
  at: number;
  layer: "base" | "tee";
}

/**
 * Runs this browser's helpers for a table: the dealer (permissionless steps via `advance`) and
 * any bots the player funded. After the game every helper key sweeps its SOL back to the owner.
 */
export function useHelpers(owner: PublicKey | null, tableId: bigint | null, net: Net) {
  const [steps, setSteps] = useState<HelperStep[]>([]);
  const [botKeys, setBotKeys] = useState<string[]>([]);
  const [status, setStatus] = useState<"none" | "running" | "sweeping" | "done">("none");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!owner || tableId === null) return;
    const h = helpers.load(net, tableId);
    if (!h || !h.owner.equals(owner)) return;
    setBotKeys(h.bots.map((b) => b.publicKey.toBase58()));
    if (h.swept) {
      setStatus("done");
      return;
    }
    setStatus("running");
    let stop = false;
    const dealer = MarketHoldemClient.fromKeypair(h.dealer, endpointsOf(net));
    const bots = h.bots.map(
      (kp, i) =>
        new Bot(kp, {
          // one of each: aggressive, conservative, bluffing
          name: `${BOT_NAMES[i % BOT_NAMES.length]} (${BOT_STYLES[i % BOT_STYLES.length]})`,
          strategy: STYLES[BOT_STYLES[i % BOT_STYLES.length]],
          useSession: false,
          thinkMs: [900, 2600],
          log: (bot, msg) => console.debug(`[bot ${bot}] ${msg}`),
        }, endpointsOf(net)),
    );
    const record = (s: HelperStep) => setSteps((prev) => [...prev, s]);

    const joinBots = async () => {
      for (const b of bots) {
        while (!stop) {
          const t = await dealer.fetchTable(tablePda(tableId)).catch(() => null);
          if (!t || t.where !== "base" || t.phaseName !== "Waiting") break;
          if (t.seats.slice(0, t.seatCount).some((s) => s.equals(b.pubkey))) break;
          if (t.seatCount >= 4) break;
          try {
            if (t.kind === "usdc") break; // bots never hold USDC
            const sig = await b.client.joinTable(tableId);
            record({ step: `${b.name} joined`, sig, at: Date.now(), layer: "base" });
            break;
          } catch (e) {
            console.debug("bot join retry", e);
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
      }
    };

    const sweep = async () => {
      setStatus("sweeping");
      for (const kp of [h.dealer, ...h.bots]) {
        const c = MarketHoldemClient.fromKeypair(kp, endpointsOf(net));
        for (let i = 0; i < 3; i++) {
          try {
            const bal = await c.base.getBalance(kp.publicKey, "confirmed");
            if (bal <= 5000) break;
            await c.sendBase([SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: h.refundTo, lamports: bal - 5000 })]);
            break;
          } catch (e) {
            console.debug("sweep retry", e);
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
      }
      helpers.markSwept(net, tableId);
      setStatus("done");
    };

    const drive = async () => {
      await joinBots();
      const playing = bots.map((b) => b.play(tableId, { timeoutMs: 60 * 60_000 }).catch((e) => console.debug(e)));
      while (!stop) {
        try {
          const r = await advance(dealer, tableId, { claimAfterMs: 20_000 });
          if (r.step === "done") break;
          if (r.step !== "wait") {
            const layer = r.step === "start" || r.step === "claim_payout" ? "base" : "tee"; // pay_chips, void: tee
            record({ step: r.step, sig: r.sig, at: Date.now(), layer });
          }
        } catch (e) {
          console.debug("dealer retry", e);
        }
        await new Promise((r) => setTimeout(r, 900));
      }
      if (stop) return;
      // SOAR: record registered winners before the dealer's SOL is swept back (it pays the receipt rent).
      try {
        for (const r of await dealer.submitLeaderboard(tableId)) record({ step: "leaderboard", sig: r.sig, at: Date.now(), layer: "base" });
      } catch (e) {
        console.debug("leaderboard submit skipped", e);
      }
      await Promise.race([Promise.all(playing), new Promise((r) => setTimeout(r, 5000))]);
      await sweep();
    };
    void drive();
    return () => {
      stop = true;
    };
  }, [owner?.toBase58(), tableId, refresh, net]); // eslint-disable-line react-hooks/exhaustive-deps
  return { steps, botKeys, status, restart: () => setRefresh((x) => x + 1) };
}

export interface FeedItem {
  id: number;
  at: number;
  text: string;
  tone: "info" | "action" | "phase" | "win";
  /** For a player's move: which move, and a second line (amount put in, the pot after it). */
  move?: "fold" | "check" | "call" | "bet" | "raise";
  detail?: string;
}

/** Activity feed derived from table changes (works for spectators too; no log subscriptions). */
export function useActivity(table: LiveTable | null, nameOf: (seat: number) => string) {
  const prev = useRef<LiveTable | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const nextId = useRef(0);
  useEffect(() => {
    if (!table) return;
    const p = prev.current;
    prev.current = table;
    const out: Omit<FeedItem, "id" | "at">[] = [];
    if (!p) {
      out.push({ text: `Table ${table.phaseName.toLowerCase()}`, tone: "info" });
    } else {
      for (let s = p.seatCount; s < table.seatCount; s++) out.push({ text: `${nameOf(s)} took seat ${s + 1}`, tone: "info" });
      if (p.where !== table.where && table.where === "tee") out.push({ text: "Table + hands delegated to the private rollup (TEE)", tone: "phase" });
      if (!p.dealt && table.dealt) out.push({ text: "VRF dealt 12 tokens — hands are private", tone: "phase" });
      if (table.actionCount > p.actionCount && p.phaseName === "Betting") {
        const s = p.toAct;
        const put = table.totalContrib[s] - p.totalContrib[s];
        const sameRound = table.bettingRound === p.bettingRound && table.phaseName === "Betting";
        let move: NonNullable<FeedItem["move"]> = "check";
        let what = "checks";
        if (table.folded & (1 << s) && !(p.folded & (1 << s))) (move = "fold"), (what = "folds");
        else if (put === 0n) (move = "check"), (what = "checks");
        else if (p.currentBet === 0n) (move = "bet"), (what = `bets ${unitStr(put, p.unit)}`);
        else if (sameRound && table.currentBet > p.currentBet)
          (move = "raise"), (what = `raises by ${unitStr(table.currentBet - p.currentBet, p.unit)} to ${unitStr(table.currentBet, p.unit)}`);
        else (move = "call"), (what = `calls ${unitStr(put, p.unit)}`);
        if (table.actionCount - p.actionCount > 1) what += " (+more)";
        const who = nameOf(s);
        const detail =
          move === "fold"
            ? `out of this hand · pot ${unitStr(table.pot, p.unit)}`
            : move === "check"
              ? `no chips added · pot ${unitStr(table.pot, p.unit)}`
              : `put in ${unitStr(put, p.unit)} · pot now ${unitStr(table.pot, p.unit)}`;
        // "You call 2u", "Vega calls 2u"
        out.push({ text: `${who} ${who === "You" ? what.replace(/^(\w+?)s\b/, "$1") : what}`, tone: "action", move, detail });
        if (table.bettingRound > p.bettingRound) out.push({ text: `Round ${table.bettingRound} · bets are now 2 units`, tone: "phase" });
      }
      if (p.phaseName !== table.phaseName) {
        if (table.phaseName === "Betting") out.push({ text: "Start prices snapshotted from the oracle · betting opens", tone: "phase" });
        if (table.phaseName === "MarketRun") out.push({ text: "Betting closed — the market runs until showdown", tone: "phase" });
        if (table.phaseName === "Showdown") out.push({ text: "Showdown", tone: "phase" });
        if (table.phaseName === "Cancelled") out.push({ text: "Table cancelled · buy-ins refunded", tone: "info" });
      }
      // Settle runs on the TEE; the table only reappears on Solana once the commit + undelegation land.
      if (table.phaseName === "Settled" && table.where === "base" && !(p.phaseName === "Settled" && p.where === "base"))
        out.push({
          text:
            table.kind === "usdc"
              ? "Settled · committed back to Solana · claim your USDC"
              : table.kind === "demo"
                ? "Settled · committed back to Solana"
                : "Settled · committed back to Solana · payout sent",
          tone: "win",
        });
    }
    if (out.length) {
      const now = Date.now();
      // `out` is chronological; the feed is newest-first. (Build outside the updater: StrictMode runs it twice.)
      const fresh = out.reverse().map((o) => ({ ...o, id: nextId.current++, at: now }));
      setItems((xs) => [...fresh, ...xs].slice(0, 60));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);
  return items;
}

const unitStr = (lamports: bigint, unit: bigint) => {
  const u = Number(lamports) / Number(unit);
  return `${u % 1 === 0 ? u : u.toFixed(1)}u`;
};

export const keypairPub = (k: Keypair) => k.publicKey.toBase58();
