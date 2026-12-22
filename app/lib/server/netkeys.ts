// Server keys per network, each under its own name: `<NAME>_MAINNET_KEYSTORE` / `_KEY` and
// `<NAME>_DEVNET_KEYSTORE` / `_KEY` (NAME = SPONSOR or AI). A key is only ever used on the network
// it is named for, and only after the RPC's genesis hash proves which network that is.
import "server-only";
import { Connection, Keypair } from "@solana/web3.js";
import { GENESIS } from "@market-holdem/sdk";
import type { Net } from "../net";
import { endpointsOf } from "../net";
import { decodeKeystore, open } from "./keystore";

export function keystoreFor(name: "SPONSOR" | "AI", net: Net): Record<string, Keypair> | null {
  const prefix = `${name}_${net.toUpperCase()}`;
  const ks = process.env[`${prefix}_KEYSTORE`];
  const key = process.env[`${prefix}_KEYSTORE_KEY`];
  return ks && key ? open(decodeKeystore(ks), Buffer.from(key, "base64")) : null;
}

export const baseConn = (net: Net) => new Connection(endpointsOf(net).baseRpc, "confirmed");

const checked = new Map<Net, Promise<void>>();
/** Refuse to sign unless the RPC for `net` really serves `net`. */
export async function assertNet(net: Net) {
  let p = checked.get(net);
  if (!p) {
    p = baseConn(net)
      .getGenesisHash()
      .then((g) => {
        if (g !== GENESIS[net]) throw new Error(`RPC genesis ${g} is not ${net}; refusing to sign`);
      });
    checked.set(net, p);
  }
  try {
    await p;
  } catch (e) {
    checked.delete(net);
    throw e;
  }
}

/** `?network=` is required on every server route: there is no default network. */
export const parseNetParam = (v: string | null): Net | null => (v === "devnet" || v === "mainnet" ? v : null);
