"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { CLUSTER, ConfigState, DEFAULT_USDC_BUY_IN, DEMO_BUY_IN, formatUsdc, TableKind, TableState, TOKENS } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { botFund, botsAllowed, createTable, DEALER_FUND, joinTable, playVsBots, teeSignIn } from "@/lib/game";
import { useSponsored } from "@/lib/sponsor";
import { usePrices } from "@/lib/hooks";
import { myTables } from "@/lib/storage";
import { short, stake } from "@/lib/format";
import { useConnect } from "./ConnectWallet";
import { Hero, Ticker } from "./Hero";
import { HowToPlay } from "./HowToPlay";
import { useBalance, useUsdc } from "./Header";

/** Real money: no practice tables (they cost real SOL), no faucets. */
const LIVE = CLUSTER === "mainnet";
type Mode = "practice" | "usdc";
const ALL_MODES: { mode: Mode; kind: TableKind; title: string; tag: string; blurb: string }[] = [
  { mode: "practice", kind: "demo", title: "Practice", tag: "Free", blurb: "You vs 3 bots with demo credits. Learn the game in a few minutes." },
  {
    mode: "usdc",
    kind: "usdc",
    title: "Play for USDC",
    tag: "0.5 USDC",
    blurb: "24 chips each, winner takes the pot, everyone claims their USDC after. Open seats fill automatically after a few seconds.",
  },
];
const MODES = LIVE ? ALL_MODES.filter((m) => m.mode === "usdc") : ALL_MODES;
const LENGTHS = [
  { secs: 60, label: "1 min" },
  { secs: 180, label: "3 min" },
  { secs: 300, label: "5 min" },
];
const FILTERS: { v: TableKind | "all"; label: string }[] = LIVE
  ? [{ v: "all", label: "All" }]
  : [
      { v: "all", label: "All" },
      { v: "usdc", label: "USDC" },
      { v: "demo", label: "Practice" },
    ];
const KIND_BADGE: Record<TableKind, string> = { usdc: "USDC", sol: "SOL", demo: "Practice" };

