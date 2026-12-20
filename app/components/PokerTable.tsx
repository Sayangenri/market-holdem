"use client";
import { PlayerAvatar } from "./PlayerAvatar";
import { HandState, TOKENS } from "@market-holdem/sdk";
import { money } from "@/lib/format";
import type { LiveTable } from "@/lib/hooks";
import { CardBack, FlipCard, TokenCard } from "./cards";
import { LogoMark } from "./Logo";

const POS = [
  "sm:left-1/2 sm:-translate-x-1/2 sm:bottom-[-4%]", // you
  "sm:left-[-1%] sm:top-1/2 sm:-translate-y-1/2", // left
  "sm:left-1/2 sm:-translate-x-1/2 sm:top-[-4%]", // top
  "sm:right-[-1%] sm:top-1/2 sm:-translate-y-1/2", // right
];

export interface SeatView {
  name: string;
  tag?: string;
  /** Avatar seed (the seat's address). Every seat gets the same avatar style. */
  seed?: string;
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
    <div className="relative mx-auto w-full max-w-[820px] grid grid-cols-1 gap-2 sm:block sm:aspect-[16/10]">
      <div className="felt hidden sm:block absolute inset-x-[9%] inset-y-[13%] rounded-[999px]">
        <LogoMark tile={false} size={140} className="absolute left-1/2 top-[64%] -translate-x-1/2 -translate-y-1/2 text-accent opacity-[0.06]" />
      </div>
      {/* center */}
      <div className="surface rounded-3xl py-5 sm:py-0 sm:!border-0 sm:!bg-none sm:!bg-transparent sm:!shadow-none sm:!backdrop-blur-none sm:absolute sm:inset-0 grid place-items-center pointer-events-none">
        <div className="text-center flex flex-col items-center">
          <div className="pot-pill inline-flex items-center gap-2.5 rounded-full pl-2 pr-4 py-1.5">
            <ChipIcon />
            <span className="eyebrow !text-ink-300">Total pot</span>
            <span className="font-display tabular-nums text-2xl font-semibold text-grad leading-none">{unitsOf(table.pot)}u</span>
          </div>
          <div className="num text-[11px] text-ink-400 mt-1.5">{money(table, table.pot)}</div>
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] px-2">
            {table.phaseName === "MarketRun" ? (
              <span
                className="chip chip-brand"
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
        const stack = filled ? (table.kind === "usdc" ? 24n * table.unit : table.buyIn) - table.totalContrib[s] : 0n;
        const hand = isMe ? myHand : revealed?.[s] ?? null;
        const showFace = !!hand?.dealt && (isMe || (settled && !!revealed));
        const bet = betting && table.roundContrib[s] > 0n ? unitsOf(table.roundContrib[s]) : 0;
        const fan = ["sm:-rotate-6 sm:origin-bottom-right sm:translate-y-1", "sm:-translate-y-1", "sm:rotate-6 sm:origin-bottom-left sm:translate-y-1"];
        return (
          <div key={s} className={`sm:absolute ${POS[rel]} z-10`}>
            <div className="flex flex-row-reverse sm:flex-col items-center justify-between gap-3 sm:gap-0 surface sm:!border-0 sm:!bg-none sm:!bg-transparent sm:!shadow-none sm:!backdrop-blur-none rounded-3xl p-2.5 sm:p-0">
              {/* cards, fanned above the plate */}
              {filled && table.dealt ? (
                <div className={`flex shrink-0 -space-x-5 sm:-space-x-2.5 sm:mb-1 transition-opacity ${folded ? "opacity-35 grayscale" : ""}`}>
                  {[0, 1, 2].map((c) => (
                    <div key={c} className={`${fan[c]} ${c === 1 ? "z-[1]" : ""}`}>
                      {isMe && hand?.dealt && !settled ? (
                        <TokenCard index={hand.tokens[c]} start={table.startPrices[hand.tokens[c]]} live={live[hand.tokens[c]]} size="sm" highlight />
                      ) : settled && revealed ? (
                        <FlipCard revealed={showFace} delayMs={(rel * 3 + c) * 350} size="sm">
                          {hand?.dealt ? (
                            <TokenCard index={hand.tokens[c]} start={table.startPrices[hand.tokens[c]]} live={table.endPrices[hand.tokens[c]]} size="sm" highlight={winner} />
                          ) : (
                            <CardBack size="sm" />
                          )}
                        </FlipCard>
                      ) : (
                        <CardBack size="sm" />
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
              {/* name plate */}
              <div className="relative z-[2] flex items-center min-w-0 flex-1 sm:flex-none">
                {winner && <span className="win-badge absolute -top-3 left-1/2 -translate-x-1/2 z-[3]">win</span>}
                <div
                  className={`seat-plate flex items-center gap-2.5 rounded-full pl-1 pr-3 sm:pr-4 py-1 w-full sm:w-auto min-w-0 sm:min-w-[176px] transition-all ${
                    winner ? "winner !border-accent" : toAct ? "to-act !border-accent/70" : isMe ? "!border-accent/40" : ""
                  } ${folded ? "opacity-55" : ""}`}
                >
                  <TurnRing active={toAct} left={turnSecsLeft} total={turnSecsTotal}>
                    {filled && view?.seed ? (
                      <PlayerAvatar seed={view.seed} size={38} icon={s} />
                    ) : (
                      <span className="w-[38px] h-[38px] rounded-full border border-dashed border-ink-600" />
                    )}
                  </TurnRing>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-sm font-semibold font-display truncate max-w-[90px] sm:max-w-[110px] ${isMe ? "text-grad" : "text-ink-50"}`}>
                        {filled ? view?.name : "Empty seat"}
                      </span>
                      {view?.tag && filled && <span className="hidden sm:inline text-[8.5px] uppercase tracking-[0.12em] text-ink-400 truncate">{view.tag}</span>}
                    </div>
                    <div className="num text-[11px] mt-0.5 flex items-center gap-1.5">
                      {filled ? (
                        <>
                          <span className="text-accent font-semibold">{unitsOf(stack)}u</span>
                          {folded ? (
                            <span className="text-down uppercase tracking-wider text-[9px]">folded</span>
                          ) : bet ? (
                            <span className="inline-flex items-center gap-1 text-ink-200 whitespace-nowrap">
                              <ChipIcon small />
                              bet {bet}u
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-ink-400">waiting…</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ChipIcon({ small }: { small?: boolean }) {
  const s = small ? 11 : 22;
  return (
    <svg viewBox="0 0 24 24" width={s} height={s} aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="11" fill="#a6f08c" />
      <circle cx="12" cy="12" r="11" fill="none" stroke="#08130a" strokeWidth="3.2" strokeDasharray="4.3 4.3" opacity="0.55" />
      <circle cx="12" cy="12" r="6.2" fill="#0d1a11" />
      <circle cx="12" cy="12" r="6.2" fill="none" stroke="#a6f08c" strokeWidth="1" opacity="0.7" />
    </svg>
  );
}

function TurnRing({ active, left, total, children }: { active: boolean; left: number | null; total: number; children: React.ReactNode }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const frac = active && left !== null ? Math.max(0, Math.min(1, left / total)) : 0;
  const urgent = active && left !== null && left < 8;
  return (
    <div className="relative w-12 h-12 shrink-0 grid place-items-center">
      {children}
      <svg viewBox="0 0 48 48" className="absolute inset-0 w-12 h-12 -rotate-90 pointer-events-none">
        <circle cx={24} cy={24} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={2.5} />
        {active && (
          <circle
            cx={24}
            cy={24}
            r={r}
            fill="none"
            stroke={urgent ? "var(--color-down)" : "var(--color-accent)"}
            strokeWidth={2.5}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - frac)}
            strokeLinecap="round"
          />
        )}
      </svg>
      {active && left !== null && (
        <span className="absolute -bottom-1 -right-1 num text-[9px] font-semibold rounded-full bg-ink-950 border border-accent/60 text-accent px-1 leading-[14px]">
          {Math.ceil(left)}
        </span>
      )}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="chip !py-0.5 text-ink-300">{children}</span>;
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
