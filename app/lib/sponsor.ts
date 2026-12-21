"use client";
// Fee sponsorship from the browser's side: ask /api/sponsor whether it's on, and co-sign through it.
import { useEffect, useState } from "react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { FeeSponsor, SponsorExpired, SponsorRefused, TxError } from "@market-holdem/sdk";

export interface SponsorInfo {
  enabled: boolean;
  feePayer?: string;
  balance?: number;
}

let pending: Promise<SponsorInfo> | null = null;
let fetchedAt = 0;

/** Sponsor status, cached for a minute. */
export function sponsorInfo(): Promise<SponsorInfo> {
  if (!pending || Date.now() - fetchedAt > 60_000) {
    fetchedAt = Date.now();
    pending = fetch("/api/sponsor", { cache: "no-store" })
      .then((r) => r.json())
      .catch(() => ({ enabled: false }));
  }
  return pending;
}

function makeSponsor(feePayer: PublicKey): FeeSponsor {
  return {
    feePayer,
    async cosign(tx: Transaction) {
      let res: Response;
      try {
        res = await fetch("/api/sponsor", {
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
        pending = null; // re-check status next time (it may be out of SOL)
        throw new SponsorRefused(body.error ?? `sponsor answered ${res.status}`);
      }
      return Transaction.from(Buffer.from(body.tx, "base64"));
    },
  };
}

/** The sponsor to attach to a player's client, or null when sponsorship is off. */
export async function currentSponsor(): Promise<FeeSponsor | null> {
  const s = await sponsorInfo();
  return s.enabled && s.feePayer ? makeSponsor(new PublicKey(s.feePayer)) : null;
}

/** Whether fees are covered right now (for the lobby checklist and header). */
export function useSponsored(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void sponsorInfo().then((s) => live && setOn(!!s.enabled));
    return () => {
      live = false;
    };
  }, []);
  return on;
}