export function Lobby() {
  const { player, reader } = usePlayer();
  const { open: openConnect } = useConnect();
  const router = useRouter();
  const { bal, refresh: refreshBal } = useBalance();
  const { usdc } = useUsdc();
  const [mode, setMode] = useState<Mode>(LIVE ? "usdc" : "practice");
  const kind = MODES.find((m) => m.mode === mode)!.kind;
  const [config, setConfig] = useState<ConfigState | null>(null);
  useEffect(() => {
    reader.fetchConfig().then(setConfig, () => setConfig(null));
  }, [reader]);
  const tee = useMemo(() => reader.teeAuth.public_(), [reader]);
  const { prices, history } = usePrices(tee, 1500);
  const [secs, setSecs] = useState(180);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const m = q.get("mode");
    if (m === "usdc" || (m === "practice" && !LIVE)) setMode(m);
    const n = Number(q.get("secs"));
    if (LENGTHS.some((l) => l.secs === n)) setSecs(n);
  }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<TableState[] | null>(null);
  const [filter, setFilter] = useState<TableKind | "all">("all");
  const [dropping, setDropping] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let stop = false;
    const run = async () => {
      while (!stop) {
        // mainnet: free RPCs refuse this scan from browsers, so the site's server runs it (/api/tables)
        const scan = LIVE ? new Connection(`${window.location.origin}/api/tables`, "confirmed") : undefined;
        const t = await reader.listBaseTables(scan).catch(() => null);
        // SOL tables are no longer offered; the program still supports them
        if (!stop && t) setOpen(t.filter((x) => x.kind !== "sol" && x.phaseName === "Waiting" && x.seatCount < 4).sort((a, b) => b.createdAt - a.createdAt));
        await new Promise((r) => setTimeout(r, 10_000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [reader]);

  // buy-in in the table's base units: lamports, USDC base units (0.5 USDC → 24 CHIP), or credits
  const amount = kind === "usdc" ? DEFAULT_USDC_BUY_IN : DEMO_BUY_IN;
  const withBots = botsAllowed(kind);
  const vsBotsCost = botFund(amount, kind) * 3 + DEALER_FUND;
  // creating any table funds its dealer key; practice tables also fund 3 bots. +0.02 covers rent and fees.
  const solNeeded = (withBots ? vsBotsCost : DEALER_FUND) + 0.02 * LAMPORTS_PER_SOL;
  const sponsored = useSponsored();
  const solOk = sponsored || (bal !== null && bal >= solNeeded);
  const usdcOk = kind !== "usdc" || (usdc !== null && usdc >= amount);
  const paused = !!config?.paused && kind === "usdc";
  const ready = !!player && solOk && usdcOk && !paused;

  const run = async (label: string, f: () => Promise<bigint | void>) => {
    if (!player) return openConnect();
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
      setErr(friendly(e));
    } finally {
      setBusy(null);
    }
  };
  const airdrop = async () => {
    if (!player) return;
    setDropping(true);
    setErr(null);
    try {
      const sig = await player.client.base.requestAirdrop(player.pubkey, LAMPORTS_PER_SOL);
      await player.client.base.confirmTransaction(sig, "confirmed");
      refreshBal();
    } catch {
      setErr("The faucet is busy. Try again in a minute, or use faucet.solana.com.");
    } finally {
      setDropping(false);
    }
  };
  const copyAddr = async () => {
    if (!player) return;
    await navigator.clipboard.writeText(player.pubkey.toBase58()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const recent = player ? myTables.list(player.pubkey) : [];
  const shown = (open ?? []).filter((t) => filter === "all" || t.kind === filter);
  const primary =
    mode === "practice"
      ? { label: "Play now — free", go: () => run("Setting up the table and 3 bots…", async () => (await playVsBots(player!.client, amount, secs, "demo")).tableId) }
      : { label: `Deposit ${formatUsdc(amount)} USDC & play`, go: () => run("Depositing and opening the table…", async () => (await createTable(player!.client, amount, secs, "usdc")).tableId) };

  return (
    <main className="grid-bg flex-1">
      <Hero prices={prices} history={history} />
      <Ticker prices={prices} history={history} />

      <div className="mx-auto max-w-[1400px] px-4 sm:px-6 pb-12">
        <div className="grid lg:grid-cols-[minmax(360px,460px)_1fr] gap-8 lg:gap-10 items-start">
          {/* play panel */}
          <section id="play" className="scroll-mt-24 surface-glow rounded-[28px] p-5 sm:p-7">
            <div className="eyebrow text-accent">Play</div>
            <h2 className="mt-1 text-3xl font-semibold text-ink-50">start a game</h2>
            <div className="mt-4 space-y-2" role="radiogroup" aria-label="Game type">
              {MODES.map((m) => (
                <button
                  key={m.mode}
                  role="radio"
                  aria-checked={mode === m.mode}
                  onClick={() => setMode(m.mode)}
                  className={`w-full text-left rounded-2xl border px-4 py-3.5 transition-all ${
                    mode === m.mode ? "border-transparent tile-lime" : "border-white/[0.07] bg-white/[0.02] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className={`w-4 h-4 rounded-full border-2 shrink-0 grid place-items-center ${mode === m.mode ? "border-accent" : "border-ink-500"}`}>
                      {mode === m.mode && <span className="w-2 h-2 rounded-full bg-accent" />}
                    </span>
                    <span className="font-semibold text-ink-50">{m.title}</span>
                    <span className={`ml-auto chip !py-0.5 num text-[11px] ${mode === m.mode ? "chip-brand" : "text-ink-300"}`}>{m.tag}</span>
                  </div>
                  {mode === m.mode && <p className="text-xs text-ink-300 mt-1.5 ml-7 leading-relaxed">{m.blurb}</p>}
                </button>
              ))}
            </div>

            {mode === "usdc" && (
              <div className="mt-4 rounded-2xl p-4 text-xs text-ink-100 leading-relaxed tile-lime">
                Your <span className="num text-ink-50">{formatUsdc(amount)} USDC</span> stays in the table&apos;s escrow and becomes{" "}
                <span className="num text-ink-50">24 chips</span> (1 chip = {formatUsdc(amount / 24n)} USDC). After the hand, claim what you didn&apos;t
                bet, plus the pot if you won. House fee <span className="num text-ink-50">{config ? `${(config.rakeBps / 100).toFixed(0)}%` : "…"}</span> of the pot, taken from the winner&apos;s share.
              </div>
            )}

            <Picker label="Hand length" hint="the market keeps running if betting ends early" options={LENGTHS.map((l) => ({ v: l.secs, label: l.label }))} value={secs} onChange={setSecs} />

            {/* checklist */}
            {player && (
            <ul className="mt-5 space-y-2 text-sm rounded-2xl border border-white/[0.06] bg-white/[0.015] p-3">
              <Check ok label={`Wallet connected · ${short(player.pubkey)}`} />
              {(
                sponsored ? (
                  <Check ok label="Network fees covered by Market Hold'em" />
                ) : (
                  <Check ok={solOk} label={`SOL for fees${withBots ? " and bots" : ""} · ${bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(3)} / ${(solNeeded / LAMPORTS_PER_SOL).toFixed(3)}`}>
                    {!solOk && !LIVE && (
                      <button onClick={airdrop} disabled={dropping} className="text-xs text-accent hover:underline disabled:opacity-50">
                        {dropping ? "Requesting…" : "Get 1 free"}
                      </button>
                    )}
                  </Check>
                )
              )}
              {player && kind === "usdc" && (
                <Check ok={usdcOk} label={`USDC · ${usdc === null ? "…" : formatUsdc(usdc)} / ${formatUsdc(amount)}`}>
                  {!usdcOk && (
                    <button onClick={copyAddr} className="text-xs text-accent hover:underline">
                      {copied ? "Copied ✓" : "Copy my address"}
                    </button>
                  )}
                </Check>
              )}
            </ul>
            )}
            {player && kind === "usdc" && !usdcOk && (
              <p className="text-[11px] text-ink-400 mt-1.5 ml-6">
                {LIVE ? "Add at least 0.5 USDC to this wallet, then come back. It updates by itself." : "Send USDC from Circle\u2019s faucet to your address, then come back. It updates by itself."}
              </p>
            )}
            {paused && <div className="mt-3 text-xs text-down">New USDC games are paused by the operator. Waiting tables can still be cancelled for a full refund.</div>}

            <button
              disabled={!!busy || (!!player && !ready)}
              onClick={() => (player ? primary.go() : openConnect())}
              className="btn-primary mt-5 w-full rounded-full py-4 text-base disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? (
                <span className="inline-flex items-center gap-2">
                  <span className="w-4 h-4 rounded-full border-2 border-current border-r-transparent animate-spin" /> {busy}
                </span>
              ) : player ? (
                primary.label
              ) : (
                "Connect a wallet to play"
              )}
            </button>
            <p className="text-[11px] text-ink-400 mt-2 leading-relaxed">
              {mode === "practice" &&
                (sponsored
                  ? "One approval: it opens the table, a session key and 3 bots. Network fees are on us."
                  : "One approval: it opens the table, a session key and 3 bots. Unused SOL comes back after the hand.")}
              {mode === "usdc" &&
                "One approval to deposit. Friends can join from the table link; seats still open after a few seconds are filled automatically."}
            </p>
            {err && <div className="rise mt-3 rounded-2xl border border-down/40 bg-down/10 px-3 py-2 text-xs text-down break-words">{err}</div>}
          </section>
          <HowToPlay prices={prices} history={history} />
        </div>

        <div className="grid lg:grid-cols-3 gap-6 mt-14">
          <section id="tables" className="scroll-mt-24 lg:col-span-3">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <h3 className="text-2xl font-semibold text-ink-50 mr-3">open tables</h3>
              {FILTERS.map((f) => (
                <button
                  key={f.v}
                  onClick={() => setFilter(f.v)}
                  className={`rounded-full px-3.5 py-1.5 text-xs border transition-colors ${filter === f.v ? "chip-brand" : "border-white/[0.08] text-ink-300 hover:text-ink-50"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="surface rounded-3xl divide-soft overflow-hidden">
              {open === null && <div className="p-4 text-sm text-ink-400">Loading tables…</div>}
              {open !== null && shown.length === 0 && (
                <div className="p-6 text-sm text-ink-400 text-center">
                  No open tables right now.{" "}
                  <a href="#play" className="text-grad font-semibold hover:underline">
                    Start one
                  </a>
                  .
                </div>
              )}
              {shown.slice(0, 10).map((t) => {
                const seated = !!player && t.seats.slice(0, t.seatCount).some((s) => s.equals(player.pubkey));
                return (
                  <div key={t.address.toBase58()} className="flex flex-wrap items-center gap-3 sm:gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors">
                    <span className={`chip !py-0.5 text-[10px] uppercase tracking-wider w-[84px] justify-center ${t.kind === "usdc" ? "chip-brand" : "text-ink-300"}`}>{KIND_BADGE[t.kind]}</span>
                    <div className="flex-1 min-w-[160px]">
                      <div className="text-sm text-ink-50">
                        {stake(t, t.buyIn)} <span className="text-ink-400">buy-in</span>
                      </div>
                      <div className="num text-[11px] text-ink-400">
                        #{t.tableId.toString().slice(-6)} · host {short(t.host)} · {Math.round(t.marketSecs / 60) || "<1"} min hands
                      </div>
                    </div>
                    <Seats n={t.seatCount} />
                    <button onClick={() => router.push(`/table/${t.tableId}`)} className="btn-ghost rounded-full text-xs px-3.5 py-1.5">
                      {seated ? "Open" : "Watch"}
                    </button>
                    {!seated && (
                      <button
                        disabled={!!busy}
                        onClick={() => run("Joining…", async () => (await joinTable(player!.client, t.tableId), t.tableId))}
                        className="btn-primary rounded-full px-4 py-1.5 text-xs disabled:opacity-50"
                      >
                        {t.kind === "usdc" ? `Deposit & join` : "Join"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <h3 className="text-2xl font-semibold text-ink-50 mb-3 mt-10">your recent tables</h3>
            <div className="surface rounded-3xl p-3 flex flex-wrap gap-2">
              {recent.length === 0 && <div className="p-2 text-sm text-ink-400">Tables you create or join show up here.</div>}
              {recent.slice(0, 12).map((id) => (
                <button key={id} onClick={() => router.push(`/table/${id}`)} className="num btn-ghost rounded-full px-3.5 py-1.5 text-xs">
                  #{id.slice(-6)} →
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

/** Turn wallet and program errors into something a player can act on. */
function friendly(e: any) {
  const m = `${e?.message ?? e} ${(e?.logs ?? []).join(" ")}`;
  if (/reject|denied|cancel/i.test(m)) return "You declined the request in your wallet.";
  if (/insufficient lamports|insufficient funds|0x1\b/i.test(m)) return LIVE
      ? "Not enough SOL for network fees. Add a little SOL to your wallet, then try again."
      : "Not enough SOL for network fees. Use “Get 1 free SOL” at the top of the page, then try again.";
  if (/Paused/.test(m)) return "New games are paused right now.";
  if (/TableFull/.test(m)) return "That table just filled up. Pick another or start your own.";
  if (/AlreadySeated/.test(m)) return "You're already at that table.";
  return String(e?.message ?? e).slice(0, 220);
}

function Check({ ok, label, children }: { ok: boolean; label: string; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className={`grid place-items-center w-5 h-5 rounded-full text-[10px] ${ok ? "bg-accent/15 text-accent shadow-[inset_0_0_0_1px_rgba(166,240,140,0.35)]" : "bg-white/[0.05] text-ink-400"}`}>{ok ? "✓" : "·"}</span>
      <span className={`flex-1 text-xs ${ok ? "text-ink-100" : "text-ink-300"} num`}>{label}</span>
      {children}
    </li>
  );
}

function Seats({ n }: { n: number }) {
  return (
    <span className="flex items-center gap-1" title={`${n}/4 seated`}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={`w-2.5 h-2.5 rounded-full ${i < n ? "btn-primary !shadow-none" : "border border-ink-500"}`} />
      ))}
      <span className="num text-[11px] text-ink-400 ml-1">{n}/4</span>
    </span>
  );
}

function Picker<T extends number>({ label, hint, options, value, onChange }: { label: string; hint?: string; options: { v: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mt-5">
      <div className="text-xs text-ink-300 mb-2">
        {label}
        {hint && <span className="text-ink-500"> · {hint}</span>}
      </div>
      <div className="flex gap-2">
        {options.map((o) => (
          <button
            key={o.v}
            onClick={() => onChange(o.v)}
            className={`flex-1 rounded-full border py-2 text-sm num transition-colors ${
              value === o.v ? "border-accent/50 bg-accent/10 text-accent" : "border-white/[0.08] text-ink-300 hover:text-ink-50"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
