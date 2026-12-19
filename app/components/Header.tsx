"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { usePlayer } from "@/lib/providers";
import { short } from "@/lib/format";

// The wallet button reads window state; render it client-side only.
const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), { ssr: false });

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

export function Header() {
  const { player, burnerOn, setBurner } = usePlayer();
  const { bal, refresh } = useBalance();
  const [dropping, setDropping] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const airdrop = async () => {
    if (!player) return;
    setDropping(true);
    setMsg(null);
    try {
      const sig = await player.client.base.requestAirdrop(player.pubkey, LAMPORTS_PER_SOL);
      await player.client.base.confirmTransaction(sig, "confirmed");
      refresh();
    } catch (e: any) {
      setMsg(`Airdrop failed (${String(e?.message ?? e).slice(0, 60)}). Try faucet.solana.com.`);
    } finally {
      setDropping(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 backdrop-blur">
      <div className="mx-auto max-w-[1400px] px-5 h-14 flex items-center gap-4">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gold grid place-items-center text-ink-950 font-black text-sm">M</div>
          <span className="font-semibold tracking-tight text-ink-50">
            Market Hold&apos;em
          </span>
        </Link>
        <span className="text-[10px] uppercase tracking-[0.2em] rounded-full border border-ink-600 px-2 py-0.5 text-ink-300">devnet</span>
        <div className="flex-1" />
        {msg && <span className="text-[11px] text-down hidden md:block">{msg}</span>}
        {player && (
          <div className="flex items-center gap-2 text-xs">
            <span className="num text-ink-300">{bal === null ? "…" : (bal / LAMPORTS_PER_SOL).toFixed(3)} SOL</span>
            <button
              onClick={airdrop}
              disabled={dropping}
              className="rounded-lg border border-ink-600 px-2 py-1 text-ink-300 hover:text-ink-50 hover:border-ink-400 disabled:opacity-50"
              title="Request 1 devnet SOL"
            >
              {dropping ? "airdropping…" : "+1 SOL"}
            </button>
          </div>
        )}
        {player?.kind === "burner" ? (
          <div className="flex items-center gap-2">
            <span className="rounded-lg border border-gold/40 bg-gold/10 px-2.5 py-1.5 text-xs text-gold num">🔥 {short(player.pubkey)}</span>
            <button onClick={() => setBurner(false)} className="text-[11px] text-ink-400 hover:text-ink-100">
              use a wallet
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {!burnerOn && !player && (
              <button onClick={() => setBurner(true)} className="text-[11px] text-ink-400 hover:text-ink-100" title="A throwaway devnet keypair kept in this browser">
                burner wallet
              </button>
            )}
            <WalletMultiButton style={{ height: 36, borderRadius: 10, fontSize: 13, padding: "0 14px" }} />
          </div>
        )}
      </div>
    </header>
  );
}
