"use client";
import "./polyfills";
import { ConnectionProvider, useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { DEVNET, keypairWallet, MarketHoldemClient, WalletSigner } from "@market-holdem/sdk";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { burner, teeTokenStore } from "./storage";

export interface Player {
  pubkey: PublicKey;
  kind: "wallet" | "burner";
  label: string;
  client: MarketHoldemClient;
}

interface Ctx {
  player: Player | null;
  /** A read-only client for spectators (no wallet). */
  reader: MarketHoldemClient;
  setBurner(on: boolean): void;
  burnerOn: boolean;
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

function makeClient(signer: WalletSigner) {
  const c = new MarketHoldemClient(signer);
  c.teeAuth.store = teeTokenStore;
  return c;
}

function PlayerProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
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

  const reader = useMemo(() => makeClient(readOnlySigner()), []);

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
      return { pubkey: wallet.publicKey, kind: "wallet", label: wallet.wallet?.adapter.name ?? "Wallet", client: makeClient(signer) };
    }
    if (burnerOn && burnerKp) {
      return { pubkey: burnerKp.publicKey, kind: "burner", label: "Burner (devnet)", client: makeClient(keypairWallet(burnerKp)) };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.connected, wallet.publicKey?.toBase58(), burnerOn, burnerKp?.publicKey.toBase58()]);

  return <PlayerCtx.Provider value={{ player, reader, setBurner, burnerOn }}>{children}</PlayerCtx.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  // Standard wallets (Phantom, Backpack, Solflare) register themselves via Wallet Standard.
  const wallets = useMemo(() => [], []);
  return (
    <ConnectionProvider endpoint={DEVNET.baseRpc}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <PlayerProvider>{children}</PlayerProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export function usePlayer() {
  const c = useContext(PlayerCtx);
  if (!c) throw new Error("usePlayer outside Providers");
  return c;
}
