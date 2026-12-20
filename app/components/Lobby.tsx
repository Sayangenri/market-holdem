"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { ConfigState, DEFAULT_USDC_BUY_IN, DEMO_BUY_IN, formatUsdc, TableKind, TableState, TOKENS } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { botFund, botsAllowed, createTable, DEALER_FUND, joinTable, playVsBots, teeSignIn } from "@/lib/game";
import { usePrices } from "@/lib/hooks";
import { myTables } from "@/lib/storage";
import { fmtPrice, short, stake } from "@/lib/format";
import { useConnect } from "./ConnectWallet";
import { TokenGlyph } from "./cards";
import { Leaderboard } from "./Leaderboard";
import { useBalance, useUsdc } from "./Header";

const BUY_INS = [0.012, 0.024, 0.048, 0.12];
type Mode = "practice" | "usdc" | "sol";
const MODES: { mode: Mode; kind: TableKind; title: string; tag: string; blurb: string }[] = [
  { mode: "practice", kind: "demo", title: "Practice", tag: "Free", blurb: "You vs 3 bots with demo credits. Learn the game in a few minutes." },
  { mode: "usdc", kind: "usdc", title: "Play for USDC", tag: "0.5 devnet USDC", blurb: "Four friends, 24 chips each. Winner takes the pot; everyone claims their USDC after." },
  { mode: "sol", kind: "sol", title: "Play for SOL", tag: "devnet SOL", blurb: "Bots or friends, with a devnet SOL buy-in you choose." },
];
const LENGTHS = [
  { secs: 60, label: "1 min" },
  { secs: 180, label: "3 min" },
  { secs: 300, label: "5 min" },
];
const FILTERS: { v: TableKind | "all"; label: string }[] = [
  { v: "all", label: "All" },
  { v: "usdc", label: "USDC" },
  { v: "sol", label: "SOL" },
  { v: "demo", label: "Practice" },
];
const KIND_BADGE: Record<TableKind, string> = { usdc: "USDC", sol: "SOL", demo: "Practice" };

