"use client";
import { endpointsFor } from "@market-holdem/sdk";
import { explorerAddr, explorerTx, short } from "@/lib/format";
import type { FeedItem, HelperStep, LiveTable } from "@/lib/hooks";

const MOVE_STYLE: Record<NonNullable<FeedItem["move"]>, string> = {
  fold: "text-down bg-down/10 border-down/30",
  check: "text-ink-200 bg-white/[0.04] border-white/10",
  call: "text-ink-50 bg-white/[0.06] border-white/15",
  bet: "text-accent bg-accent/10 border-accent/30",
  raise: "text-[#08130a] bg-accent border-accent",
};

export function ActivityFeed({ items, tall, fill }: { items: FeedItem[]; tall?: boolean; fill?: boolean }) {
  return (
    <div className={`surface rounded-3xl flex flex-col min-h-0 ${fill ? "flex-1" : ""}`}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h3 className="font-display text-base font-semibold text-ink-50">Activity</h3>
        <span className="flex items-center gap-1.5 text-xs text-ink-400"><span className="w-1.5 h-1.5 rounded-full bg-up animate-pulse" />live</span>
      </div>
      <div className={`overflow-y-auto overscroll-contain px-3 pb-3 space-y-1.5 ${fill ? "flex-1 min-h-0" : tall ? "max-h-[34rem]" : "max-h-72"}`}>
        {items.length === 0 && <div className="text-sm text-ink-400 px-2">Nothing yet.</div>}
        {items.map((i) => (
          <div
            key={i.id}
            className={`rise flex gap-3 rounded-2xl px-3 py-2.5 ${
              i.tone === "win" ? "bg-accent/10" : i.tone === "phase" ? "bg-white/[0.035]" : i.move ? "bg-white/[0.02] border border-white/[0.05]" : ""
            }`}
          >
            <span className="num text-xs text-ink-400 shrink-0 pt-0.5">{new Date(i.at).toLocaleTimeString([], { hour12: false })}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`text-sm leading-snug ${
                    i.tone === "win" ? "text-grad font-semibold" : i.tone === "phase" ? "text-ink-50 font-medium" : i.tone === "action" ? "text-ink-50 font-medium" : "text-ink-300"
                  }`}
                >
                  {i.text}
                </span>
                {i.move && (
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${MOVE_STYLE[i.move]}`}>{i.move}</span>
                )}
              </div>
              {i.detail && <div className="num text-xs text-ink-300 mt-0.5">{i.detail}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface Row {
  feature: string;
  ok: boolean;
  detail: string;
  link?: { href: string; label: string };
}

/** "Powered by MagicBlock": which feature ran each step of this hand, with evidence. */
export function MagicPanel({
  table,
  steps,
  privacy,
  sessionSigner,
  myActions,
  feedAgeMs,
  payoutSig,
  commitSig,
}: {
  table: LiveTable;
  steps: HelperStep[];
  privacy: string | null;
  sessionSigner: string | null;
  myActions: number;
  feedAgeMs: number | null;
  payoutSig: string | null;
  commitSig: string | null;
}) {
  const started = table.where === "tee" || table.phaseName === "Settled";
  const settledOnBase = table.where === "base" && table.phaseName === "Settled";
  const step = (name: string) => steps.find((s) => s.step === name);
  const startSig = step("start")?.sig;
  const lbSig = step("leaderboard")?.sig;
  const dealt = table.dealt;
  const crankLive = table.ticks > 0n;
  const rows: Row[] = [
    {
      feature: "Ephemeral Rollup",
      ok: started,
      detail: started
        ? `Table + 4 hands delegated to the TEE validator ${short(endpointsFor("devnet").teeValidator)}`
        : table.phaseName === "Waiting"
          ? "Waiting for 4 players, then delegate table + hands"
          : "Delegating table + 4 hands to the TEE validator…",
      link: startSig ? { href: explorerTx(startSig), label: "delegation tx" } : undefined,
    },
    {
      feature: "Private ER + Permissions",
      ok: dealt && started,
      detail: privacy ?? (dealt ? "Each hand has a permission whose only member is its owner" : "Hands become private at the deal"),
    },
    {
      feature: "VRF",
      ok: dealt,
      detail: dealt ? `Deck shuffled from on-chain VRF randomness (request #${table.vrfNonce})` : table.vrfPending ? "Randomness requested…" : "Deals when the table is delegated",
    },
    {
      feature: "Price oracle",
      ok: table.startPrices.some((p) => p > 0n),
      detail: table.startPrices.some((p) => p > 0n)
        ? `12 start prices snapshotted on the TEE${feedAgeMs !== null ? ` · live feeds ${(feedAgeMs / 1000).toFixed(1)}s fresh` : ""}`
        : "Start prices are read inside open_betting",
    },
    {
      feature: "Hydra crank",
      ok: crankLive,
      detail: crankLive ? `tick #${table.ticks} · every 100 ER slots (≈1 s) · turn timeouts + market-run end` : "Starts with betting",
      link: table.crank && crankLive ? { href: explorerAddr(table.crank), label: short(table.crank) } : undefined,
    },
    {
      feature: "Session keys",
      ok: !!sessionSigner && myActions > 0,
      detail: sessionSigner
        ? `${myActions} action${myActions === 1 ? "" : "s"} signed by session key ${short(sessionSigner)} · 0 wallet popups`
        : "Created with your join transaction",
    },
    {
      feature: "Magic Router",
      ok: true,
      detail: "Base-layer txs (create, join, delegate, claim) routed via the Magic Router; game txs go to the TEE",
    },
    ...(table.kind === "usdc"
      ? [
          {
            feature: "Ephemeral SPL Token",
            ok: !!payoutSig,
            detail: payoutSig
              ? "The CHIP pot was settled on the private rollup and the result committed to Solana; each seat claims its USDC from escrow"
              : settledOnBase
                ? "Settling the CHIP pot on the private rollup…"
                : "Each seat's 24 CHIP and the pot are delegated to the private rollup through eSPL; USDC stays in escrow on Solana",
            link: payoutSig ? { href: explorerTx(payoutSig), label: "settlement tx" } : undefined,
          },
        ]
      : table.kind === "demo"
        ? []
        : [
            {
              feature: "Magic Action",
              ok: !!payoutSig,
              detail: settledOnBase
                ? payoutSig
                  ? "Settle committed + undelegated; the post-commit action paid the vault out on Solana"
                  : "Committed — waiting for the payout action…"
                : "Settle commits the hand and triggers the payout on Solana",
              link: payoutSig ? { href: explorerTx(payoutSig), label: "payout tx" } : commitSig ? { href: explorerTx(commitSig), label: "commit tx" } : undefined,
            },
            {
              feature: "SOAR leaderboard",
              ok: !!lbSig,
              detail: lbSig
                ? "The winner's net profit was submitted to the SOAR leaderboard by the program's PDA"
                : settledOnBase
                  ? "Winners who joined the leaderboard are recorded after the payout"
                  : "Wins go to the on-chain SOAR leaderboard (join it in the lobby)",
              link: lbSig ? { href: explorerTx(lbSig), label: "score tx" } : undefined,
            },
          ]),
  ];
  return (
    <div className="surface rounded-3xl">
      <div className="flex items-baseline justify-between px-5 pt-4 pb-2">
        <h3 className="eyebrow">Powered by MagicBlock</h3>
      </div>
      <div className="divide-soft pb-1">
        {rows.map((r) => (
          <div key={r.feature} className="flex gap-3 px-5 py-2.5">
            <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full grid place-items-center text-[10px] ${r.ok ? "btn-primary !shadow-none text-white" : "border border-ink-600 text-ink-400"}`}>
              {r.ok ? "✓" : ""}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-medium text-ink-50">{r.feature}</div>
              <div className="text-[11px] text-ink-300 leading-snug">
                {r.detail}
                {r.link && (
                  <>
                    {" "}
                    <a href={r.link.href} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                      {r.link.label} ↗
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
