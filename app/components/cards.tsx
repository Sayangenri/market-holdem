"use client";
import { useState } from "react";
import { TOKENS } from "@market-holdem/sdk";
import { TOKEN_LOGOS, TOKEN_NAMES, TOKEN_THEME } from "@/lib/logos";
import { fmtPct, fmtPrice, human, pctChange } from "@/lib/format";
import { LogoMark } from "./Logo";

/** A deterministic hue per token so cards are recognisable at a glance. */
export const tokenHue = (i: number) => (i * 137.5 + 30) % 360;

export function TokenGlyph({ index, size = 28 }: { index: number; size?: number }) {
  const t = TOKENS[index];
  const hue = tokenHue(index);
  const [broken, setBroken] = useState(false);
  const logo = TOKEN_LOGOS[t.symbol];
  if (logo && !broken)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logo}
        alt={t.symbol}
        width={size}
        height={size}
        loading="lazy"
        onError={() => setBroken(true)}
        className="rounded-full shrink-0 bg-ink-800 object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <div
      className="grid place-items-center rounded-full font-semibold text-ink-950 shrink-0"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.34,
        background: `radial-gradient(circle at 30% 25%, hsl(${hue} 90% 78%), hsl(${hue} 70% 52%))`,
      }}
    >
      {t.symbol.slice(0, 3)}
    </div>
  );
}

type Size = "sm" | "md" | "lg" | "xl";
const DIMS: Record<Size, string> = { sm: "w-16 h-22 rounded-xl", md: "w-24 h-32 rounded-2xl", lg: "w-36 h-48 rounded-[22px]", xl: "w-44 h-60 sm:w-48 sm:h-64 rounded-[26px]" };

/** CSS variables for a token's card gradient. */
export const tokenVars = (index: number) => {
  const [c1, c2] = TOKEN_THEME[TOKENS[index].symbol] ?? [`hsl(${tokenHue(index)} 70% 55%)`, `hsl(${(tokenHue(index) + 40) % 360} 70% 40%)`];
  return { "--c1": c1, "--c2": c2 } as React.CSSProperties;
};

/**
 * A token as a premium card: brand gradient, gloss, a payment-card chip, logo badge, live price
 * and % change. `start`/`live` are oracle prices in raw units; `caption` overrides the start line.
 */
