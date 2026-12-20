"use client";
// One avatar style for every seat: a two-colour disc with a poker or market icon, both derived
// from the player's address and drawn locally (no third-party avatar service).

const PALETTE = ["#a6f08c", "#55e9ab", "#ffcf6e", "#7fd8c4", "#ff9f7a", "#5bd0ff", "#ff7ab8", "#9be86b"];

/** 24×24 icon paths, filled with the dark ink colour. */
const ICONS: React.ReactNode[] = [
  // spade
  <path key="s" d="M12 3c-3.2 3.4-7 6-7 9.4A3.6 3.6 0 0 0 11 15c-.3 2.4-1.3 3.9-2.6 5h7.2c-1.3-1.1-2.3-2.6-2.6-5A3.6 3.6 0 0 0 19 12.4C19 9 15.2 6.4 12 3Z" />,
  // heart
  <path key="h" d="M12 20.5S3.5 15.3 3.5 9.4A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8.5 2.1c0 5.9-8.5 11.1-8.5 11.1Z" />,
  // diamond
  <path key="d" d="M12 2.5 19.5 12 12 21.5 4.5 12Z" />,
  // club
  <path key="c" d="M12 3a3.8 3.8 0 0 0-3.4 5.5A3.8 3.8 0 1 0 10.9 15c-.3 2.2-1.2 3.7-2.5 5h7.2c-1.3-1.3-2.2-2.8-2.5-5a3.8 3.8 0 1 0 2.3-6.5A3.8 3.8 0 0 0 12 3Z" />,
  // crown
  <path key="k" d="M3.5 7.5 8 11l4-6 4 6 4.5-3.5L19 18H5Z M5 19.5h14V21H5Z" />,
  // bolt
  <path key="b" d="M13.5 2.5 5 13.5h6l-1.5 8 9-11.5h-6Z" />,
  // rising chart
  <path key="u" d="M3 17.5 9 11.5l4 4 6.5-6.5V13H22V5h-8v2.5h3.9L13 12.4l-4-4-7.5 7.5Z" />,
  // gem
  <path key="g" d="M7 4h10l4 5.5L12 21 3 9.5Zm-1.2 5.5h4.4L12 17Zm6.6 0h4.4L13.8 17ZM9.5 8h5L12 5.5Z" fillRule="evenodd" />,
];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** `icon` (e.g. the seat number) picks the icon so players at one table never share one. */
export function PlayerAvatar({ seed, size = 20, className = "", icon: pick }: { seed: string; name?: string; size?: number; className?: string; icon?: number }) {
  const h = hash(seed);
  const from = PALETTE[h % PALETTE.length];
  const to = PALETTE[(h >>> 8) % PALETTE.length];
  const icon = ICONS[(pick ?? h >>> 16) % ICONS.length];
  return (
    <span
      className={`grid place-items-center rounded-full shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_6px_rgba(0,0,0,0.25)] ${className}`}
      style={{ width: size, height: size, background: `linear-gradient(135deg, ${from}, ${to === from ? "#2b352f" : to})` }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="#08130a" fillOpacity={0.82}>
        {icon}
      </svg>
    </span>
  );
}
