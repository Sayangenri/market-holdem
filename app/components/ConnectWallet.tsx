"use client";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useWallet, Wallet } from "@solana/wallet-adapter-react";
import { WalletName, WalletReadyState } from "@solana/wallet-adapter-base";
import { usePlayer } from "@/lib/providers";

/**
 * The connect sheet. Lists every wallet the browser exposes through Wallet Standard (Phantom,
 * Backpack, Solflare, OKX, Glow, Coinbase, … whatever is installed), install links for the three
 * main Solana wallets, "open in the app" deep links on phones, and the instant test wallet.
 *
 * Links checked on the wallets' own sites (2026-12-20): phantom.com/download,
 * backpack.exchange/download (backpack.app/download redirects there), solflare.com/download;
 * browse deep links phantom.com/ul/browse/<url>?ref=<ref> (docs.phantom.com) and
 * solflare.com/ul/v1/browse/<url>?ref=<ref> (docs.solflare.com).
 */
const POPULAR: { name: string; install: string; browse?: (url: string, ref: string) => string; blurb: string }[] = [
  {
    name: "Phantom",
    install: "https://phantom.com/download",
    browse: (u, r) => `https://phantom.com/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(r)}`,
    blurb: "The most popular Solana wallet",
  },
  { name: "Backpack", install: "https://backpack.exchange/download", blurb: "Wallet and exchange in one" },
  {
    name: "Solflare",
    install: "https://solflare.com/download",
    browse: (u, r) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(r)}`,
    blurb: "Solana-native, with Ledger support",
  },
];

interface ConnectCtx {
  open(): void;
  close(): void;
}
const Ctx = createContext<ConnectCtx | null>(null);

export function useConnect() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConnect outside ConnectProvider");
  return c;
}

const isMobile = () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

export function ConnectProvider({ children, walletError, clearError }: { children: ReactNode; walletError: string | null; clearError(): void }) {
  const [isOpen, setOpen] = useState(false);
  const value = useMemo(() => ({ open: () => setOpen(true), close: () => setOpen(false) }), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      {isOpen && <ConnectSheet onClose={() => (setOpen(false), clearError())} walletError={walletError} />}
    </Ctx.Provider>
  );
}

function ConnectSheet({ onClose, walletError }: { onClose(): void; walletError: string | null }) {
  const { wallets, select, connect, wallet, connecting, connected } = useWallet();
  const { setBurner, player } = usePlayer();
  const [pending, setPending] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  useEffect(() => setMobile(isMobile()), []);

  const detected = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const missing = POPULAR.filter((p) => !detected.some((w) => w.adapter.name === p.name));

  // close once the chosen wallet is connected
  useEffect(() => {
    if (pending && connected && wallet?.adapter.name === pending) onClose();
  }, [pending, connected, wallet, onClose]);

  // Escape closes
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const choose = useCallback(
    async (w: Wallet) => {
      setPending(w.adapter.name);
      setBurner(false);
      if (wallet?.adapter.name === w.adapter.name) {
        await connect().catch(() => {});
      } else {
        select(w.adapter.name as WalletName); // autoConnect connects as soon as it is selected
      }
    },
    [wallet, select, connect, setBurner],
  );

  const here = typeof window !== "undefined" ? window.location.href : "";
  const ref = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="fixed inset-0 z-50 grid place-items-end sm:place-items-center bg-black/70 backdrop-blur-md" onClick={onClose} role="dialog" aria-modal="true" aria-label="Connect a wallet">
      <div
        className="rise surface-glow w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-ink-50">Connect a <span className="text-grad">wallet</span></h2>
            <p className="text-xs text-ink-300 mt-1">Market Hold&apos;em runs on Solana devnet. Nothing here uses real money.</p>
          </div>
          <button onClick={onClose} className="btn-ghost rounded-full w-8 h-8 grid place-items-center text-ink-300" aria-label="Close">
            ✕
          </button>
        </div>

        {detected.length > 0 && (
          <div className="mt-5">
            <div className="eyebrow mb-2">In this browser</div>
            <div className="space-y-2">
              {detected.map((w) => {
                const busy = pending === w.adapter.name && connecting;
                return (
                  <button
                    key={w.adapter.name}
                    onClick={() => choose(w)}
                    disabled={connecting}
                    className="w-full flex items-center gap-3 rounded-2xl btn-ghost px-4 py-3 text-left hover:!border-accent/60 disabled:opacity-60"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={w.adapter.icon} alt="" width={32} height={32} className="rounded-lg" />
                    <span className="flex-1 font-medium text-ink-50">{w.adapter.name}</span>
                    <span className="chip chip-brand !py-0.5 text-xs">{busy ? "Approve in your wallet…" : "Connect"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {walletError && <div className="mt-3 rounded-xl border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">{walletError}</div>}

        {missing.length > 0 && (
          <div className="mt-5">
            <div className="eyebrow mb-2">
              {detected.length ? "Other wallets" : mobile ? "Open in a wallet app" : "Get a wallet"}
            </div>
            <div className="space-y-2">
              {missing.map((p) => {
                const deep = mobile && p.browse ? p.browse(here, ref) : null;
                return (
                  <a
                    key={p.name}
                    href={deep ?? p.install}
                    target={deep ? undefined : "_blank"}
                    rel="noreferrer"
                    className="flex items-center gap-3 rounded-2xl border border-white/[0.06] px-4 py-3 hover:border-white/20 hover:bg-white/[0.04] transition-colors"
                  >
                    <span className="grid place-items-center w-8 h-8 rounded-xl bg-white/[0.06] text-sm font-bold text-ink-100">{p.name[0]}</span>
                    <span className="flex-1">
                      <span className="block text-sm text-ink-100">{p.name}</span>
                      <span className="block text-[11px] text-ink-400">{p.blurb}</span>
                    </span>
                    <span className="text-xs text-ink-300">{deep ? "Open app ↗" : "Install ↗"}</span>
                  </a>
                );
              })}
            </div>
            {!detected.length && !mobile && <p className="text-[11px] text-ink-400 mt-2">After installing, reload this page and it will appear above.</p>}
          </div>
        )}

        <div className="mt-5 rounded-3xl p-4 text-white relative overflow-hidden" style={{ background: "linear-gradient(140deg, rgba(91,140,255,0.28), rgba(138,107,255,0.22) 55%, rgba(193,107,255,0.18))", boxShadow: "inset 0 0 0 1px rgba(160,160,255,0.3), inset 0 1px 0 rgba(255,255,255,0.15)" }}>
          <div className="text-sm font-bold text-ink-50">Just want to try it?</div>
          <p className="text-xs text-ink-300 mt-1 leading-relaxed">
            Play instantly with a test wallet kept in this browser. No install, no popups. Fine for devnet; don&apos;t keep anything valuable in it.
          </p>
          <button
            onClick={() => {
              setBurner(true);
              onClose();
            }}
            className="btn-primary mt-3 w-full rounded-full py-3 text-sm"
          >
            {player?.kind === "burner" ? "Keep using the test wallet" : "Use a test wallet"}
          </button>
        </div>

        <p className="text-[11px] text-ink-400 mt-4 leading-relaxed">
          Tip: wallets often hide devnet balances unless you turn on their testnet or developer setting. The game works either way.
        </p>
      </div>
    </div>
  );
}
