import Link from "next/link";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-white/[0.05] bg-ink-950/60">
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
        <Link href="/" aria-label="Market Hold'em home">
          <Logo size={28} />
        </Link>
        <nav className="sm:ml-auto flex items-center gap-1 text-xs text-ink-300">
          <Link href="/#play" className="rounded-full px-3 py-1.5 hover:text-ink-50 hover:bg-white/[0.05]">Play</Link>
          <Link href="/#how" className="rounded-full px-3 py-1.5 hover:text-ink-50 hover:bg-white/[0.05]">How it works</Link>
          <Link href="/rules" className="rounded-full px-3 py-1.5 hover:text-ink-50 hover:bg-white/[0.05]">Game rules</Link>
          <Link href="/analytics" className="rounded-full px-3 py-1.5 hover:text-ink-50 hover:bg-white/[0.05]">Analytics</Link>
          <Link href="/#tables" className="rounded-full px-3 py-1.5 hover:text-ink-50 hover:bg-white/[0.05]">Open tables</Link>
        </nav>
      </div>
    </footer>
  );
}
