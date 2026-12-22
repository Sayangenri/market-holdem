"use client";
// Asks the server-side AI players to act at this USDC table whenever they might have something
// to do (fill empty seats, take their turn, claim). The server re-checks everything on-chain, so
// several open tabs calling it at once is harmless.
import { useEffect, useState } from "react";
import { isAi } from "./ai";
import type { LiveTable } from "./hooks";
import type { Net } from "./net";

export interface AiTickState {
  status?: string;
  fillInSecs?: number;
  error?: string;
  at: number;
}

export function useAiTick(table: LiveTable | null, net: Net) {
  const [state, setState] = useState<AiTickState | null>(null);
  const seated = table ? table.seats.slice(0, table.seatCount) : [];
  const aiSeats = seated.filter((p) => isAi(p)).length;
  const due =
    !!table &&
    (table.kind === "usdc" || (table.kind === "demo" && net === "devnet")) &&
    ((table.where === "base" && table.phaseName === "Waiting" && table.seatCount < 4 && seated.length > aiSeats) ||
      (table.where === "tee" && table.phaseName === "Betting" && isAi(table.seats[table.toAct])) ||
      (table.kind === "usdc" && table.where === "base" && table.phaseName === "Settled" && aiSeats > 0 && state?.status !== "done" && state?.status !== "no-ai"));
  const key = table ? `${table.tableId}:${table.phaseName}:${table.where}:${table.seatCount}:${table.actionCount}` : "";
  useEffect(() => {
    if (!due || !table) return;
    let stop = false;
    const run = async () => {
      while (!stop) {
        try {
          const r = await fetch(`/api/ai/tick?network=${net}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tableId: table.tableId.toString() }) });
          const d = await r.json();
          if (!stop) setState({ ...d, at: Date.now() });
          if (["filled", "full", "acted", "done", "no-ai", "ignored", "missing", "closed"].includes(d.status)) break;
        } catch (e) {
          if (!stop) setState({ error: String(e), at: Date.now() });
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, key, net]);
  return state;
}