export function Lobby() {
  const { player, reader } = usePlayer();
  const { open: openConnect } = useConnect();
  const router = useRouter();
  const { bal, refresh: refreshBal } = useBalance();
  const { usdc } = useUsdc();
  const [mode, setMode] = useState<Mode>("practice");
  const kind = MODES.find((m) => m.mode === mode)!.kind;
  const [config, setConfig] = useState<ConfigState | null>(null);
  useEffect(() => {
    reader.fetchConfig().then(setConfig, () => setConfig(null));
  }, [reader]);
  const tee = useMemo(() => reader.teeAuth.public_(), [reader]);
  const { prices } = usePrices(tee, 1500);
  const [buyIn, setBuyIn] = useState(0.024);
  const [secs, setSecs] = useState(180);
  const [showOptions, setShowOptions] = useState(false);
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

  // buy-in in the table's base units: lamports, USDC base units (0.5 USDC → 24 CHIP), or credits
  const amount = kind === "usdc" ? DEFAULT_USDC_BUY_IN : kind === "demo" ? DEMO_BUY_IN : BigInt(Math.round(buyIn * LAMPORTS_PER_SOL));
  const withBots = botsAllowed(kind);
  const vsBotsCost = (kind === "sol" ? Number(amount) : 0) + botFund(amount, kind) * 3 + DEALER_FUND;
  const solNeeded = (withBots ? vsBotsCost : 0) + 0.02 * LAMPORTS_PER_SOL;
  const solOk = bal !== null && bal >= solNeeded;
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
      setErr("The devnet faucet is busy. Try again in a minute, or use faucet.solana.com.");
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
      : mode === "usdc"
        ? { label: `Deposit ${formatUsdc(amount)} USDC & open a table`, go: () => run("Depositing and opening the table…", async () => (await createTable(player!.client, amount, secs, "usdc")).tableId) }
        : { label: "Play vs 3 bots", go: () => run("Setting up the table and 3 bots…", async () => (await playVsBots(player!.client, amount, secs, "sol")).tableId) };

  return (
    <main className="grid-bg flex-1">
      {/* ticker */}
      <div className="border-b border-ink-800 bg-ink-950/60">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-5 flex gap-5 overflow-x-auto py-2.5 no-scrollbar">
          {TOKENS.map((t) => (
            <div key={t.index} className="flex items-center gap-2 shrink-0">
              <TokenGlyph index={t.index} size={18} />
              <span className="text-xs text-ink-300">{t.symbol}</span>
              <span className="num text-xs text-ink-50">{prices[t.index] ? fmtPrice(prices[t.index]!.price) : "—"}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-[1400px] px-4 sm:px-5 py-8 sm:py-12">
        <div className="grid lg:grid-cols-[1fr_minmax(380px,480px)] gap-8 lg:gap-12 items-start">
          {/* pitch */}
          <section className="lg:pt-6">
            <div className="text-[11px] uppercase tracking-[0.3em] text-accent">Poker · Solana devnet · MagicBlock</div>
            <h1 className="mt-3 text-4xl sm:text-5xl lg:text-6xl font-semibold text-ink-50 leading-[1.03]">
              Poker where the cards are tokens.
            </h1>
            <p className="mt-5 max-w-xl text-base sm:text-lg text-ink-300 leading-relaxed">
              You get three crypto tokens, face down. Bet on your hand. When the timer runs out, the hand whose tokens rose the most
              wins the pot.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-xs">
              {["Hands stay private", "Provably fair deal", "No popups while betting", "Live market prices"].map((x) => (
                <span key={x} className="rounded-full border border-ink-700 bg-ink-900/70 px-3 py-1.5 text-ink-100">
                  ✓ {x}
                </span>
              ))}
            </div>
          </section>

          {/* play panel */}
          <section id="play" className="scroll-mt-20 rounded-3xl border border-ink-700 bg-ink-900/90 p-5 sm:p-6 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
            <h2 className="text-lg font-semibold text-ink-50">Start a game</h2>
            <div className="mt-4 space-y-2" role="radiogroup" aria-label="Game type">
              {MODES.map((m) => (
                <button
                  key={m.mode}
                  role="radio"
                  aria-checked={mode === m.mode}
                  onClick={() => setMode(m.mode)}
                  className={`w-full text-left rounded-2xl border px-4 py-3 transition-colors ${
                    mode === m.mode ? "border-accent bg-accent/[0.08]" : "border-ink-700 hover:border-ink-500"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className={`w-4 h-4 rounded-full border-2 shrink-0 ${mode === m.mode ? "border-accent bg-accent" : "border-ink-500"}`} />
                    <span className="font-medium text-ink-50">{m.title}</span>
                    <span className="ml-auto num text-[11px] text-ink-300">{m.tag}</span>
                  </div>
                  {mode === m.mode && <p className="text-xs text-ink-300 mt-1.5 ml-7 leading-relaxed">{m.blurb}</p>}
                </button>
              ))}
            </div>

            {mode === "usdc" && (
              <div className="mt-4 rounded-xl border border-ink-700 bg-ink-950/60 p-3 text-xs text-ink-300 leading-relaxed">
                Your <span className="num text-ink-50">{formatUsdc(amount)} USDC</span> stays in the table&apos;s escrow and becomes{" "}
                <span className="num text-ink-50">24 chips</span> (1 chip = {formatUsdc(amount / 24n)} USDC). After the hand, claim what you didn&apos;t
                bet, plus the pot if you won. Commission <span className="num text-ink-50">{config ? `${(config.rakeBps / 100).toFixed(0)}%` : "…"}</span>.
                Devnet test USDC only.
              </div>
            )}
            {mode === "sol" && (
              <Picker label="Buy-in (24 chips)" options={BUY_INS.map((b) => ({ v: b, label: `${b} SOL` }))} value={buyIn} onChange={setBuyIn} />
            )}

            <button onClick={() => setShowOptions((x) => !x)} className="mt-4 text-xs text-ink-400 hover:text-ink-100">
              {showOptions ? "▾" : "▸"} Options · hands last {LENGTHS.find((l) => l.secs === secs)?.label}
            </button>
            {showOptions && (
              <Picker label="Minimum hand length (the market keeps running if betting ends early)" options={LENGTHS.map((l) => ({ v: l.secs, label: l.label }))} value={secs} onChange={setSecs} />
            )}

            {/* checklist */}
            <ul className="mt-4 space-y-1.5 text-sm">
              <Check ok={!!player} label={player ? `Wallet connected · ${short(player.pubkey)}` : "Connect a wallet"}>
                {!player && (
                  <button onClick={openConnect} className="text-xs text-accent hover:underline">
                    Connect
                  </button>
                )}
              </Check>
              {player && (
                <Check ok={solOk} label={`Devnet SOL for fees${withBots ? " and bots" : ""} · ${bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(3)} / ${(solNeeded / LAMPORTS_PER_SOL).toFixed(3)}`}>
                  {!solOk && (
                    <button onClick={airdrop} disabled={dropping} className="text-xs text-accent hover:underline disabled:opacity-50">
                      {dropping ? "Requesting…" : "Get 1 free"}
                    </button>
                  )}
                </Check>
              )}
              {player && kind === "usdc" && (
                <Check ok={usdcOk} label={`Devnet USDC · ${usdc === null ? "…" : formatUsdc(usdc)} / ${formatUsdc(amount)}`}>
                  {!usdcOk && (
                    <button onClick={copyAddr} className="text-xs text-accent hover:underline">
                      {copied ? "Copied ✓" : "Copy my address"}
                    </button>
                  )}
                </Check>
              )}
            </ul>
            {player && kind === "usdc" && !usdcOk && (
              <p className="text-[11px] text-ink-400 mt-1.5 ml-6">Send Circle&apos;s devnet USDC to your address, then come back. It updates by itself.</p>
            )}
            {paused && <div className="mt-3 text-xs text-down">New USDC games are paused by the operator. Waiting tables can still be cancelled for a full refund.</div>}

            <button
              disabled={!!busy || (!!player && !ready)}
              onClick={() => (player ? primary.go() : openConnect())}
              className="mt-5 w-full rounded-2xl bg-accent py-4 text-base font-semibold text-ink-950 hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ?? (player ? primary.label : "Connect a wallet to play")}
            </button>
            {mode === "sol" && player && (
              <button
                disabled={!!busy || !ready}
                onClick={() => run("Opening the table…", async () => (await createTable(player.client, amount, secs, "sol")).tableId)}
                className="mt-2 w-full rounded-2xl border border-ink-600 py-3 text-sm text-ink-50 hover:bg-ink-800 disabled:opacity-50"
              >
                Open a table for friends instead
              </button>
            )}
            <p className="text-[11px] text-ink-400 mt-2 leading-relaxed">
              {mode === "practice" && "One approval: it opens the table, a session key and 3 bots. Unused SOL comes back after the hand."}
              {mode === "usdc" && "One approval to deposit. Share the table link; the game starts when four players have joined."}
              {mode === "sol" && `With bots: one approval (${(vsBotsCost / LAMPORTS_PER_SOL).toFixed(3)} SOL; what you don't lose comes back).`}
            </p>
            {err && <div className="mt-3 rounded-xl border border-down/40 bg-down/10 px-3 py-2 text-xs text-down break-words">{err}</div>}
          </section>
        </div>

        {/* how it works */}
        <section id="how" className="scroll-mt-20 mt-14">
          <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300 mb-3">How a hand works</h3>
          <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ["Get dealt", "Three random tokens from a 16-token deck. Only you can see yours."],
              ["Bet", "Three rounds: check, bet, call, raise or fold. Each bet is a fixed size."],
              ["Watch the market", "Live prices move your hand's score: the average % change of your three tokens."],
              ["Showdown", "Cards flip. The best score among players still in wins the whole pot."],
            ].map(([h, d], i) => (
              <li key={h} className="rounded-2xl border border-ink-700 bg-ink-900/70 p-4">
                <div className="num text-accent text-xs">0{i + 1}</div>
                <div className="mt-1 font-medium text-ink-50">{h}</div>
                <div className="mt-1 text-xs text-ink-300 leading-relaxed">{d}</div>
              </li>
            ))}
          </ol>
        </section>

        <div className="grid lg:grid-cols-3 gap-6 mt-12">
          <section id="tables" className="scroll-mt-20 lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300 mr-2">Open tables</h3>
              {FILTERS.map((f) => (
                <button
                  key={f.v}
                  onClick={() => setFilter(f.v)}
                  className={`rounded-full px-3 py-1 text-xs border ${filter === f.v ? "border-accent text-accent bg-accent/10" : "border-ink-700 text-ink-300 hover:text-ink-50"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="rounded-2xl border border-ink-700 divide-y divide-ink-800 bg-ink-900/70">
              {open === null && <div className="p-4 text-sm text-ink-400">Loading tables…</div>}
              {open !== null && shown.length === 0 && (
                <div className="p-6 text-sm text-ink-400 text-center">
                  No open tables right now.{" "}
                  <a href="#play" className="text-accent hover:underline">
                    Start one
                  </a>
                  .
                </div>
              )}
              {shown.slice(0, 10).map((t) => {
                const seated = !!player && t.seats.slice(0, t.seatCount).some((s) => s.equals(player.pubkey));
                return (
                  <div key={t.address.toBase58()} className="flex flex-wrap items-center gap-3 sm:gap-4 px-4 py-3">
                    <span className="rounded-md border border-ink-600 px-2 py-0.5 text-[10px] uppercase tracking-wider text-ink-300 w-[74px] text-center">{KIND_BADGE[t.kind]}</span>
                    <div className="flex-1 min-w-[160px]">
                      <div className="text-sm text-ink-50">
                        {stake(t, t.buyIn)} <span className="text-ink-400">buy-in</span>
                      </div>
                      <div className="num text-[11px] text-ink-400">
                        #{t.tableId.toString().slice(-6)} · host {short(t.host)} · {Math.round(t.marketSecs / 60) || "<1"} min hands
                      </div>
                    </div>
                    <Seats n={t.seatCount} />
                    <button onClick={() => router.push(`/table/${t.tableId}`)} className="text-xs text-ink-300 hover:text-ink-50 px-2 py-1.5">
                      {seated ? "Open" : "Watch"}
                    </button>
                    {!seated && (
                      <button
                        disabled={!!busy}
                        onClick={() => run("Joining…", async () => (await joinTable(player!.client, t.tableId), t.tableId))}
                        className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-ink-950 hover:brightness-110 disabled:opacity-50"
                      >
                        {t.kind === "usdc" ? `Deposit & join` : "Join"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300 mb-3 mt-8">Your recent tables</h3>
            <div className="rounded-2xl border border-ink-700 bg-ink-900/70 p-2 flex flex-wrap gap-2">
              {recent.length === 0 && <div className="p-2 text-sm text-ink-400">Tables you create or join show up here.</div>}
              {recent.slice(0, 12).map((id) => (
                <button key={id} onClick={() => router.push(`/table/${id}`)} className="num rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-100 hover:border-accent/60">
                  #{id.slice(-6)} →
                </button>
              ))}
            </div>
          </section>
          <Leaderboard />
        </div>
      </div>
    </main>
  );
}

/** Turn wallet and program errors into something a player can act on. */
function friendly(e: any) {
  const m = `${e?.message ?? e} ${(e?.logs ?? []).join(" ")}`;
  if (/reject|denied|cancel/i.test(m)) return "You declined the request in your wallet.";
  if (/insufficient lamports|insufficient funds|0x1\b/i.test(m)) return "Not enough devnet SOL. Use “Get 1 free” above, then try again.";
  if (/Paused/.test(m)) return "New games are paused right now.";
  if (/TableFull/.test(m)) return "That table just filled up. Pick another or start your own.";
  if (/AlreadySeated/.test(m)) return "You're already at that table.";
  return String(e?.message ?? e).slice(0, 220);
}

function Check({ ok, label, children }: { ok: boolean; label: string; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className={`grid place-items-center w-4 h-4 rounded-full text-[10px] ${ok ? "bg-up/20 text-up" : "bg-ink-700 text-ink-400"}`}>{ok ? "✓" : "·"}</span>
      <span className={`flex-1 text-xs ${ok ? "text-ink-100" : "text-ink-300"} num`}>{label}</span>
      {children}
    </li>
  );
}

function Seats({ n }: { n: number }) {
  return (
    <span className="flex items-center gap-1" title={`${n}/4 seated`}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={`w-2.5 h-2.5 rounded-full ${i < n ? "bg-accent" : "border border-ink-500"}`} />
      ))}
      <span className="num text-[11px] text-ink-400 ml-1">{n}/4</span>
    </span>
  );
}

function Picker<T extends number>({ label, options, value, onChange }: { label: string; options: { v: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mt-4">
      <div className="text-xs text-ink-300 mb-2">{label}</div>
      <div className="flex gap-2">
        {options.map((o) => (
          <button
            key={o.v}
            onClick={() => onChange(o.v)}
            className={`flex-1 rounded-xl border py-2 text-sm num transition-colors ${
              value === o.v ? "border-accent bg-accent/10 text-accent" : "border-ink-600 text-ink-300 hover:text-ink-50"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
