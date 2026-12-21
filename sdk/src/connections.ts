// Connections: base layer, Magic Router, and the Private Ephemeral Rollup (TEE).
//
// The TEE only serves authenticated callers: `getAuthToken` has the wallet sign a challenge and
// returns a token that is appended as `?token=` to the RPC + websocket URLs. Private accounts (a
// player's Hand) are readable only through a connection authenticated as a permission member.
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { ConnectionMagicRouter, getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import { endpointsFor } from "./constants";

/** What the SDK needs from a wallet (wallet-adapter wallets and Keypairs both fit). */
export interface WalletSigner {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions?<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
  /** Required for TEE authentication. */
  signMessage?(message: Uint8Array): Promise<Uint8Array>;
}

export function keypairWallet(kp: Keypair): WalletSigner & { payer: Keypair } {
  return {
    payer: kp,
    publicKey: kp.publicKey,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
      if (tx instanceof Transaction) tx.partialSign(kp);
      else tx.sign([kp]);
      return tx;
    },
    async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
      for (const tx of txs) await this.signTransaction(tx);
      return txs;
    },
    async signMessage(message: Uint8Array) {
      return nacl.sign.detached(message, kp.secretKey);
    },
  };
}

export interface Endpoints {
  baseRpc: string;
  routerRpc: string;
  teeRpc: string;
  teeValidator: PublicKey;
}

export const defaultEndpoints = (): Endpoints => endpointsFor();

const wsUrl = (http: string) => http.replace(/^http/, "ws");

/** Caches one TEE auth token + connection per wallet, refreshing before expiry. */
export interface TokenStore {
  get(pubkey: string): { token: string; expiresAt: number } | null;
  set(pubkey: string, v: { token: string; expiresAt: number }): void;
}

export class TeeAuth {
  private cache = new Map<string, { conn: Connection; expiresAt: number; token: string }>();
  private anon?: Connection;
  /** Optional persistence (e.g. localStorage in the browser) so a reload doesn't re-prompt. */
  store?: TokenStore;
  constructor(private teeRpc: string) {}

  /** Unauthenticated TEE connection: public accounts (oracle feeds, tables) only. */
  public_(): Connection {
    return (this.anon ??= new Connection(this.teeRpc, { commitment: "confirmed", wsEndpoint: wsUrl(this.teeRpc) }));
  }

  private open(key: string, token: string, expiresAt: number) {
    const conn = new Connection(`${this.teeRpc}?token=${token}`, {
      commitment: "confirmed",
      wsEndpoint: `${wsUrl(this.teeRpc)}?token=${token}`,
    });
    this.cache.set(key, { conn, expiresAt, token });
    return conn;
  }

  /** Authenticated already (no signature prompt needed)? */
  has(pubkey: PublicKey): boolean {
    const key = pubkey.toBase58();
    const hit = this.cache.get(key) ?? this.store?.get(key);
    return !!hit && hit.expiresAt - 60_000 > Date.now();
  }

  async connection(signer: { publicKey: PublicKey; signMessage?(m: Uint8Array): Promise<Uint8Array> }): Promise<Connection> {
    const key = signer.publicKey.toBase58();
    const hit = this.cache.get(key);
    // expiresAt is a ms epoch; refresh a minute early
    if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.conn;
    const stored = this.store?.get(key);
    if (stored && stored.expiresAt - 60_000 > Date.now()) return this.open(key, stored.token, stored.expiresAt);
    if (!signer.signMessage) throw new Error("wallet cannot sign messages: TEE authentication needs signMessage");
    const auth = await getAuthToken(this.teeRpc, signer.publicKey, (m) => signer.signMessage!(m));
    this.store?.set(key, { token: auth.token, expiresAt: auth.expiresAt });
    return this.open(key, auth.token, auth.expiresAt);
  }

  /** Raw token (for clients that open their own sockets). */
  async token(signer: { publicKey: PublicKey; signMessage?(m: Uint8Array): Promise<Uint8Array> }): Promise<string> {
    await this.connection(signer);
    return this.cache.get(signer.publicKey.toBase58())!.token;
  }
}

export function makeConnections(ep: Endpoints) {
  return {
    // scripts behind a local RPC relay name the real websocket separately (MARKET_HOLDEM_BASE_WS)
    base: new Connection(ep.baseRpc, { commitment: "confirmed", wsEndpoint: (typeof process !== "undefined" && process.env?.MARKET_HOLDEM_BASE_WS) || undefined }),
    router: new ConnectionMagicRouter(ep.routerRpc, { commitment: "confirmed", wsEndpoint: wsUrl(ep.routerRpc) }),
    tee: new TeeAuth(ep.teeRpc),
  };
}
