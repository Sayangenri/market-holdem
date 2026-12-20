// Market Hold'em logo: a lime tile holding a dark playing card, with a rising market line across
// its face — the cards are tokens and the market decides. One source for every place it appears.
import { useId } from "react";

/** The square mark on its own. `tile={false}` draws just the glyph in `currentColor`, for dark backgrounds. */
export function LogoMark({ size = 32, tile = true, className = "" }: { size?: number; tile?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="Market Hold'em" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={`lg${id}`} x1="6" y1="4" x2="60" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#d4f9bd" />
          <stop offset="0.45" stopColor="#a6f08c" />
          <stop offset="1" stopColor="#3fcf8e" />
        </linearGradient>
        <mask id={`mk${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#fff" />
          <path d="M17.5 42 L24.5 35.5 L29 39 L38 28.5" fill="none" stroke="#000" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        </mask>
      </defs>
      {tile && <rect x="0" y="0" width="64" height="64" rx="16" fill={`url(#lg${id})`} />}
      <LogoGlyph ink={tile ? "#08130a" : "currentColor"} mask={`url(#mk${id})`} />
    </svg>
  );
}

/** The card + market line, drawn in a 64×64 box; the line is cut out of the card by `mask`. */
function LogoGlyph({ ink, mask }: { ink: string; mask: string }) {
  return (
    <g>
      {/* back card, peeking out */}
      <rect x="25" y="11" width="23" height="33" rx="5" transform="rotate(14 36.5 27.5)" fill="none" stroke={ink} strokeWidth="3.2" opacity="0.45" />
      {/* front card, with the market line knocked out of its face */}
      <g mask={mask}>
        <rect x="15" y="17" width="25" height="35" rx="5.5" transform="rotate(-8 27.5 34.5)" fill={ink} />
      </g>
      {/* the line leaves the card as a rising arrow */}
      <path d="M38 28.5 L46.5 19" fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M40.5 18.2 L47.4 18.2 L47.4 25.1" fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

/** Mark + wordmark, as used in the header and footer. */
export function Logo({ size = 32, wordmark = true, className = "" }: { size?: number; wordmark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark size={size} />
      {wordmark && (
        <span className="font-display font-semibold tracking-[-0.03em] text-ink-50 leading-none" style={{ fontSize: size * 0.56 }}>
          market hold&apos;em
        </span>
      )}
    </span>
  );
}
