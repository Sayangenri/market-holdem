// Permissionless game driver: looks at the table and performs the next step nobody owns
// (start → deal → open betting → settle → payout fallback). Anyone may call it; every step is
// guarded on-chain, so racing drivers only waste a failed transaction.
import { MarketHoldemClient, Where } from "./client";
import { tablePda } from "./pda";
import { TableState } from "./state";

export type Step =
  | "start"
  | "deal"
  | "redeal"
  | "open_betting"
  | "settle"
  | "claim_payout"
  | "wait"
  | "done";

const VRF_RETRY_SLOTS = 15_000n;

export interface AdvanceResult {
  step: Step;
  sig?: string;
  table: (TableState & { where: Where }) | null;
}

export interface AdvanceOpts {
  /** How long after settlement to wait for the Magic Action payout before claiming. */
  claimAfterMs?: number;
}

export async function advance(client: MarketHoldemClient, tableId: bigint, opts: AdvanceOpts = {}): Promise<AdvanceResult> {
  const table = await client.fetchTable(tablePda(tableId));
  if (!table) return { step: "wait", table };
  const t = table;
  if (t.where === "base") {
    if (t.phaseName === "Waiting" && t.seatCount === 4) {
      const r = await client.startGame(tableId);
      return { step: "start", sig: r.started ? r.sigs.at(-1) : undefined, table };
    }
    if (t.phaseName === "Settled") {
      const vault = await client.vaultBalance(tableId);
      if (vault === 0) return { step: "done", table };
      const settledFor = Date.now() - settledSeen(tableId);
      if (settledFor < (opts.claimAfterMs ?? 20_000)) return { step: "wait", table };
      return { step: "claim_payout", sig: await client.claimPayout(tableId), table };
    }
    if (t.phaseName === "Cancelled") return { step: "done", table };
    return { step: "wait", table };
  }
  // On the TEE.
  if (t.phaseName === "Dealing" && !t.dealt) {
    if (!t.vrfPending) return { step: "deal", sig: await client.deal(tableId), table };
    const slot = BigInt(await (await client.tee()).getSlot("confirmed"));
    if (slot >= t.vrfRequestSlot + VRF_RETRY_SLOTS) return { step: "redeal", sig: await client.deal(tableId), table };
    return { step: "wait", table };
  }
  if (t.phaseName === "Dealing" && t.dealt) return { step: "open_betting", sig: await client.openBetting(tableId), table };
  if (t.phaseName === "Showdown") return { step: "settle", sig: await client.settle(tableId), table };
  // The Hydra tick ends the market run; settle also accepts an expired run (a couple of seconds of
  // slack for clock skew between this machine and the ER).
  if (t.phaseName === "MarketRun" && Date.now() / 1000 >= t.showdownAt + 2) {
    return { step: "settle", sig: await client.settle(tableId), table };
  }
  // Settled on the TEE but not yet undelegated on base: the commit is in flight.
  return { step: "wait", table };
}

const settledAt = new Map<bigint, number>();
function settledSeen(tableId: bigint) {
  if (!settledAt.has(tableId)) settledAt.set(tableId, Date.now());
  return settledAt.get(tableId)!;
}
