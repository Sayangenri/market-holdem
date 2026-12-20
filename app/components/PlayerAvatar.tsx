"use client";
// One avatar style for every seat: two colours and an initial, derived from the
// player's address and drawn locally (no third-party avatar service).

const PALETTE = ["#a6f08c", "#55e9ab", "#ffcf6e", "#7fd8c4", "#ff9f7a", "#5bd0ff", "#ff7ab8", "#9be86b"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function PlayerAvatar({ seed, name, size = 20 }: { seed: string; name: string; size?: number }) {
  const h = hash(seed);
  const from = PALETTE[h % PALETTE.length];
  const to = PALETTE[(h >>> 8) % PALETTE.length];
  const glyph = (name.match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase();
  return (
    <span
      className="grid place-items-center rounded-full font-semibold text-ink-950 shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.46, background: `linear-gradient(135deg, ${from}, ${to === from ? "#2b352f" : to})` }}
      aria-hidden
    >
      {glyph}
    </span>
  );
}
