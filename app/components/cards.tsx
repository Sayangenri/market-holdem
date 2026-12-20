"use client";
import { useState } from "react";
import { TOKENS } from "@market-holdem/sdk";
import { TOKEN_LOGOS } from "@/lib/logos";
import { fmtPct, fmtPrice, human, pctChange } from "@/lib/format";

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
        className="rounded-full shrink-0 bg-ink-800 ring-1 ring-white/10 object-cover"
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

export function TokenCard({
  index,
  start,
  live,
  size = "md",
  highlight,
}: {
  index: number;
  start?: bigint;
  live?: bigint;
  size?: "sm" | "md" | "lg";
  highlight?: boolean;
}) {
  const t = TOKENS[index];
  const pct = start && live ? pctChange(start, live) : null;
  const dims = size === "lg" ? "w-36 h-48" : size === "md" ? "w-24 h-32" : "w-16 h-22";
  const up = pct !== null && pct > 0;
  const down = pct !== null && pct < 0;
  return (
    <div
      className={`${dims} relative rounded-xl border bg-gradient-to-b from-ink-800 to-ink-900 p-2.5 flex flex-col justify-between overflow-hidden ${
        highlight ? "border-accent/70 shadow-[0_0_24px_-6px_rgba(134,162,255,0.5)]" : "border-ink-600"
      }`}
    >
      <div
        className="absolute -right-6 -top-6 w-20 h-20 rounded-full opacity-20 blur-xl"
        style={{ background: `hsl(${tokenHue(index)} 80% 60%)` }}
      />
      {size === "sm" ? (
        <div className="relative flex flex-col items-start gap-1 min-w-0">
          <TokenGlyph index={index} size={16} />
          <span className="font-semibold tracking-tight text-[10px] leading-none truncate max-w-full">{t.symbol}</span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-1 relative min-w-0">
          <span className={`font-semibold tracking-tight truncate ${size === "lg" ? "text-lg" : "text-sm"}`}>{t.symbol}</span>
          <TokenGlyph index={index} size={size === "lg" ? 30 : 22} />
        </div>
      )}
      {size === "sm" ? (
        <div className={`num text-[10px] ${up ? "text-up" : down ? "text-down" : "text-ink-300"}`}>
          {pct === null ? "" : fmtPct(pct, 2)}
        </div>
      ) : (
        <div className="relative space-y-1">
          {start !== undefined && start > 0n && (
            <div className="num text-[10px] text-ink-400 leading-tight">
              start <span className="text-ink-300">{fmtPrice(human(index, start))}</span>
            </div>
          )}
          <div className={`num leading-tight ${size === "lg" ? "text-base" : "text-xs"} text-ink-50`}>
            {live ? fmtPrice(human(index, live)) : "—"}
          </div>
          <div className={`num font-semibold ${size === "lg" ? "text-lg" : "text-sm"} ${up ? "text-up" : down ? "text-down" : "text-ink-300"}`}>
            {pct === null ? "·" : fmtPct(pct)}
          </div>
        </div>
      )}
    </div>
  );
}

export function CardBack({ size = "md", label = true }: { size?: "sm" | "md" | "lg"; label?: boolean }) {
  const dims = size === "lg" ? "w-36 h-48" : size === "md" ? "w-24 h-32" : "w-16 h-22";
  return (
    <div className={`${dims} card-back rounded-xl border border-ink-600 grid place-items-center`}>
      <div className="text-center">
        <div className={size === "sm" ? "text-sm" : "text-xl"}>🔒</div>
        {label && size !== "sm" && <div className="text-[10px] text-ink-300 mt-1 leading-tight">hidden in TEE</div>}
      </div>
    </div>
  );
}

/** Flippable card: back until `revealed`, then the face. */
export function FlipCard({ revealed, delayMs = 0, children, size = "md" }: { revealed: boolean; delayMs?: number; children: React.ReactNode; size?: "sm" | "md" | "lg" }) {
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
