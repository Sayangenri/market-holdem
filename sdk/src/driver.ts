// Permissionless game driver: looks at the table and performs the next step nobody owns
// (start → deal → open betting → settle → payout fallback on a SOL table, pay_chips on a USDC
// table; a game stuck for VOID_AFTER_SECS is voided). Claiming USDC is each player's own click
// (`claimUsdc`), not the driver's. Anyone may call it; every step is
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
  | "pay_chips"
  | "void"
  | "claim_payout"
  | "wait"
  | "done";

const VRF_RETRY_SLOTS = 15_000n;
/** programs/market_holdem/src/state.rs `VOID_AFTER_SECS`. */
export const VOID_AFTER_SECS = 3600;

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
    if (t.phaseName === "Settled" && t.kind === "demo") return { step: "done", table };
    if (t.phaseName === "Settled" && t.kind === "usdc") {
      // CHIP is settled on the TEE, by anyone, once settle's commit has landed; then each seat
      // claims its USDC on base
      const c = await client.fetchPayout(tablePda(tableId));
      if (!c || c.paid) return { step: "done", table };
      if (c.where === "tee" && c.settled) {
        const sig = await client.payChips(tableId);
        return { step: "pay_chips", sig: sig ?? undefined, table };
      }
      return { step: "wait", table };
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
  // On the TEE. A game that never finished (VRF, crank or feeds gone) is voided after an hour.
  const stuck = t.startedAt > 0 && Date.now() / 1000 >= t.startedAt + VOID_AFTER_SECS + 5;
  if (stuck && t.phaseName !== "Settled") return { step: "void", sig: await client.settle(tableId), table };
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
