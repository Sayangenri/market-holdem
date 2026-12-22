import Link from "next/link";
import { Logo } from "./Logo";

const PROGRAM = "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ";
const X_URL = "https://x.com/marketholdem";
const REPO = "https://github.com/Sayangenri/market-holdem";

const PLAY = [
  ["/#play", "Play for USDC"],
  ["/?mode=practice#play", "Practice for free"],
  ["/#tables", "Open tables"],
  ["/rules", "Game rules"],
  ["/analytics", "Analytics"],
] as const;

const ONCHAIN = [
  [`https://explorer.solana.com/address/${PROGRAM}`, `Program ${PROGRAM.slice(0, 4)}…${PROGRAM.slice(-4)}`],
  ["https://mainnet-tee.magicblock.app", "Private rollup · mainnet-tee"],
  ["https://explorer.solana.com/address/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "USDC escrow on Solana"],
  [REPO, "Source on GitHub"],
] as const;

function XIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z" />
    </svg>
  );
}

const heading = "font-mono text-[11px] uppercase tracking-[0.2em] text-ink-400 mb-4";
const item = "inline-flex items-center gap-1.5 text-sm text-ink-200 hover:text-ink-50 transition-colors";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-white/[0.05] bg-ink-950/60">
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6 pt-12 pb-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1.2fr_1fr]">
          <div>
            <Link href="/" aria-label="Market Hold'em home">
              <Logo size={30} />
            </Link>
            <p className="mt-4 text-2xl font-semibold tracking-tight text-ink-50 leading-snug">
              Poker where the cards are <span className="text-grad">tokens.</span>
            </p>
            <p className="mt-2 text-sm text-ink-300">Real USDC on Solana mainnet. Free practice on devnet.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="chip !py-1 text-[11px] font-mono text-ink-200">Built on Solana</span>
              <span className="chip !py-1 text-[11px] font-mono text-ink-200">Powered by MagicBlock</span>
            </div>
          </div>

          <div>
            <div className={heading}>Play</div>
            <ul className="space-y-2.5">
              {PLAY.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className={item}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className={heading}>Onchain</div>
            <ul className="space-y-2.5">
              {ONCHAIN.map(([href, label]) => (
                <li key={href}>
                  <a href={href} target="_blank" rel="noopener noreferrer" className={item}>
                    {label} <span className="text-ink-500">↗</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className={heading}>Follow</div>
            <a
              href={X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 hover:border-accent/40 hover:bg-accent/[0.06] transition-colors"
            >
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-ink-50 text-ink-950">
                <XIcon className="h-4 w-4" />
              </span>
              <span className="leading-tight">
                <span className="block text-sm font-semibold text-ink-50">@marketholdem</span>
                <span className="block text-xs text-ink-400 group-hover:text-ink-200">Follow on X</span>
              </span>
            </a>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-white/[0.05] flex flex-col sm:flex-row gap-2 sm:items-center text-xs text-ink-400">
          <span>© {new Date().getFullYear()} Market Hold&apos;em</span>
          <span className="sm:ml-auto">AI players are labelled at every table. Play with what you can afford to lose.</span>
        </div>
      </div>
    </footer>
  );
}
