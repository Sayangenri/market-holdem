"use client";
import { ActionName, betSize, legalActions, owed } from "@market-holdem/sdk";
import type { LiveTable } from "@/lib/hooks";

const LABEL: Record<ActionName, string> = { check: "Check", bet: "Bet", call: "Call", raise: "Raise", fold: "Fold" };

export function ActionBar({
  table,
  mySeat,
  busy,
  hasSession,
  onAct,
  error,
}: {
  table: LiveTable;
  mySeat: number;
  busy: ActionName | null;
  hasSession: boolean;
  onAct: (a: ActionName) => void;
  error: string | null;
}) {
  const myTurn = table.phaseName === "Betting" && table.toAct === mySeat;
  const legal = myTurn ? legalActions(table) : [];
  const u = (l: bigint) => Number(l) / Number(table.unit || 1n);
  const amount = (a: ActionName) => {
    if (a === "bet") return `${u(betSize(table))}u`;
    if (a === "call") return `${u(owed(table, mySeat))}u`;
    if (a === "raise") return `+${u(owed(table, mySeat) + betSize(table))}u`;
    return "";
  };
  const order: ActionName[] = ["fold", "check", "call", "bet", "raise"];
  return (
    <div className={`rounded-3xl p-3 sm:p-4 ${myTurn ? "surface-glow" : "surface"}`}>
      <div className="flex flex-wrap items-center justify-between gap-1 mb-2 px-1">
        <span className="text-xs text-ink-300">
          {myTurn ? (
            <span className="chip chip-brand !py-0.5 font-semibold"><span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />Your turn</span>
          ) : table.phaseName === "Betting" ? (
            "Waiting for the other players"
          ) : table.phaseName === "MarketRun" ? (
            "Betting closed — the market decides the rest"
          ) : table.phaseName === "Showdown" || table.phaseName === "Settled" ? (
            "Hand over"
          ) : (
            "Betting opens after the deal"
          )}
          {myTurn && table.raises > 0 && <span className="text-ink-400"> · {table.raises}/3 raises</span>}
        </span>
        {!hasSession && <span className="text-[10px] text-ink-400">no session key: actions need a wallet signature</span>}
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        {order.map((a) => {
          const ok = legal.includes(a);
          const primary = a === "raise" || a === "bet";
          return (
            <button
              key={a}
              disabled={!ok || !!busy}
              onClick={() => onAct(a)}
              className={`${ok ? "flex" : "hidden sm:flex"} flex-wrap items-center justify-center gap-x-1 leading-tight px-1.5 rounded-2xl py-3.5 text-sm font-semibold transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                !ok
                  ? "border border-white/[0.06] text-ink-400"
                  : primary
                  ? "btn-primary"
                  : a === "fold"
                    ? "border border-down/40 bg-down/[0.06] text-down hover:bg-down/15"
                    : "btn-ghost"
              } ${busy === a ? "animate-pulse" : ""}`}
            >
              {LABEL[a]}
              {ok && amount(a) && <span className="num font-normal opacity-80">{amount(a)}</span>}
            </button>
          );
        })}
      </div>
      {error && <div className="mt-2 text-[11px] text-down px-1 break-words">{error}</div>}
    </div>
  );
}
