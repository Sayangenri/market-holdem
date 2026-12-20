"use client";
// "How a hand works": four steps, each with its own animated scene. Steps advance on their own
// while the section is on screen (paused on hover or focus), and any step can be picked by hand.
// Every price and % shown is a live oracle reading, measured from when this page opened.
import { useEffect, useRef, useState } from "react";
import { FeedPrice, TOKENS } from "@market-holdem/sdk";
import { fmtPct, pctChange } from "@/lib/format";
import type { PricePoint } from "@/lib/hooks";
import { CardBack, FlipCard, TokenCard } from "./cards";
import { PlayerAvatar } from "./PlayerAvatar";

const idx = (s: string) => TOKENS.findIndex((t) => t.symbol === s);
const MINE = ["SOL", "BONK", "JUP"].map(idx);
const RIVAL = ["WIF", "JTO", "RAY"].map(idx);
const STEP_MS = 5600;

const STEPS = [
  { title: "Get dealt", short: "Deal", body: "Three random tokens from a 16-token deck, dealt with verifiable randomness. Only you can see your hand." },
  { title: "Bet", short: "Bet", body: "Three rounds of check, bet, call, raise or fold. Bets are 1 unit in round one, 2 units after. No wallet popups." },
  { title: "Watch the market", short: "Market", body: "Live prices move every hand's score: the average % change of its three tokens since the hand started." },
  { title: "Showdown", short: "Showdown", body: "Cards flip. The best score among players still in wins the whole pot, paid out on-chain." },
];

type Props = { prices: (FeedPrice | null)[]; history: PricePoint[][] };

/** Average % change of a hand since this page's first price reading, or null until prices arrive. */
function handPct(hand: number[], prices: Props["prices"], history: Props["history"]) {
  const parts = hand.map((i) => {
    const s = history[i]?.[0]?.raw;
    const l = prices[i]?.raw;
    return s && l ? pctChange(s, l) : null;
  });
  return parts.every((x) => x !== null) ? (parts as number[]).reduce((a, b) => a + b, 0) / parts.length : null;
}

