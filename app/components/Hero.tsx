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
  { sym: "BTC", cls: "left-[4%] top-[18%]", rot: -10, delay: "0s" },
  { sym: "ETH", cls: "right-[5%] top-[12%]", rot: 12, delay: "1.4s" },
  { sym: "PYTH", cls: "right-[11%] top-[46%]", rot: -6, delay: "2.6s" },
  { sym: "RAY", cls: "left-[10%] top-[52%]", rot: 8, delay: "0.8s" },
];

const sessionStart = (history: PricePoint[][], i: number) => history[i]?.[0]?.raw;

export function Hero({ prices, history }: { prices: (FeedPrice | null)[]; history: PricePoint[][] }) {
  return (
    <section className="relative overflow-hidden">
      {/* floating glass tiles, desktop only */}
      {FLOAT.map((f) => {
        const i = TOKENS.findIndex((t) => t.symbol === f.sym);
        return (
          <div
            key={f.sym}
            className={`floaty hidden lg:grid absolute ${f.cls} place-items-center w-16 h-16 rounded-2xl surface`}
            style={{ ["--rot" as string]: `${f.rot}deg`, animationDelay: f.delay }}
            aria-hidden
          >
            <TokenGlyph index={i} size={34} />
          </div>
        );
      })}

      <div className="relative mx-auto max-w-4xl px-4 pt-12 sm:pt-16 text-center">
        <span className="rise chip chip-brand text-xs">
          <span className="text-[13px]">⚡</span> Live market prices · 16-token deck · devnet
        </span>
        <h1 className="rise mt-6 text-[2.6rem] leading-[1.02] sm:text-6xl lg:text-7xl font-extrabold text-ink-50" style={{ animationDelay: "60ms" }}>
          Poker where the cards
          <br />
          are <span className="text-grad">tokens.</span>
        </h1>
        <p className="rise mx-auto mt-5 max-w-xl text-base sm:text-lg text-ink-300 leading-relaxed" style={{ animationDelay: "120ms" }}>
          Get three crypto tokens, face down. Bet on your hand. When the timer runs out, the hand whose tokens rose the most wins the pot.
        </p>
        <div className="rise mt-7 flex flex-wrap items-center justify-center gap-3" style={{ animationDelay: "180ms" }}>
          <a href="#play" className="btn-primary rounded-full px-7 py-3.5 text-sm sm:text-base">
            Play now
          </a>
          <a href="#how" className="btn-ghost rounded-full px-6 py-3.5 text-sm sm:text-base font-semibold">
            How it works
          </a>
        </div>
      </div>

      {/* the card fan */}
      <div className="relative mx-auto mt-8 sm:mt-14 flex justify-center pb-4 sm:pb-16 [perspective:1200px] scale-[0.82] sm:scale-100 origin-top -mb-10 sm:mb-0">
        {FAN.map((idx, k) => {
          const p = FAN_POS[k];
          const live = prices[idx]?.raw;
          const start = sessionStart(history, idx);
          return (
            <div
              key={idx}
              className={`-mx-9 sm:-mx-6 ${k === 0 || k === 4 ? "hidden sm:block" : ""}`}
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
      <p className="text-center text-[11px] text-ink-400 -mt-4 pb-2 px-4">Prices from the on-chain price oracle. % change since you opened this page.</p>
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
    <div className="border-b border-white/[0.05] bg-ink-950/50 overflow-hidden" aria-label="Live token prices">
      <div className="marquee flex w-max gap-2.5 py-2.5 px-2">
        {items(false)}
        {items(true)}
      </div>
    </div>
  );
}