export function TokenCard({
  index,
  start,
  live,
  size = "md",
  highlight,
  caption,
  lift,
}: {
  index: number;
  start?: bigint;
  live?: bigint;
  size?: Size;
  highlight?: boolean;
  caption?: string;
  lift?: boolean;
}) {
  const t = TOKENS[index];
  const pct = start && live ? pctChange(start, live) : null;
  const tone = pct === null ? "text-white/80" : pct > 0 ? "text-up" : pct < 0 ? "text-down" : "text-white/80";
  const cls = `tcard tcard-shadow ${DIMS[size]} ${highlight ? "tcard-hl" : ""} ${lift ? "tcard-lift" : ""} shrink-0 flex flex-col justify-between`;
  if (size === "sm")
    return (
      <div className={`${cls} p-1.5`} style={tokenVars(index)}>
        <div className="flex items-start justify-between gap-0.5 min-w-0">
          <span className="font-display font-semibold tracking-[-0.02em] text-[10px] leading-none truncate">{t.symbol}</span>
          <TokenGlyph index={index} size={14} />
        </div>
        <div className="emv w-4 h-3 opacity-90" />
        <div className={`pct-pill num text-[9px] leading-none px-1 py-0.5 self-start ${tone}`}>{pct === null ? "·" : fmtPct(pct, 2)}</div>
      </div>
    );
  const big = size === "lg" || size === "xl";
  return (
    <div className={`${cls} ${size === "xl" ? "p-4" : big ? "p-3" : "p-2.5"}`} style={tokenVars(index)}>
      <div className="flex items-start justify-between gap-1 min-w-0">
        <div className="min-w-0">
          <div className={`font-display font-semibold tracking-[-0.02em] leading-none truncate ${size === "xl" ? "text-2xl" : big ? "text-lg" : "text-sm"}`}>{t.symbol}</div>
          {big && <div className="text-[11px] text-white/75 mt-1 truncate">{TOKEN_NAMES[t.symbol] ?? t.symbol}</div>}
        </div>
        <span className="rounded-full bg-white/20 p-0.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.35)] shrink-0">
          <TokenGlyph index={index} size={size === "xl" ? 30 : big ? 24 : 18} />
        </span>
      </div>
      <div className={`emv ${size === "xl" ? "w-10 h-7" : big ? "w-8 h-6" : "w-6 h-4.5"}`} />
      <div className="space-y-1 min-w-0">
        {caption ? (
          <div className="text-[10px] text-white/70 leading-tight truncate">{caption}</div>
        ) : (
          start !== undefined &&
          start > 0n &&
          size !== "md" && (
            <div className="num text-[10px] text-white/70 leading-tight truncate">
              start {fmtPrice(human(index, start))}
            </div>
          )
        )}
        <div className={`num font-semibold leading-tight truncate ${size === "xl" ? "text-lg" : big ? "text-base" : "text-xs"}`}>{live ? fmtPrice(human(index, live)) : "—"}</div>
        <div className={`pct-pill num inline-block font-semibold px-1.5 py-0.5 ${size === "xl" ? "text-sm" : big ? "text-xs" : "text-[10px]"} ${tone}`}>
          {pct === null ? "·" : fmtPct(pct, big ? 3 : 2)}
        </div>
      </div>
    </div>
  );
}

export function CardBack({ size = "md", label = true }: { size?: Size; label?: boolean }) {
  return (
    <div className={`card-back ${DIMS[size]} grid place-items-center overflow-hidden`}>
      <div className="text-center">
        <div className={`mx-auto grid place-items-center rounded-full bg-accent/[0.06] shadow-[inset_0_0_0_1px_rgba(166,240,140,0.28)] text-accent/80 ${size === "sm" ? "w-7 h-7" : "w-11 h-11"}`}>
          <LogoMark tile={false} size={size === "sm" ? 18 : 28} />
        </div>
        {label && size !== "sm" && <div className="text-[10px] text-ink-300 mt-1.5 leading-tight">🔒 hidden in TEE</div>}
      </div>
    </div>
  );
}

/** Flippable card: back until `revealed`, then the face. */
export function FlipCard({ revealed, delayMs = 0, children, size = "md" }: { revealed: boolean; delayMs?: number; children: React.ReactNode; size?: Size }) {
  return (
    <div className="flip">
      <div className={`flip-inner relative ${revealed ? "flipped" : ""}`} style={{ transitionDelay: `${delayMs}ms` }}>
        <div className="flip-face">
          <CardBack size={size} />
        </div>
        <div className="flip-face flip-back-face absolute inset-0">{children}</div>
      </div>
    </div>
  );
}

export function Sparkline({ points, width = 84, height = 24, start }: { points: number[]; width?: number; height?: number; start?: number }) {
  if (points.length < 2) return <svg width={width} height={height} />;
  const lo = Math.min(...points, start ?? Infinity);
  const hi = Math.max(...points, start ?? -Infinity);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (points.length - 1)) * width;
  const y = (v: number) => height - 2 - ((v - lo) / span) * (height - 4);
  const d = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = points[points.length - 1];
  const ref = start ?? points[0];
  const color = last > ref ? "var(--color-up)" : last < ref ? "var(--color-down)" : "var(--color-ink-400)";
  return (
    <svg width={width} height={height} className="overflow-visible">
      {start !== undefined && <line x1={0} x2={width} y1={y(start)} y2={y(start)} stroke="var(--color-ink-600)" strokeDasharray="2 3" />}
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );
}
