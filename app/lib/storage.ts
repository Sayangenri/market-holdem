// Browser persistence: hot-key material (burner wallet, session
// keys, bot and dealer keys the player funded); nothing is sent anywhere.
"use client";
import { Keypair, PublicKey } from "@solana/web3.js";
import type { Cluster, Session, TokenStore } from "@market-holdem/sdk";

// Keys are kept per network so a devnet key is never offered on mainnet or the other way round.
// Devnet keeps the original key names (existing players keep their sessions and tables).
const ns = (net: Cluster) => (net === "mainnet" ? "mh:main:" : "mh:");

const ls = () => (typeof window === "undefined" ? null : window.localStorage);
const read = <T>(k: string): T | null => {
  try {
    const v = ls()?.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const write = (k: string, v: unknown) => ls()?.setItem(k, JSON.stringify(v));
const kp = (secret: number[]) => Keypair.fromSecretKey(Uint8Array.from(secret));
const secretOf = (k: Keypair) => Array.from(k.secretKey);

// ---------------------------------------------------------------- burner wallet
export const burner = {
  load: (): Keypair | null => {
    const s = read<number[]>("mh:burner");
    return s ? kp(s) : null;
  },
  create: (): Keypair => {
    const k = Keypair.generate();
    write("mh:burner", secretOf(k));
    return k;
  },
  enabled: () => read<boolean>("mh:burner:on") ?? false,
  setEnabled: (on: boolean) => write("mh:burner:on", on),
};

// ---------------------------------------------------------------- TEE auth tokens
export const teeTokenStore = (net: Cluster): TokenStore => ({
  get: (pubkey) => read(`${ns(net)}tee:${pubkey}`),
  set: (pubkey, v) => write(`${ns(net)}tee:${pubkey}`, v),
});

// ---------------------------------------------------------------- session keys
interface StoredSession {
  secret: number[];
  token: string;
  validUntil: number;
}
export const sessions = {
  load(net: Cluster, owner: PublicKey): Session | null {
    const s = read<StoredSession>(`${ns(net)}session:${owner.toBase58()}`);
    if (!s || s.validUntil < Date.now() / 1000 + 15 * 60) return null;
    return { signer: kp(s.secret), token: new PublicKey(s.token), validUntil: s.validUntil };
  },
  save(net: Cluster, owner: PublicKey, s: Session) {
    write(`${ns(net)}session:${owner.toBase58()}`, { secret: secretOf(s.signer), token: s.token.toBase58(), validUntil: s.validUntil });
  },
};

// ---------------------------------------------------------------- per-table helpers (bots + dealer)
export interface TableHelpers {
  owner: string;
  /** Pays the permissionless steps (delegation, deal, settle); swept back after the game. */
  dealer: number[];
  bots: number[][];
  swept?: boolean;
  /** Where leftover helper SOL is swept: the fee sponsor if it funded them, else the owner. */
  refundTo?: string;
}
export const helpers = {
  load(net: Cluster, tableId: bigint): { owner: PublicKey; dealer: Keypair; bots: Keypair[]; swept: boolean; refundTo: PublicKey } | null {
    const h = read<TableHelpers>(`${ns(net)}helpers:${tableId}`);
    if (!h) return null;
    return { owner: new PublicKey(h.owner), dealer: kp(h.dealer), bots: h.bots.map(kp), swept: !!h.swept, refundTo: new PublicKey(h.refundTo ?? h.owner) };
  },
  save(net: Cluster, tableId: bigint, owner: PublicKey, dealer: Keypair, bots: Keypair[], refundTo: PublicKey = owner) {
    write(`${ns(net)}helpers:${tableId}`, { owner: owner.toBase58(), dealer: secretOf(dealer), bots: bots.map(secretOf), refundTo: refundTo.toBase58() });
  },
  setRefundTo(net: Cluster, tableId: bigint, to: PublicKey) {
    const h = read<TableHelpers>(`${ns(net)}helpers:${tableId}`);
    if (h) write(`${ns(net)}helpers:${tableId}`, { ...h, refundTo: to.toBase58() });
  },
  addBots(net: Cluster, tableId: bigint, bots: Keypair[]) {
    const h = read<TableHelpers>(`${ns(net)}helpers:${tableId}`);
    if (!h) return;
    h.bots.push(...bots.map(secretOf));
    write(`${ns(net)}helpers:${tableId}`, h);
  },
  markSwept(net: Cluster, tableId: bigint) {
    const h = read<TableHelpers>(`${ns(net)}helpers:${tableId}`);
    if (h) write(`${ns(net)}helpers:${tableId}`, { ...h, swept: true });
  },
};

// ---------------------------------------------------------------- my tables (lobby "resume")
export const myTables = {
  list(net: Cluster, owner: PublicKey): string[] {
    return read<string[]>(`${ns(net)}tables:${owner.toBase58()}`) ?? [];
  },
  add(net: Cluster, owner: PublicKey, tableId: bigint) {
    const l = myTables.list(net, owner).filter((x) => x !== tableId.toString());
    write(`${ns(net)}tables:${owner.toBase58()}`, [tableId.toString(), ...l].slice(0, 20));
  },
};
