"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { TableState, TOKENS } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { BOT_EXTRA, createTable, DEALER_FUND, joinTable, playVsBots, teeSignIn } from "@/lib/game";
import { usePrices } from "@/lib/hooks";
import { myTables } from "@/lib/storage";
import { fmtPrice, short, sol } from "@/lib/format";
import { TokenGlyph } from "./cards";
import { useBalance } from "./Header";

const BUY_INS = [0.012, 0.024, 0.048, 0.12];
const LENGTHS = [
  { secs: 60, label: "1 min" },
  { secs: 180, label: "3 min" },
  { secs: 300, label: "5 min" },
];

export function Lobby() {
  const { player, reader, setBurner } = usePlayer();
  const router = useRouter();
  const { bal } = useBalance();
  const tee = useMemo(() => reader.teeAuth.public_(), [reader]);
  const { prices } = usePrices(tee, 1500);
  const [buyIn, setBuyIn] = useState(0.024);
  const [secs, setSecs] = useState(180);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<TableState[] | null>(null);

  useEffect(() => {
    let stop = false;
    const run = async () => {
      while (!stop) {
        const t = await reader.listBaseTables().catch(() => null);
        if (!stop && t) setOpen(t.filter((x) => x.phaseName === "Waiting" && x.seatCount < 4).sort((a, b) => b.createdAt - a.createdAt));
        await new Promise((r) => setTimeout(r, 10_000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [reader]);

  const lamports = BigInt(Math.round(buyIn * LAMPORTS_PER_SOL));
  const vsBotsCost = Number(lamports) * 4 + BOT_EXTRA * 3 + DEALER_FUND;
  const run = async (label: string, f: () => Promise<bigint | void>) => {
    if (!player) return;
    setBusy(label);
    setErr(null);
    try {
      const id = await f();
      if (id !== undefined) {
        setBusy("Signing in to the private rollup…");
        await teeSignIn(player.client);
        router.push(`/table/${id}`);
      }
    } catch (e: any) {
      setErr(String(e?.message ?? e).slice(0, 220));
    } finally {
      setBusy(null);
    }
  };

  const recent = player ? myTables.list(player.pubkey) : [];

  return (
    <main className="grid-bg flex-1">
      <div className="mx-auto max-w-[1400px] px-5 py-10">
        {/* ticker */}
        <div className="flex gap-5 overflow-x-auto pb-3 mb-10 border-b border-ink-800">
          {TOKENS.map((t) => (
            <div key={t.index} className="flex items-center gap-2 shrink-0">
              <TokenGlyph index={t.index} size={18} />
              <span className="text-xs text-ink-300">{t.symbol}</span>
              <span className="num text-xs text-ink-50">{prices[t.index] ? fmtPrice(prices[t.index]!.price) : "—"}</span>
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-[1.15fr_1fr] gap-10 items-start">
          <section>
            <div className="text-[11px] uppercase tracking-[0.3em] text-gold">MagicBlock · Solana devnet</div>
            <h1 className="mt-3 text-5xl font-semibold tracking-tight text-ink-50 leading-[1.05]">
              Poker where the cards are tokens
              <br />
              <span className="text-gold">and the market is the dealer.</span>
            </h1>
            <p className="mt-5 max-w-xl text-ink-300 leading-relaxed">
              Without privacy there&apos;s no bluff. Your hand lives in a MagicBlock private rollup, the deal is provably fair with VRF,
              every bet is instant and free, and the market decides the river.
            </p>
            <ol className="mt-7 grid sm:grid-cols-3 gap-3 text-sm">
              {[
                ["Dealt by VRF", "3 hidden tokens each from a 16-token deck. Start prices come from the on-chain oracle."],
                ["Bet 3 rounds", "Fixed limit: check, bet, call, raise, fold. Signed by a session key, so no popups."],
                ["Market showdown", "The best average % move wins the pot, paid out on Solana by a Magic Action."],
              ].map(([h, d], i) => (
                <li key={h} className="rounded-2xl border border-ink-700 bg-ink-900/70 p-4">
                  <div className="num text-gold text-xs">0{i + 1}</div>
                  <div className="mt-1 font-medium text-ink-50">{h}</div>
                  <div className="mt-1 text-xs text-ink-300 leading-relaxed">{d}</div>
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-3xl border border-ink-700 bg-ink-900/90 p-6 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
            {!player ? (
              <div className="text-center py-6">
                <div className="text-lg font-medium text-ink-50">Connect to play</div>
                <p className="text-sm text-ink-300 mt-2">Phantom, Backpack or Solflare on devnet, or a throwaway burner wallet in this browser.</p>
                <button onClick={() => setBurner(true)} className="mt-5 rounded-xl bg-gold px-5 py-3 text-sm font-semibold text-ink-950 hover:brightness-110">
                  Use a burner wallet
                </button>
                <div className="text-[11px] text-ink-400 mt-2">…or use “Select Wallet” in the top right</div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-medium text-ink-50">New hand</h2>
                  <span className="num text-xs text-ink-400">{player.label} · {short(player.pubkey)}</span>
                </div>
                <Picker label="Buy-in (24 units)" options={BUY_INS.map((b) => ({ v: b, label: `${b} SOL` }))} value={buyIn} onChange={setBuyIn} />
                <Picker label="Minimum hand length" options={LENGTHS.map((l) => ({ v: l.secs, label: l.label }))} value={secs} onChange={setSecs} />
                <p className="text-[11px] text-ink-400 mt-2">
                  1 unit = {sol(lamports / 24n, 4)} SOL. If betting finishes early, the market keeps running until the hand is {LENGTHS.find((l) => l.secs === secs)?.label} old.
                </p>
                <button
                  disabled={!!busy}
                  onClick={() => run("Creating the table and funding 3 bots…", async () => (await playVsBots(player.client, lamports, secs)).tableId)}
                  className="mt-5 w-full rounded-2xl bg-gold py-4 text-base font-semibold text-ink-950 hover:brightness-110 disabled:opacity-50"
                >
                  Play vs bots
                </button>
                <p className="text-[11px] text-ink-400 mt-2 leading-relaxed">
                  One wallet transaction: create the table, open a session key, and fund 3 bots + a dealer key in this browser (
                  <span className="num">{(vsBotsCost / LAMPORTS_PER_SOL).toFixed(3)} SOL</span>, everything you don&apos;t lose is swept back after the hand).
                  {bal !== null && bal < vsBotsCost + 0.02 * LAMPORTS_PER_SOL && <span className="text-down"> Not enough SOL — use “+1 SOL”.</span>}
                </p>
                <button
                  disabled={!!busy}
                  onClick={() => run("Creating the table…", async () => (await createTable(player.client, lamports, secs)).tableId)}
                  className="mt-3 w-full rounded-2xl border border-ink-600 py-3 text-sm text-ink-50 hover:bg-ink-800 disabled:opacity-50"
                >
                  Create a table for friends
                </button>
                {busy && <div className="mt-4 text-sm text-gold animate-pulse">{busy}</div>}
                {err && <div className="mt-4 text-xs text-down break-words">{err}</div>}
              </>
            )}
          </section>
        </div>

        <div className="grid lg:grid-cols-2 gap-6 mt-12">
          <section>
            <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300 mb-3">Open tables</h3>
            <div className="rounded-2xl border border-ink-700 divide-y divide-ink-800 bg-ink-900/70">
              {open === null && <div className="p-4 text-sm text-ink-400">Loading…</div>}
              {open?.length === 0 && <div className="p-4 text-sm text-ink-400">No open tables. Create one, or play the bots.</div>}
              {open?.slice(0, 8).map((t) => (
                <div key={t.address.toBase58()} className="flex items-center gap-4 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-ink-50">
                      Table <span className="num">#{t.tableId.toString().slice(-6)}</span> · host {short(t.host)}
                    </div>
                    <div className="num text-[11px] text-ink-400">
                      {sol(t.buyIn)} SOL buy-in · {t.seatCount}/4 seated · {Math.round(t.marketSecs / 60) || "<1"} min hands
                    </div>
                  </div>
                  <button onClick={() => router.push(`/table/${t.tableId}`)} className="text-xs text-ink-300 hover:text-ink-50">
                    watch
                  </button>
                  {player && !t.seats.slice(0, t.seatCount).some((s) => s.equals(player.pubkey)) && (
                    <button
                      disabled={!!busy}
                      onClick={() => run("Joining…", async () => (await joinTable(player.client, t.tableId), t.tableId))}
                      className="rounded-lg bg-gold/90 px-3 py-1.5 text-xs font-semibold text-ink-950 hover:bg-gold disabled:opacity-50"
                    >
                      Join
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300 mb-3">Your recent tables</h3>
            <div className="rounded-2xl border border-ink-700 divide-y divide-ink-800 bg-ink-900/70">
              {recent.length === 0 && <div className="p-4 text-sm text-ink-400">Tables you create or join show up here.</div>}
              {recent.slice(0, 8).map((id) => (
                <button key={id} onClick={() => router.push(`/table/${id}`)} className="w-full text-left px-4 py-3 text-sm text-ink-100 hover:bg-ink-800/60">
                  Table <span className="num">#{id.slice(-6)}</span> →
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function Picker<T extends number>({ label, options, value, onChange }: { label: string; options: { v: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mt-5">
      <div className="text-xs text-ink-300 mb-2">{label}</div>
      <div className="flex gap-2">
        {options.map((o) => (
          <button
            key={o.v}
            onClick={() => onChange(o.v)}
            className={`flex-1 rounded-xl border py-2 text-sm num transition-colors ${
              value === o.v ? "border-gold bg-gold/10 text-gold" : "border-ink-600 text-ink-300 hover:text-ink-50"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
