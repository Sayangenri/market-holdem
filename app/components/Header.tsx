"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { formatUsdc } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { explorerAddr, short } from "@/lib/format";
import { useConnect } from "./ConnectWallet";

export function useBalance() {
  const { player } = usePlayer();
  const [bal, setBal] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!player) {
      setBal(null);
      return;
    }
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

/** The wallet's devnet USDC (the mint the program config accepts). */
export function useUsdc() {
  const { player } = usePlayer();
  const [usdc, setUsdc] = useState<bigint | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!player) {
      setUsdc(null);
      return;
    }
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
  const { player, walletIcon, disconnect } = usePlayer();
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
      setMsg({ text: "1 devnet SOL added" });
    } catch (e: any) {
      setMsg({ text: "The devnet faucet is busy. Try again in a minute, or use faucet.solana.com.", bad: true });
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
  const lowSol = bal !== null && bal < 0.05 * LAMPORTS_PER_SOL;

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 backdrop-blur">
      <div className="mx-auto max-w-[1400px] px-4 sm:px-5 h-14 flex items-center gap-3">
        <Link href="/" className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-accent grid place-items-center text-ink-950 font-black text-sm">M</div>
          <span className="font-semibold tracking-tight text-ink-50 hidden sm:inline">Market Hold&apos;em</span>
        </Link>
        <span className="text-[10px] uppercase tracking-[0.2em] rounded-full border border-ink-600 px-2 py-0.5 text-ink-300">devnet</span>
        <nav className="hidden md:flex items-center gap-4 ml-4 text-sm text-ink-300">
          <Link href="/#play" className="hover:text-ink-50">Play</Link>
          <Link href="/#tables" className="hover:text-ink-50">Open tables</Link>
          <Link href="/#how" className="hover:text-ink-50">How it works</Link>
        </nav>
        <div className="flex-1" />
        {msg && <span className={`text-[11px] hidden md:block ${msg.bad ? "text-down" : "text-up"}`}>{msg.text}</span>}
        {player ? (
          <div className="relative" ref={ref}>
            <button
              onClick={() => setMenu((m) => !m)}
              className="flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 pl-2 pr-3 py-1.5 hover:border-ink-500"
              aria-haspopup="menu"
              aria-expanded={menu}
            >
              {walletIcon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={walletIcon} alt="" width={20} height={20} className="rounded" />
              ) : (
                <span className="grid place-items-center w-5 h-5 rounded bg-accent/20 text-[11px]">🧪</span>
              )}
              <span className="num text-xs text-ink-50">{short(player.pubkey)}</span>
              <span className="hidden lg:flex items-center gap-2 border-l border-ink-700 pl-2 ml-1">
                <span className={`num text-xs ${lowSol ? "text-down" : "text-ink-300"}`}>{bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(2)} SOL</span>
                <span className="num text-xs text-ink-300">{usdc === null ? "…" : formatUsdc(usdc)} USDC</span>
              </span>
              <span className="text-ink-400 text-[10px]">▾</span>
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 mt-2 w-72 rounded-2xl border border-ink-700 bg-ink-900 p-2 shadow-2xl">
                <div className="px-3 py-2">
                  <div className="text-[11px] text-ink-400">{player.kind === "burner" ? "Test wallet (kept in this browser)" : player.label}</div>
                  <div className="num text-xs text-ink-100 break-all mt-0.5">{player.pubkey.toBase58()}</div>
                </div>
                <div className="grid grid-cols-2 gap-2 px-3 py-2">
                  <div className="rounded-xl bg-ink-850 p-2.5">
                    <div className="text-[10px] text-ink-400">devnet SOL · fees</div>
                    <div className={`num text-sm ${lowSol ? "text-down" : "text-ink-50"}`}>{bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(3)}</div>
                  </div>
                  <div className="rounded-xl bg-ink-850 p-2.5">
                    <div className="text-[10px] text-ink-400">devnet USDC · buy-ins</div>
                    <div className="num text-sm text-ink-50">{usdc === null ? "…" : formatUsdc(usdc)}</div>
                  </div>
                </div>
                <MenuItem onClick={airdrop} disabled={dropping}>{dropping ? "Requesting devnet SOL…" : "Get 1 devnet SOL (free)"}</MenuItem>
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
          <button onClick={open} className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-ink-950 hover:brightness-110">
            Connect wallet
          </button>
        )}
      </div>
      {player && lowSol && (
        <div className="border-t border-down/30 bg-down/10 text-center text-xs text-ink-100 py-1.5 px-4">
          You need a little devnet SOL for network fees.{" "}
          <button onClick={airdrop} disabled={dropping} className="underline text-ink-50">
            {dropping ? "Requesting…" : "Get 1 free devnet SOL"}
          </button>
        </div>
      )}
    </header>
  );
}

function MenuItem({ children, onClick, href, disabled, danger }: { children: React.ReactNode; onClick?: () => void; href?: string; disabled?: boolean; danger?: boolean }) {
  const cls = `block w-full text-left rounded-lg px-3 py-2 text-sm ${danger ? "text-down" : "text-ink-100"} hover:bg-ink-800 disabled:opacity-50`;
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
