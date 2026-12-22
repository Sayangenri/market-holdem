"use client";
import { useSponsored } from "@/lib/sponsor";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { formatUsdc } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { explorerAddr, short } from "@/lib/format";
import { useConnect } from "./ConnectWallet";
import { LogoMark } from "./Logo";

export function useBalance() {
  const { player } = usePlayer();
  const [bal, setBal] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!player) {
      setBal(null);
      return;
    }
    setBal(null); // never show another network's balance while this one loads
    let stop = false;
    const run = async () => {
      while (!stop) {
        const b = await player.client.base.getBalance(player.pubkey, "confirmed").catch(() => null);
        if (!stop && b !== null) setBal(b);
        await new Promise((r) => setTimeout(r, 8000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [player, nonce]);
  return { bal, refresh: () => setNonce((x) => x + 1) };
}

/** The wallet's USDC on the page's network (the mint that network's program config accepts). */
export function useUsdc() {
  const { player } = usePlayer();
  const [usdc, setUsdc] = useState<bigint | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!player) {
      setUsdc(null);
      return;
    }
    setUsdc(null);
    let stop = false;
    const run = async () => {
      while (!stop) {
        const v = await player.client.usdcBalance().catch(() => null);
        if (!stop && v !== null) setUsdc(v);
        await new Promise((r) => setTimeout(r, 8000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [player, nonce]);
  return { usdc, refresh: () => setNonce((x) => x + 1) };
}

export function Header() {
  const { player, walletIcon, disconnect, net } = usePlayer();
  const { open } = useConnect();
  const { bal, refresh } = useBalance();
  const { usdc } = useUsdc();
  const [menu, setMenu] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);

  const airdrop = async () => {
    if (!player) return;
    setDropping(true);
    try {
      const sig = await player.client.base.requestAirdrop(player.pubkey, LAMPORTS_PER_SOL);
      await player.client.base.confirmTransaction(sig, "confirmed");
      refresh();
      setMsg({ text: "1 SOL added" });
    } catch (e: any) {
      setMsg({ text: "The faucet is busy. Try again in a minute, or use faucet.solana.com.", bad: true });
    } finally {
      setDropping(false);
    }
  };
  const copy = async () => {
    if (!player) return;
    await navigator.clipboard.writeText(player.pubkey.toBase58()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const sponsored = useSponsored(net);
  const testNet = net === "devnet";
  // starting a game needs ~0.07 SOL when fees are not sponsored (dealer 0.05 + rent and fees)
  const lowSol = !sponsored && bal !== null && bal < 0.08 * LAMPORTS_PER_SOL;
  // at a table you are already seated: the dealer pays the game's steps, so the warning only distracts
  const atTable = usePathname()?.startsWith("/table/") ?? false;

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.05] bg-ink-950/75 backdrop-blur-xl">
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6 h-16 flex items-center gap-3">
        <Link href="/" className="flex items-center gap-2.5 shrink-0">
          <LogoMark size={32} className="drop-shadow-[0_6px_18px_rgba(166,240,140,0.35)]" />
          <span className="font-display font-semibold tracking-[-0.03em] text-ink-50 text-[17px] hidden sm:inline">market hold&apos;em</span>
        </Link>
        <nav className="hidden md:flex items-center gap-1 ml-4 text-sm text-ink-300 rounded-full border border-white/[0.07] bg-white/[0.03] p-1">
          <Link href="/#play" className="rounded-full px-3.5 py-1.5 hover:text-ink-50 hover:bg-white/[0.06] transition-colors">Play</Link>
          <Link href="/#tables" className="rounded-full px-3.5 py-1.5 hover:text-ink-50 hover:bg-white/[0.06] transition-colors">Open tables</Link>
          <Link href="/#how" className="rounded-full px-3.5 py-1.5 hover:text-ink-50 hover:bg-white/[0.06] transition-colors">How it works</Link>
          <Link href="/rules" className="rounded-full px-3.5 py-1.5 hover:text-ink-50 hover:bg-white/[0.06] transition-colors">Game rules</Link>
          <Link href="/analytics" className="rounded-full px-3.5 py-1.5 hover:text-ink-50 hover:bg-white/[0.06] transition-colors">Analytics</Link>
        </nav>
        <div className="flex-1" />
        {msg && (
          <div role="status" className={`rise fixed bottom-5 left-1/2 -translate-x-1/2 z-50 surface rounded-full px-4 py-2.5 text-sm shadow-2xl ${msg.bad ? "text-down" : "text-up"}`}>
            {msg.text}
          </div>
        )}
        {player ? (
          <div className="relative" ref={ref}>
            <button
              onClick={() => setMenu((m) => !m)}
              className="flex items-center gap-2 rounded-full btn-ghost pl-1.5 pr-3 py-1.5"
              aria-haspopup="menu"
              aria-expanded={menu}
            >
              {walletIcon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={walletIcon} alt="" width={24} height={24} className="rounded-full" />
              ) : (
                <span className="grid place-items-center w-6 h-6 rounded-full bg-white/10 text-[11px]">🧪</span>
              )}
              <span className="num text-xs text-ink-50">{short(player.pubkey)}</span>
              <span className="hidden lg:flex items-center gap-1.5 ml-1">
                <span className={`chip !py-0.5 text-[10px] uppercase tracking-wider ${testNet ? "text-ink-300" : "chip-brand"}`} title={testNet ? "Practice network: test funds only" : "Real money"}>
                  {testNet ? "devnet" : "mainnet"}
                </span>
                <span className={`chip !py-0.5 num text-xs ${lowSol ? "text-down" : "text-ink-300"}`}>{bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(2)} SOL</span>
                <span className="chip chip-brand !py-0.5 num text-xs">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#2775ca] grid place-items-center text-[8px] font-bold text-white">$</span>
                  {usdc === null ? "…" : formatUsdc(usdc)}
                </span>
              </span>
              <span className="text-ink-400 text-[10px]">▾</span>
            </button>
            {menu && (
              <div role="menu" className="rise absolute right-0 mt-2 w-[min(19rem,calc(100vw-2rem))] rounded-3xl surface-glow p-2 shadow-2xl">
                <div className="px-3 py-2">
                  <div className="text-[11px] text-ink-400">
                    {player.kind === "burner" ? "Test wallet (kept in this browser)" : player.label} · {testNet ? "devnet balances (test funds)" : "mainnet balances (real money)"}
                  </div>
                  <div className="num text-xs text-ink-100 break-all mt-0.5">{player.pubkey.toBase58()}</div>
                </div>
                <div className="grid grid-cols-2 gap-2 px-3 py-2">
                  <div className="rounded-2xl bg-white/[0.04] border border-white/[0.06] p-2.5">
                    <div className="text-[10px] text-ink-400">SOL · fees</div>
                    <div className={`num text-sm ${lowSol ? "text-down" : "text-ink-50"}`}>{bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(3)}</div>
                  </div>
                  <div className="rounded-2xl p-2.5 text-white tile-lime">
                    <div className="text-[10px] text-accent/80">USDC · buy-ins</div>
                    <div className="num text-sm font-semibold">{usdc === null ? "…" : formatUsdc(usdc)}</div>
                  </div>
                </div>
                {testNet && <MenuItem onClick={airdrop} disabled={dropping}>{dropping ? "Requesting SOL…" : "Get 1 SOL (free)"}</MenuItem>}
                <MenuItem onClick={copy}>{copied ? "Copied ✓" : "Copy address"}</MenuItem>
                <MenuItem href={explorerAddr(player.pubkey)}>View on Solana Explorer ↗</MenuItem>
                <MenuItem onClick={() => (setMenu(false), open())}>Switch wallet</MenuItem>
                <MenuItem onClick={() => (setMenu(false), disconnect())} danger>
                  {player.kind === "burner" ? "Stop using the test wallet" : "Disconnect"}
                </MenuItem>
              </div>
            )}
          </div>
        ) : (
          <button onClick={open} className="btn-primary rounded-full px-5 py-2 text-sm">
            Connect wallet
          </button>
        )}
      </div>
      <nav aria-label="Sections" className="md:hidden border-t border-white/[0.05] overflow-x-auto">
        <div className="flex items-center gap-1 px-3 py-1.5 text-[13px] text-ink-300 w-max">
          {[["/#play", "Play"], ["/#tables", "Open tables"], ["/#how", "How it works"], ["/rules", "Rules"], ["/analytics", "Analytics"]].map(([href, label]) => (
            <Link key={href} href={href} className="rounded-full px-3 py-1 hover:text-ink-50 hover:bg-white/[0.06] whitespace-nowrap">
              {label}
            </Link>
          ))}
        </div>
      </nav>
      {player && lowSol && !atTable && (
        <div className="border-t border-down/30 bg-down/10 text-center text-xs text-ink-100 py-1.5 px-4">
          You need a little SOL for network fees.{" "}
          {!testNet ? (
            "Add some to this wallet to start a game."
          ) : (
            <button onClick={airdrop} disabled={dropping} className="underline text-ink-50">
              {dropping ? "Requesting…" : "Get 1 free SOL"}
            </button>
          )}
        </div>
      )}
    </header>
  );
}

function MenuItem({ children, onClick, href, disabled, danger }: { children: React.ReactNode; onClick?: () => void; href?: string; disabled?: boolean; danger?: boolean }) {
  const cls = `block w-full text-left rounded-xl px-3 py-2 text-sm ${danger ? "text-down" : "text-ink-100"} hover:bg-white/[0.06] transition-colors disabled:opacity-50`;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={cls} role="menuitem">
      {children}
    </a>
  ) : (
    <button onClick={onClick} disabled={disabled} className={cls} role="menuitem">
      {children}
    </button>
  );
}
