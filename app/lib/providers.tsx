"use client";
import "./polyfills";
import { ConnectionProvider, useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletError } from "@solana/wallet-adapter-base";
import { ConnectProvider } from "@/components/ConnectWallet";
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { keypairWallet, MarketHoldemClient, WalletSigner } from "@market-holdem/sdk";
import { endpointsOf, type Net, netOfLocation, USDC_NET } from "./net";
import { currentSponsor } from "./sponsor";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { burner, teeTokenStore } from "./storage";
import { setExplorerNet } from "./format";

export interface Player {
  pubkey: PublicKey;
  kind: "wallet" | "burner";
  label: string;
  client: MarketHoldemClient;
}

interface Ctx {
  /** The network the page in front is on (the lobby's mode, or the open table's network). */
  net: Net;
  setNet(net: Net): void;
  /** The player on `net`: their wallet, or on devnet the browser test wallet. */
  player: Player | null;
  /** A read-only client for spectators (no wallet), on `net`. */
  reader: MarketHoldemClient;
  /** A test wallet is switched on but `net` is real money, where it is never used. */
  burnerBlocked: boolean;
  setBurner(on: boolean): void;
  burnerOn: boolean;
  /** Disconnect the wallet, or switch the test wallet off. */
  disconnect(): void;
  /** The connected wallet's icon (data URI), if any. */
  walletIcon: string | null;
}

const PlayerCtx = createContext<Ctx | null>(null);

/** Signs nothing: lets the SDK read chain state before a wallet is connected. */
function readOnlySigner(): WalletSigner {
  const publicKey = Keypair.generate().publicKey;
  const no = async () => {
    throw new Error("connect a wallet first");
  };
  return { publicKey, signTransaction: no as any, signAllTransactions: no as any, signMessage: no as any };
}

// Each network gets its own client (RPCs, TEE sign-in tokens, fee sponsor): nothing is shared.
function makeClient(net: Net, signer: WalletSigner, sponsored = false) {
  const c = new MarketHoldemClient(signer, endpointsOf(net));
  c.teeAuth.store = teeTokenStore(net);
  // The player's own base-layer transactions are fee-sponsored when /api/sponsor says it's on.
  if (sponsored) void currentSponsor(net).then((sp) => (c.sponsor = sp));
  return c;
}

function PlayerProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const [net, setNet] = useState<Net>(netOfLocation);
  const [burnerOn, setBurnerOn] = useState(false);
  const [burnerKp, setBurnerKp] = useState<Keypair | null>(null);

  useEffect(() => {
    const on = burner.enabled();
    setBurnerOn(on);
    if (on) setBurnerKp(burner.load() ?? burner.create());
  }, []);

  const setBurner = useCallback(
    (on: boolean) => {
      burner.setEnabled(on);
      setBurnerOn(on);
      if (on) {
        setBurnerKp(burner.load() ?? burner.create());
        if (wallet.connected) void wallet.disconnect();
      }
    },
    [wallet],
  );

  const reader = useMemo(() => makeClient(net, readOnlySigner()), [net]);

  const player = useMemo<Player | null>(() => {
    if (wallet.connected && wallet.publicKey && wallet.signTransaction) {
      const signer: WalletSigner = {
        publicKey: wallet.publicKey,
        signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => wallet.signTransaction!(tx),
        signAllTransactions: wallet.signAllTransactions
          ? <T extends Transaction | VersionedTransaction>(txs: T[]) => wallet.signAllTransactions!(txs)
          : undefined,
        signMessage: wallet.signMessage,
      };
      return { pubkey: wallet.publicKey, kind: "wallet", label: wallet.wallet?.adapter.name ?? "Wallet", client: makeClient(net, signer, true) };
    }
    // the browser test wallet is devnet-only: it is never used with real money
    if (burnerOn && burnerKp && net === "devnet") {
      return { pubkey: burnerKp.publicKey, kind: "burner", label: "Test wallet", client: makeClient(net, keypairWallet(burnerKp), true) };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net, wallet.connected, wallet.publicKey?.toBase58(), burnerOn, burnerKp?.publicKey.toBase58()]);
  const burnerBlocked = burnerOn && !wallet.connected && net !== "devnet";
  setExplorerNet(net);

  const disconnect = useCallback(() => {
    if (wallet.connected) void wallet.disconnect();
    if (burnerOn) setBurner(false);
  }, [wallet, burnerOn, setBurner]);
  const walletIcon = player?.kind === "wallet" ? (wallet.wallet?.adapter.icon ?? null) : null;

  return <PlayerCtx.Provider value={{ net, setNet, player, reader, burnerBlocked, setBurner, burnerOn, disconnect, walletIcon }}>{children}</PlayerCtx.Provider>;
}

/** Wallet errors in plain words: the connect sheet shows them. */
function explain(e: WalletError) {
  const m = `${e.name} ${e.message}`;
  if (/reject|denied|cancel/i.test(m)) return "You declined the request in your wallet. Try again when you're ready.";
  if (/NotReady|not installed/i.test(m)) return "That wallet isn't available in this browser. Install it, then reload.";
  if (/timeout/i.test(m)) return "The wallet didn't answer in time. Unlock it and try again.";
  return `The wallet reported: ${e.message || e.name}`;
}

export function Providers({ children }: { children: ReactNode }) {
  // Every installed Wallet Standard wallet (Phantom, Backpack, Solflare, OKX, Glow, Coinbase, …)
  // registers itself; no per-wallet adapters needed.
  const wallets = useMemo(() => [], []);
  const [walletError, setWalletError] = useState<string | null>(null);
  const onError = useCallback((e: WalletError) => setWalletError(explain(e)), []);
  return (
    <ConnectionProvider endpoint={endpointsOf(USDC_NET).baseRpc}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        <PlayerProvider>
          <ConnectProvider walletError={walletError} clearError={() => setWalletError(null)}>
            {children}
          </ConnectProvider>
        </PlayerProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export function usePlayer() {
  const c = useContext(PlayerCtx);
  if (!c) throw new Error("usePlayer outside Providers");
  return c;
}
