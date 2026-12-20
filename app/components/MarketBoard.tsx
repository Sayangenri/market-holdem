"use client";
import { FeedPrice, TOKENS } from "@market-holdem/sdk";
import { fmtPct, fmtPrice, human, pctChange } from "@/lib/format";
import type { PricePoint } from "@/lib/hooks";
import { Sparkline, TokenGlyph } from "./cards";

/**
 * Every token in the deck with live oracle prices. Mine are highlighted; dealt tokens that aren't
 * mine are "held" by someone; undealt tokens are out of play.
 */
export function MarketBoard({
  prices,
  history,
  startPrices,
  dealtMask,
  mine,
  sinceMs,
}: {
  prices: (FeedPrice | null)[];
  history: PricePoint[][];
  startPrices?: bigint[];
  dealtMask: number;
  mine: number[];
  sinceMs?: number;
}) {
  const rows = TOKENS.map((t) => {
    const p = prices[t.index];
    const start = startPrices?.[t.index] ?? 0n;
    const held = (dealtMask >> t.index) & 1;
    const isMine = mine.includes(t.index);
    const pct = start > 0n && p ? pctChange(start, p.raw) : null;
    const pts = history[t.index].filter((h) => !sinceMs || h.t >= sinceMs - 5000).map((h) => Number(h.raw));
    return { t, p, start, held, isMine, pct, pts };
  });
  // mine first, then held, then out of play
  rows.sort((a, b) => Number(b.isMine) - Number(a.isMine) || b.held - a.held || a.t.index - b.t.index);
  const freshest = prices.reduce((m, p) => (p ? Math.max(m, p.publishTimeMs) : m), 0);
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/80 backdrop-blur">
      <div className="flex items-baseline justify-between px-4 pt-3 pb-2">
        <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300">Market board</h3>
        <span className="num text-[10px] text-ink-400">
          oracle · {freshest ? `${Math.max(0, (Date.now() - freshest) / 1000).toFixed(1)}s ago` : "connecting"}
        </span>
      </div>
      <div className="divide-y divide-ink-800">
        {rows.map(({ t, p, start, held, isMine, pct, pts }) => (
          <div
            key={t.index}
            className={`grid grid-cols-[28px_1fr_auto_84px_68px] items-center gap-2 px-4 py-1.5 ${
              isMine ? "bg-accent/[0.06]" : held ? "" : "opacity-45"
            }`}
          >
            <TokenGlyph index={t.index} size={22} />
            <div className="min-w-0">
              <div className={`text-sm leading-tight ${isMine ? "text-accent font-semibold" : "text-ink-100"}`}>{t.symbol}</div>
              <div className="text-[10px] text-ink-400 leading-tight">
                {isMine ? "your hand" : held ? "someone holds this" : start > 0n ? "out of play" : "not dealt"}
              </div>
            </div>
            <div className="num text-xs text-ink-100 text-right">{p ? fmtPrice(p.price) : "—"}</div>
            <Sparkline points={pts} start={start > 0n ? Number(start) : undefined} />
            <div className={`num text-xs text-right ${pct === null ? "text-ink-400" : pct > 0 ? "text-up" : pct < 0 ? "text-down" : "text-ink-300"}`}>
              {pct === null ? "" : fmtPct(pct)}
            </div>
          </div>
        ))}
      </div>
      {startPrices && start0(startPrices) && (
        <div className="px-4 py-2 text-[10px] text-ink-400 border-t border-ink-800">
          % change vs. the start prices the program snapshotted when betting opened
        </div>
      )}
    </div>
  );
}

const start0 = (s: bigint[]) => s.some((x) => x > 0n);
export { human };
