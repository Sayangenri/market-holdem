"use client";
// Fee sponsorship from the browser's side: ask /api/sponsor whether it's on, and co-sign through it.
import { useEffect, useState } from "react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { FeeSponsor, SponsorExpired, SponsorRefused, TxError } from "@market-holdem/sdk";
import type { Net } from "./net";

export interface SponsorInfo {
  enabled: boolean;
  feePayer?: string;
  balance?: number;
}

// one fee sponsor per network (separate keys and balances on the server)
const cache = new Map<Net, { at: number; p: Promise<SponsorInfo> }>();

/** Sponsor status on `net`, cached for a minute. */
export function sponsorInfo(net: Net): Promise<SponsorInfo> {
  const c = cache.get(net);
  if (c && Date.now() - c.at < 60_000) return c.p;
  const p = fetch(`/api/sponsor?network=${net}`, { cache: "no-store" })
    .then((r) => r.json())
    .catch(() => ({ enabled: false }));
  cache.set(net, { at: Date.now(), p });
  return p;
}

function makeSponsor(net: Net, feePayer: PublicKey): FeeSponsor {
  return {
    feePayer,
    async cosign(tx: Transaction) {
      let res: Response;
      try {
        res = await fetch(`/api/sponsor?network=${net}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false }).toString("base64") }),
        });
      } catch (e: any) {
        throw new SponsorRefused(`sponsor unreachable: ${e?.message ?? e}`);
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.tx) {
        if (body.kind === "expired") throw new SponsorExpired(body.error);
        // The transaction itself fails: show the real error instead of retrying with the wallet paying.
        if (body.kind === "failed") throw new TxError(body.error, undefined, body.logs ?? []);
        cache.delete(net); // re-check status next time (it may be out of SOL)
        throw new SponsorRefused(body.error ?? `sponsor answered ${res.status}`);
      }
      return Transaction.from(Buffer.from(body.tx, "base64"));
    },
  };
}

/** The sponsor to attach to a player's client, or null when sponsorship is off. */
export async function currentSponsor(net: Net): Promise<FeeSponsor | null> {
  const s = await sponsorInfo(net);
  return s.enabled && s.feePayer ? makeSponsor(net, new PublicKey(s.feePayer)) : null;
}

/** Whether fees are covered right now (for the lobby checklist and header). */
export function useSponsored(net: Net): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    setOn(false);
    void sponsorInfo(net).then((s) => live && setOn(!!s.enabled));
    return () => {
      live = false;
    };
  }, [net]);
  return on;
}
