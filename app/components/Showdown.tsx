"use client";
import { PlayerAvatar } from "./PlayerAvatar";
import { useEffect, useState } from "react";
import { HandState, scoreToPct } from "@market-holdem/sdk";
import { explorerTx, fmtPct, money, pctChange, stake } from "@/lib/format";
import type { LiveTable, PricePoint } from "@/lib/hooks";
import type { SeatView } from "./PokerTable";
import { FlipCard, TokenCard } from "./cards";

const SEAT_COLORS = ["#86a2ff", "#ffcf6e", "#c79bff", "#ff9f7a"];

/** Showdown: cards flip one by one, scores count up, the winner lights up, payout tx linked. */
export function Showdown({
  table,
  hands,
  seatViews,
  payout,
  payoutSig,
  history,
  bettingStartedAt,
  showdownAt,
}: {
  table: LiveTable;
  hands: (HandState | null)[];
  seatViews: SeatView[];
  payout: bigint[] | null;
  payoutSig: string | null;
  history: PricePoint[][];
  bettingStartedAt: number | null;
  showdownAt: number | null;
}) {
  const [flipped, setFlipped] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFlipped(true), 250);
    return () => clearTimeout(t);
  }, []);
  const flipDoneMs = 250 + 12 * 300 + 700;
  const winners = [0, 1, 2, 3].filter((s) => table.winners & (1 << s));
  const live = (s: number) => !(table.folded & (1 << s));
  return (
    <div className="rounded-3xl border border-accent/40 bg-gradient-to-b from-ink-850 to-ink-900 p-5 shadow-[0_0_60px_-20px_rgba(240,185,74,0.45)]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.3em] text-accent">Showdown</div>
          <div className="text-2xl font-semibold text-ink-50 mt-1">
            {winners.map((s) => seatViews[s]?.name).join(" & ")}{" "}
            {winners.length > 1 ? "split" : winners.length === 1 && seatViews[winners[0]]?.name === "You" ? "win" : "wins"} {money(table, table.pot)}
          </div>
          <div className="text-xs text-ink-300 mt-1">
            Score = average % change of the hand&apos;s 3 tokens from the start price to the showdown price.
          </div>
        </div>
        {payoutSig ? (
          <a href={explorerTx(payoutSig)} target="_blank" rel="noreferrer" className="rounded-xl border border-accent/50 px-3 py-2 text-xs text-accent hover:bg-accent/10">
            {table.kind === "usdc" ? "Settlement on Solana devnet ↗" : "Payout on Solana devnet ↗"}
          </a>
        ) : table.kind === "sol" ? (
          <span className="text-xs text-ink-400">waiting for the payout action…</span>
        ) : table.kind === "usdc" ? (
          <span className="text-xs text-ink-400">settling the chips…</span>
        ) : null}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-5">
        {[0, 1, 2, 3].map((s) => {
          const h = hands[s];
          const win = winners.includes(s);
          return (
            <div key={s} className={`rounded-2xl border p-3 ${win ? "winner border-accent bg-accent/[0.05]" : "border-ink-700 bg-ink-900"} ${live(s) ? "" : "opacity-60"}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-sm font-medium" style={{ color: SEAT_COLORS[s] }}>
                  {seatViews[s]?.seed && <PlayerAvatar seed={seatViews[s]!.seed!} name={seatViews[s]!.name} size={18} />}
                  {seatViews[s]?.name}
                </span>
                {payout && (
                  <span className="num text-xs text-ink-300">
                    {payout[s] >= table.buyIn ? "+" : "−"}
                    {stake(table, payout[s] >= table.buyIn ? payout[s] - table.buyIn : table.buyIn - payout[s], 4)}
                  </span>
                )}
              </div>
              <div className="flex gap-1.5 mt-2">
                {[0, 1, 2].map((c) => (
                  <FlipCard key={c} revealed={flipped && !!h?.dealt} delayMs={(s * 3 + c) * 300} size="sm">
                    {h?.dealt ? <TokenCard index={h.tokens[c]} start={table.startPrices[h.tokens[c]]} live={table.endPrices[h.tokens[c]]} size="sm" highlight={win} /> : <div />}
                  </FlipCard>
                ))}
              </div>
              <div className="mt-2 num text-lg font-semibold">
                {live(s) ? <CountUp to={scoreToPct(table.scores[s])} delayMs={flipDoneMs} /> : <span className="text-ink-400 text-sm">folded</span>}
              </div>
            </div>
          );
        })}
      </div>
      <ScoreReplay table={table} hands={hands} history={history} from={bettingStartedAt} to={showdownAt} />
    </div>
  );
}

function CountUp({ to, delayMs }: { to: number; delayMs: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now() + delayMs;
    const step = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - start) / 1200));
      setV(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, delayMs]);
  return <span className={v > 0 ? "text-up" : v < 0 ? "text-down" : "text-ink-300"}>{fmtPct(v, 4)}</span>;
}

/** Each live hand's score over the hand, rebuilt from the prices this page recorded. */
function ScoreReplay({ table, hands, history, from, to }: { table: LiveTable; hands: (HandState | null)[]; history: PricePoint[][]; from: number | null; to: number | null }) {
  const seats = [0, 1, 2, 3].filter((s) => !(table.folded & (1 << s)) && hands[s]?.dealt);
  const priceAt = (token: number, t: number) => {
    const h = history[token];
    let last: bigint | null = null;
    for (const p of h) {
      if (p.t > t) break;
      last = p.raw;
    }
    return last ?? table.startPrices[token];
  };
  const times: number[] = [];
  const t0 = from ?? Math.min(...seats.flatMap((s) => hands[s]!.tokens.map((k) => history[k][0]?.t ?? Date.now())));
  // Stop at the showdown this page saw; prices recorded after it are not part of the hand.
  const t1 = Math.max(t0 + 1000, to ?? Math.max(...history.flatMap((h) => (h.length ? [h[h.length - 1].t] : [t0]))));
  const N = 80;
  for (let i = 0; i <= N; i++) times.push(t0 + ((t1 - t0) * i) / N);
  const series = seats.map((s) => {
    const toks = hands[s]!.tokens;
    const pts = times.map((t) => toks.reduce((a, k) => a + pctChange(table.startPrices[k], priceAt(k, t)), 0) / 3);
    pts[pts.length - 1] = scoreToPct(table.scores[s]); // end exactly where the program scored
    pts[0] = 0;
    return { s, pts };
  });
  const all = series.flatMap((x) => x.pts);
  if (!series.length || !all.length) return null;
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all);
  const span = hi - lo || 1;
  const W = 600;
  const H = 140;
  const x = (i: number) => (i / N) * W;
  const y = (v: number) => H - 8 - ((v - lo) / span) * (H - 16);
  const recorded = history.some((h) => h.length > 3);
  return (
    <div className="mt-5">
      <div className="flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.2em] text-ink-400">Score replay</span>
        <span className="text-[10px] text-ink-400">{recorded ? "from the live oracle prices this page saw" : "start → showdown"}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-36 mt-1">
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--color-ink-600)" strokeDasharray="3 4" />
        {series.map(({ s, pts }) => (
          <path
            key={s}
            d={pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}
            fill="none"
            stroke={SEAT_COLORS[s]}
            strokeWidth={table.winners & (1 << s) ? 2.6 : 1.4}
          />
        ))}
      </svg>
    </div>
  );
}