export function HowToPlay(props: Props) {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const running = visible && !paused;
  const next = () => setStep((s) => (s + 1) % STEPS.length);

  return (
    <section
      id="how"
      ref={ref}
      className="scroll-mt-24"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="eyebrow text-accent">How a hand works</div>
      <h2 className="mt-1 text-3xl sm:text-4xl font-semibold text-ink-50">
        four steps, <span className="text-grad">three minutes.</span>
      </h2>

      <div className="mt-6 grid lg:grid-cols-[1.25fr_1fr] gap-4 lg:gap-6 items-stretch">
        {/* stage */}
        <div className="surface-glow rounded-[28px] relative overflow-hidden min-h-[340px] sm:min-h-[380px] order-2 lg:order-1">
          <div className="rings w-[700px] h-[700px] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-70" aria-hidden />
          <div className="absolute top-4 left-5 flex items-center gap-2 z-10">
            <span className="num text-[11px] text-accent">0{step + 1}</span>
            <span className="num text-[11px] text-ink-400 uppercase tracking-[0.18em]">{STEPS[step].short}</span>
          </div>
          <div key={step} className="absolute inset-0 grid place-items-center pt-8">
            {step === 0 && <DealScene {...props} />}
            {step === 1 && <BetScene />}
            {step === 2 && <MarketScene {...props} />}
            {step === 3 && <ShowdownScene {...props} />}
          </div>
        </div>

        {/* steps */}
        <ol className="order-1 lg:order-2 grid grid-cols-4 lg:grid-cols-1 gap-2 lg:gap-2.5" role="tablist" aria-label="Steps">
          {STEPS.map((s, i) => {
            const on = i === step;
            return (
              <li key={s.title} className="contents">
                <button
                  role="tab"
                  aria-selected={on}
                  onClick={() => setStep(i)}
                  className={`group relative text-left rounded-2xl lg:rounded-3xl overflow-hidden px-1.5 sm:px-3 py-2.5 lg:px-5 lg:py-4 text-center lg:text-left transition-all duration-300 ${
                    on ? "tile-lime" : "surface hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-center lg:justify-start gap-2 lg:gap-3">
                    <span className={`num text-[11px] lg:text-xs hidden sm:inline ${on ? "text-accent" : "text-ink-400"}`}>0{i + 1}</span>
                    <span className={`font-display font-semibold text-xs sm:text-sm lg:text-lg tracking-[-0.02em] whitespace-nowrap ${on ? "text-ink-50" : "text-ink-300 group-hover:text-ink-100"}`}>
                      <span className="lg:hidden">{s.short}</span>
                      <span className="hidden lg:inline">{s.title}</span>
                    </span>
                  </div>
                  <p className={`hidden lg:block text-sm leading-relaxed overflow-hidden transition-all duration-500 ${on ? "max-h-24 mt-1.5 text-ink-300" : "max-h-0 text-ink-400"}`}>{s.body}</p>
                  {on && (
                    <span
                      key={`${step}-p`}
                      className="step-progress absolute left-0 bottom-0 h-[2px] bg-accent"
                      style={{ animationDuration: `${STEP_MS}ms`, animationPlayState: running ? "running" : "paused" }}
                      onAnimationEnd={next}
                    />
                  )}
                </button>
              </li>
            );
          })}
          <p className="col-span-4 lg:hidden text-sm text-ink-300 leading-relaxed px-1 pt-1" aria-live="polite">
            {STEPS[step].body}
          </p>
        </ol>
      </div>

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {["Hands stay private", "Provably fair deal", "No popups while betting", "Live market prices"].map((x) => (
          <span key={x} className="chip text-ink-100">
            <span className="text-accent">✓</span> {x}
          </span>
        ))}
      </div>
    </section>
  );
}

/* ---------- scenes ---------- */

function useAfter(ms: number) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return on;
}

/** Cards slide off the deck into a fan, then flip face up. */
function DealScene({ prices, history }: Props) {
  const flipped = useAfter(1300);
  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center gap-5 pb-8">
      <div className="relative" aria-hidden>
        {[2, 1].map((k) => (
          <div key={k} className="absolute" style={{ transform: `translate(${k * 3}px, ${-k * 3}px)` }}>
            <CardBack size="sm" label={false} />
          </div>
        ))}
        <div className="relative">
          <CardBack size="sm" label={false} />
        </div>
        <div className="num text-[10px] text-ink-400 mt-1.5 text-center">16-token deck</div>
      </div>
      <div className="flex items-end gap-2 sm:gap-3">
        {MINE.map((i, k) => (
          <div
            key={i}
            className="deal"
            style={{ ["--dx" as string]: `${(1 - k) * 108}px`, ["--dy" as string]: "-150px", ["--r" as string]: `${(k - 1) * 7}deg`, animationDelay: `${k * 170}ms` }}
          >
            <FlipCard revealed={flipped} delayMs={k * 120}>
              <TokenCard index={i} start={history[i]?.[0]?.raw} live={prices[i]?.raw} highlight={k === 1} />
            </FlipCard>
          </div>
        ))}
      </div>
      <div className={`absolute bottom-5 left-1/2 -translate-x-1/2 chip text-[11px] text-ink-300 transition-opacity duration-500 ${flipped ? "opacity-100" : "opacity-0"}`}>
        🔒 only you can see these
      </div>
    </div>
  );
}

const SEATS = [
  { name: "You", pos: "left-1/2 bottom-3 -translate-x-1/2", fx: "0px", fy: "90px", act: "raise to 2u", put: 2 },
  { name: "Vega", pos: "left-4 sm:left-8 top-1/2 -translate-y-1/2", fx: "-150px", fy: "0px", act: "call 2u", put: 2 },
  { name: "Orion", pos: "left-1/2 top-3 -translate-x-1/2", fx: "0px", fy: "-90px", act: "fold", put: 0 },
  { name: "Lyra", pos: "right-4 sm:right-8 top-1/2 -translate-y-1/2", fx: "150px", fy: "0px", act: "bet 1u", put: 1 },
];
const ORDER = [3, 0, 1, 2]; // round one: Lyra bets 1u, you raise to 2u, Vega calls, Orion folds

/** Seats act in turn; each bet slides chips into the pot. */
function BetScene() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((x) => Math.min(x + 1, ORDER.length)), 900);
    return () => clearInterval(t);
  }, []);
  const acted = ORDER.slice(0, n);
  const pot = acted.reduce((a, s) => a + SEATS[s].put, 0);
  return (
    <div className="relative w-full h-full">
      <div className="absolute inset-[18%_14%] rounded-[999px] felt" aria-hidden />
      {SEATS.map((s, i) => {
        const did = acted.includes(i);
        const turn = ORDER[n] === i;
        return (
          <div key={s.name} className={`absolute ${s.pos} flex flex-col items-center gap-1 z-10`}>
            <div className={`rounded-full p-0.5 ${turn ? "to-act bg-accent/30" : ""} ${did && s.act === "fold" ? "opacity-40" : ""}`}>
              <PlayerAvatar seed={s.name} name={s.name} size={34} />
            </div>
            <span className="text-[11px] text-ink-300">{s.name}</span>
            <span className={`chip !py-0 num text-[10px] transition-all duration-300 ${did ? "opacity-100 scale-100" : "opacity-0 scale-75"} ${s.act === "fold" ? "text-ink-400" : "chip-brand"}`}>{s.act}</span>
          </div>
        );
      })}
      {/* pot + chips flying in */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center z-10">
        <div className="relative w-16 h-10 mx-auto">
          {acted
            .filter((s) => SEATS[s].put > 0)
            .map((s, k) => (
              <span
                key={s}
                className="chip-fly absolute left-1/2 top-1/2 w-6 h-6 -ml-3 -mt-3 rounded-full"
                style={{
                  ["--fx" as string]: SEATS[s].fx,
                  ["--fy" as string]: SEATS[s].fy,
                  translate: `${(k - 1) * 9}px ${-k * 3}px`,
                  background: "radial-gradient(circle at 35% 30%, #e6ffd6, #a6f08c 45%, #2f9a63)",
                  boxShadow: "inset 0 0 0 3px rgba(8,19,10,0.35), 0 4px 10px rgba(0,0,0,0.5)",
                }}
              />
            ))}
        </div>
        <div className="num text-[10px] text-ink-400 uppercase tracking-[0.2em] mt-1">pot</div>
        <div className="font-display text-3xl font-semibold text-grad tabular-nums">{pot}u</div>
      </div>
    </div>
  );
}

/** The hand's score line draws in from live prices, with each token's own move. */
function MarketScene({ prices, history }: Props) {
  const score = handPct(MINE, prices, history);
  // the hand's score at each price reading this page has seen
  const len = Math.min(...MINE.map((i) => history[i]?.length ?? 0));
  const series: number[] = [];
  for (let k = 0; k < len; k++) {
    const vals = MINE.map((i) => pctChange(history[i][0].raw, history[i][k].raw));
    series.push(vals.reduce((a, b) => a + b, 0) / vals.length);
  }
  const W = 320;
  const H = 110;
  const lo = Math.min(0, ...series);
  const hi = Math.max(0, ...series);
  const span = hi - lo || 1;
  const pts = series.map((v, k) => [series.length > 1 ? (k / (series.length - 1)) * W : 0, H - 6 - ((v - lo) / span) * (H - 12)]);
  const d = pts.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const zeroY = H - 6 - ((0 - lo) / span) * (H - 12);
  const up = (score ?? 0) >= 0;
  return (
    <div className="w-full max-w-md px-5">
      <div className="flex items-end justify-between gap-3">
        <div className="flex gap-1.5">
          {MINE.map((i) => (
            <TokenCard key={i} index={i} start={history[i]?.[0]?.raw} live={prices[i]?.raw} size="sm" />
          ))}
        </div>
        <div className="text-right">
          <div className="num text-[10px] text-ink-400 uppercase tracking-[0.18em]">hand score</div>
          <div className={`num text-2xl sm:text-3xl font-semibold ${score === null ? "text-ink-400" : up ? "text-up" : "text-down"}`}>{score === null ? "…" : fmtPct(score, 4)}</div>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[110px] mt-4 overflow-visible" aria-label="Hand score since this page opened">
        <line x1="0" x2={W} y1={zeroY} y2={zeroY} stroke="var(--color-ink-600)" strokeDasharray="3 4" />
        {series.length > 1 ? (
          <>
            <path d={`${d}L${W},${H}L0,${H}Z`} fill={up ? "rgba(108,240,164,0.08)" : "rgba(255,107,114,0.07)"} className="fade-in" />
            <path d={d} pathLength={1} fill="none" stroke={up ? "var(--color-up)" : "var(--color-down)"} strokeWidth="2" strokeLinejoin="round" className="draw" />
          </>
        ) : (
          <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-ink-400 text-[11px]">
            collecting live prices…
          </text>
        )}
      </svg>
      <div className="mt-2 flex items-center justify-between text-[10px] num text-ink-400">
        <span>since you opened this page</span>
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" /> live oracle
        </span>
      </div>
    </div>
  );
}

/** Both hands flip; the better score glows and takes the pot. */
function ShowdownScene({ prices, history }: Props) {
  const flipped = useAfter(500);
  const decided = useAfter(1700);
  const me = handPct(MINE, prices, history);
  const them = handPct(RIVAL, prices, history);
  const winner = me === null || them === null ? null : me >= them ? 0 : 1;
  const hands = [
    { name: "You", cards: MINE, score: me },
    { name: "Lyra", cards: RIVAL, score: them },
  ];
  return (
    <div className="flex flex-col items-stretch gap-3 px-4 w-full max-w-[300px]">
      {hands.map((h, k) => {
        const won = decided && winner === k;
        return (
          <div key={h.name} className={`relative rounded-3xl p-3 sm:p-4 transition-all duration-500 ${won ? "tile-lime winner" : "surface"} ${decided && winner !== null && !won ? "opacity-60" : ""}`}>
            <div className="flex items-center justify-between gap-3 mb-2">
              <span className="flex items-center gap-1.5 text-xs text-ink-100">
                <PlayerAvatar seed={h.name} name={h.name} size={18} /> {h.name}
              </span>
              <span className={`num text-xs font-semibold ${h.score === null ? "text-ink-400" : h.score >= 0 ? "text-up" : "text-down"}`}>{h.score === null ? "…" : fmtPct(h.score, 4)}</span>
            </div>
            <div className="flex gap-1.5">
              {h.cards.map((i, j) => (
                <FlipCard key={i} revealed={flipped} delayMs={k * 260 + j * 120} size="sm">
                  <TokenCard index={i} start={history[i]?.[0]?.raw} live={prices[i]?.raw} size="sm" />
                </FlipCard>
              ))}
            </div>
            {won && <span className="pop absolute -top-3 right-3 chip chip-brand !bg-ink-900 num text-[11px]">wins the pot</span>}
          </div>
        );
      })}
    </div>
  );
}
