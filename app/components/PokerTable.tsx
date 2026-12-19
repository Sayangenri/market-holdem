"use client";
import { HandState, TOKENS } from "@market-holdem/sdk";
import { sol } from "@/lib/format";
import type { LiveTable } from "@/lib/hooks";
import { CardBack, FlipCard, TokenCard } from "./cards";

const POS = [
  "left-1/2 -translate-x-1/2 bottom-[-18px]", // you
  "left-[-28px] top-1/2 -translate-y-1/2", // left
  "left-1/2 -translate-x-1/2 top-[-18px]", // top
  "right-[-28px] top-1/2 -translate-y-1/2", // right
];

export interface SeatView {
  name: string;
  tag?: string;
}

export function PokerTable({
  table,
  mySeat,
  seatViews,
  myHand,
  revealed,
  turnSecsLeft,
  turnSecsTotal,
  marketSecsLeft,
  live,
}: {
  table: LiveTable;
  mySeat: number;
  seatViews: SeatView[];
  myHand: HandState | null;
  revealed: (HandState | null)[] | null;
  turnSecsLeft: number | null;
  turnSecsTotal: number;
  marketSecsLeft: number;
  live: bigint[];
}) {
  const base = mySeat >= 0 ? mySeat : 0;
  const unitsOf = (l: bigint) => (table.unit > 0n ? Number(l) / Number(table.unit) : 0);
  const settled = table.phaseName === "Settled";
  const betting = table.phaseName === "Betting";
  return (
    <div className="relative mx-auto w-full max-w-[760px] aspect-[16/10]">
      <div className="felt absolute inset-[7%] rounded-[999px]" />
      {/* center */}
      <div className="absolute inset-0 grid place-items-center pointer-events-none">
        <div className="text-center">
          <div className="text-[10px] uppercase tracking-[0.25em] text-ink-400">Pot</div>
          <div className="num text-4xl font-semibold text-gold">{unitsOf(table.pot)}u</div>
          <div className="num text-xs text-ink-300">{sol(table.pot)} SOL</div>
          <div className="mt-3 flex items-center justify-center gap-2 text-[11px]">
            {table.phaseName === "MarketRun" ? (
              <span
                className="rounded-full border border-gold/50 bg-gold/10 px-3 py-1 text-gold"
                title="Betting is over. The market keeps moving until the minimum hand length; then the Hydra crank calls showdown."
              >
                market run · showdown in <span className="num font-semibold">{fmtClock(marketSecsLeft)}</span>
              </span>
            ) : (
              <Badge>{phaseLabel(table)}</Badge>
            )}
            {betting && <Badge>round {table.bettingRound}/3 · {table.bettingRound <= 1 ? 1 : 2}u bets</Badge>}
            {betting && table.currentBet > 0n && <Badge>to call {unitsOf(table.currentBet)}u</Badge>}
          </div>
        </div>
      </div>
      {/* seats */}
      {[0, 1, 2, 3].map((rel) => {
        const s = (base + rel) % 4;
        const filled = s < table.seatCount;
        const view = seatViews[s];
        const folded = !!(table.folded & (1 << s));
        const toAct = betting && table.toAct === s;
        const winner = settled && !!(table.winners & (1 << s));
        const isMe = s === mySeat;
        const stack = filled ? table.buyIn - table.totalContrib[s] : 0n;
        const hand = isMe ? myHand : revealed?.[s] ?? null;
        const showFace = !!hand?.dealt && (isMe || (settled && !!revealed));
        return (
          <div key={s} className={`absolute ${POS[rel]} z-10`}>
            <div
              className={`rounded-2xl border bg-ink-900/95 px-3 py-2 min-w-[180px] ${
                winner ? "winner border-gold" : toAct ? "to-act border-gold/70" : isMe ? "border-gold/30" : "border-ink-700"
              } ${folded ? "opacity-45" : ""}`}
            >
              <div className="flex items-center gap-2">
                <TurnRing active={toAct} left={turnSecsLeft} total={turnSecsTotal} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`text-sm font-medium truncate ${isMe ? "text-gold" : "text-ink-50"}`}>{filled ? view?.name : "Empty seat"}</span>
                    {view?.tag && filled && <span className="text-[9px] uppercase tracking-wider text-ink-400 border border-ink-600 rounded px-1">{view.tag}</span>}
                  </div>
                  <div className="num text-[11px] text-ink-300">
                    {filled ? (
                      <>
                        stack {unitsOf(stack)}u
                        {table.roundContrib[s] > 0n && betting && <span className="text-gold"> · bet {unitsOf(table.roundContrib[s])}u</span>}
                        {folded && <span className="text-down"> · folded</span>}
                        {winner && <span className="text-gold"> · wins</span>}
                      </>
                    ) : (
                      "waiting…"
                    )}
                  </div>
                </div>
              </div>
              {filled && table.dealt && (
                <div className="flex gap-1.5 mt-2 justify-center">
                  {[0, 1, 2].map((c) =>
                    isMe && hand?.dealt && !settled ? (
                      <TokenCard key={c} index={hand.tokens[c]} start={table.startPrices[hand.tokens[c]]} live={live[hand.tokens[c]]} size="sm" highlight />
                    ) : settled && revealed ? (
                      <FlipCard key={c} revealed={showFace} delayMs={(rel * 3 + c) * 350} size="sm">
                        {hand?.dealt ? (
                          <TokenCard index={hand.tokens[c]} start={table.startPrices[hand.tokens[c]]} live={table.endPrices[hand.tokens[c]]} size="sm" highlight={winner} />
                        ) : (
                          <CardBack size="sm" />
                        )}
                      </FlipCard>
                    ) : (
                      <CardBack key={c} size="sm" />
                    ),
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TurnRing({ active, left, total }: { active: boolean; left: number | null; total: number }) {
  const r = 13;
  const c = 2 * Math.PI * r;
  const frac = active && left !== null ? Math.max(0, Math.min(1, left / total)) : 0;
  const urgent = active && left !== null && left < 8;
  return (
    <div className="relative w-8 h-8 shrink-0">
      <svg viewBox="0 0 32 32" className="w-8 h-8 -rotate-90">
        <circle cx={16} cy={16} r={r} fill="none" stroke="var(--color-ink-700)" strokeWidth={3} />
        {active && (
          <circle
            cx={16}
            cy={16}
            r={r}
            fill="none"
            stroke={urgent ? "var(--color-down)" : "var(--color-gold)"}
            strokeWidth={3}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - frac)}
            strokeLinecap="round"
          />
        )}
      </svg>
      {active && left !== null && <div className="absolute inset-0 grid place-items-center num text-[10px] text-ink-100">{Math.ceil(left)}</div>}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-ink-600 bg-ink-900/80 px-2.5 py-0.5 text-ink-300">{children}</span>;
}

function phaseLabel(t: LiveTable) {
  if (t.phaseName === "Dealing") return t.dealt ? "snapshotting prices" : t.vrfPending ? "VRF dealing…" : "delegated · dealing";
  if (t.phaseName === "Settled" && t.where === "tee") return "settling…";
  if (t.phaseName === "MarketRun") return "market run";
  return t.phaseName.toLowerCase();
}

export const fmtClock = (secs: number) => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export const tokensLabel = (h: HandState) => h.tokens.map((t) => TOKENS[t].symbol).join(" · ");
