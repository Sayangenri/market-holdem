"use client";
// Landing hero and price ticker: a fan of token cards with live oracle prices. The % change shown
// here is measured from the first price this page read (the oracle has no 24h history), and says so.
import { FeedPrice, TOKENS } from "@market-holdem/sdk";
import { fmtPct, fmtPrice, pctChange } from "@/lib/format";
import type { PricePoint } from "@/lib/hooks";
import { TokenCard, TokenGlyph } from "./cards";

const FAN = ["JTO", "BONK", "SOL", "JUP", "WIF"].map((s) => TOKENS.findIndex((t) => t.symbol === s));
// rotation, vertical drop and stacking for each card of the fan (centre card on top)
const FAN_POS = [
  { rot: -16, y: 46, x: 34, z: 1 },
  { rot: -8, y: 14, x: 14, z: 2 },
  { rot: 0, y: 0, x: 0, z: 3 },
  { rot: 8, y: 14, x: -14, z: 2 },
  { rot: 16, y: 46, x: -34, z: 1 },
];
const FLOAT = [
  { sym: "BTC", cls: "left-[2%] top-[8%]", rot: -10, delay: "0s" },
  { sym: "ETH", cls: "right-[2%] top-[4%]", rot: 12, delay: "1.4s" },
  { sym: "PYTH", cls: "right-[0%] bottom-[24%]", rot: -6, delay: "2.6s" },
  { sym: "RAY", cls: "left-[0%] bottom-[30%]", rot: 8, delay: "0.8s" },
];

const sessionStart = (history: PricePoint[][], i: number) => history[i]?.[0]?.raw;

export function Hero({ prices, history }: { prices: (FeedPrice | null)[]; history: PricePoint[][] }) {
  const live = prices.filter(Boolean).length;
  return (
    <section className="relative overflow-hidden">
      <div className="relative mx-auto max-w-[1400px] px-4 sm:px-6 pt-10 sm:pt-16 pb-6 lg:pb-14 grid lg:grid-cols-[1fr_1.05fr] items-center gap-6 lg:gap-4">
        {/* copy */}
        <div className="relative z-10 text-center lg:text-left">
          <div className="rise flex flex-wrap items-center justify-center lg:justify-start gap-2">
            <span className="chip chip-brand num text-[11px] uppercase tracking-[0.14em]">Market poker</span>
            <span className="chip num text-[11px] text-ink-300">
              <span className="w-1.5 h-1.5 rounded-full bg-accent shadow-[0_0_8px_rgba(166,240,140,0.9)]" />
              {live ? `${live} live prices` : "connecting to prices…"}
            </span>
          </div>
          <h1 className="rise mt-6 text-[2.7rem] leading-[1.02] sm:text-6xl lg:text-[4.6rem] font-semibold text-ink-50" style={{ animationDelay: "60ms" }}>
            poker where
            <br />
            the cards are <span className="text-grad">tokens.</span>
          </h1>
          <p className="rise mx-auto lg:mx-0 mt-5 max-w-md text-base sm:text-lg text-ink-300 leading-relaxed" style={{ animationDelay: "120ms" }}>
            Get three crypto tokens, face down. Bet on your hand. When the timer runs out, the hand whose tokens rose the most wins the pot.
          </p>
          <div className="rise mt-7 flex flex-wrap items-center justify-center lg:justify-start gap-3" style={{ animationDelay: "180ms" }}>
            <a href="#play" className="btn-primary rounded-full px-7 py-3.5 text-sm sm:text-base">
              start playing
            </a>
            <a href="#how" className="btn-ghost rounded-full px-6 py-3.5 text-sm sm:text-base font-medium">
              see how it works
            </a>
          </div>
          <dl className="rise mt-9 hidden sm:flex justify-center lg:justify-start gap-8" style={{ animationDelay: "240ms" }}>
            {[
              ["16", "tokens in the deck"],
              ["3", "betting rounds"],
              ["1–5 min", "per hand"],
            ].map(([v, l]) => (
              <div key={l}>
                <dt className="font-display text-3xl font-semibold text-ink-50 tracking-[-0.03em]">{v}</dt>
                <dd className="text-xs text-ink-400 mt-0.5">{l}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* the card fan, over a green glow and rings */}
        <div className="relative min-h-[300px] sm:min-h-[400px] lg:min-h-[500px] flex items-center justify-center">
          <div className="rings w-[640px] h-[640px] sm:w-[900px] sm:h-[900px] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" aria-hidden />
          {FLOAT.map((f) => {
            const i = TOKENS.findIndex((t) => t.symbol === f.sym);
            return (
              <div
                key={f.sym}
                className={`floaty hidden lg:grid absolute ${f.cls} place-items-center w-14 h-14 rounded-2xl surface`}
                style={{ ["--rot" as string]: `${f.rot}deg`, animationDelay: f.delay }}
                aria-hidden
              >
                <TokenGlyph index={i} size={30} />
              </div>
            );
          })}
          <div className="relative flex justify-center pt-6 [perspective:1200px] scale-[0.8] sm:scale-100 lg:scale-[0.86] xl:scale-100 origin-center">
            {FAN.map((idx, k) => {
              const p = FAN_POS[k];
              const live = prices[idx]?.raw;
              const start = sessionStart(history, idx);
              return (
                <div
                  key={idx}
                  className={`-mx-9 sm:-mx-7 ${k === 0 || k === 4 ? "hidden sm:block" : ""}`}
                  style={{ zIndex: p.z, transform: `translateX(${p.x}px) translateY(${p.y}px) rotate(${p.rot}deg)`, transformOrigin: "50% 120%" }}
                >
                  <div className="rise" style={{ animationDelay: `${240 + k * 70}ms` }}>
                    <div className="floaty" style={{ animationDelay: `${k * 0.6}s`, animationDuration: `${6 + k}s` }}>
                      <TokenCard index={idx} start={start} live={live} size="xl" lift highlight={k === 2} caption="Live oracle price" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="relative text-center lg:text-right mx-auto max-w-[1400px] text-[11px] text-ink-400 pb-3 px-4 sm:px-6">Prices from the on-chain price oracle. % change since you opened this page.</p>
    </section>
  );
}

/** Every token in the deck scrolling by, with live price and change since this page opened. */
export function Ticker({ prices, history }: { prices: (FeedPrice | null)[]; history: PricePoint[][] }) {
  const items = (dup: boolean) => TOKENS.map((t) => {
    const p = prices[t.index];
    const s = sessionStart(history, t.index);
    const pct = p && s ? pctChange(s, p.raw) : null;
    return (
      <span key={`${dup ? "d" : "a"}${t.index}`} className="chip shrink-0 !py-1 !pl-1 !pr-3" aria-hidden={dup || undefined}>
        <TokenGlyph index={t.index} size={20} />
        <span className="text-xs font-semibold text-ink-100">{t.symbol}</span>
        <span className="num text-xs text-ink-50">{p ? fmtPrice(p.price) : "—"}</span>
        {pct !== null && <span className={`num text-[11px] ${pct > 0 ? "text-up" : pct < 0 ? "text-down" : "text-ink-400"}`}>{fmtPct(pct, 2)}</span>}
      </span>
    );
  });
  return (
    <div className="mb-12 sm:mb-14 border-y border-white/[0.05] bg-ink-950/60 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)]" aria-label="Live token prices">
      <div className="marquee flex w-max gap-2.5 py-2.5 px-2">
        {items(false)}
        {items(true)}
      </div>
    </div>
  );
}
