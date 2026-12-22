"use client";
// Analytics: live from the chain via /api/analytics (refreshes every minute). Mainnet and devnet
// are separate tabs; mainnet says so plainly while the program isn't deployed there.
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Analytics, Network } from "@/lib/server/analytics";
import { playerName } from "@/lib/names";
import { fmtPct, short } from "@/lib/format";

const usd = (n: number, d = 2) => `$${n.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const int = (n: number) => n.toLocaleString();
/** Fees on 0.5 USDC tables are fractions of a cent: show 4 decimals below $1. */
const fine = (n: number) => (n > 0 && n < 1 ? `$${n.toFixed(4)}` : usd(n));
/** The tab being shown; set at the top of each AnalyticsPage render (one page, one network). */
let shownNet: Network = "mainnet";

/** A player's name when it is one of the game's own wallets, else its short address. */
function Who({ wallet }: { wallet: string }) {
  const name = playerName(wallet, shownNet);
  return name ? (
    <>
      <span className="font-sans">{name}</span> <span className="text-ink-400 text-[11px]">{short(wallet, 4)}</span>
    </>
  ) : (
    <>{short(wallet)}</>
  );
}
const explorer = (kind: "address", a: string) => `https://explorer.solana.com/${kind}/${a}${shownNet === "mainnet" ? "" : "?cluster=devnet"}`;

function Tile({ label, value, sub, big }: { label: string; value: string; sub?: string; big?: boolean }) {
  return (
    <div className={`rounded-3xl p-5 flex flex-col justify-between ${big ? "surface-glow min-h-[150px] lg:min-h-[220px] lg:row-span-2" : "surface min-h-[104px]"}`}>
      <div className="text-xs text-ink-300">{label}</div>
      <div>
        <div className={`num font-semibold ${big ? "text-5xl sm:text-6xl text-grad" : "text-2xl text-ink-50"} mt-2`}>{value}</div>
        {sub && <div className="text-xs text-ink-400 mt-1">{sub}</div>}
      </div>
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="surface rounded-3xl p-5 min-w-0">
      <header className="flex items-baseline justify-between gap-3 mb-4">
        <h2 className="font-display text-base font-semibold text-ink-50">{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}

function Bars({ rows, value, fmt, empty, stack }: { rows: { day: string }[]; value: (r: any) => number; fmt: (n: number) => string; empty: string; stack?: (r: any) => number }) {
  const max = Math.max(...rows.map(value), 0);
  if (max === 0) return <div className="h-40 grid place-items-center text-sm text-ink-400">{empty}</div>;
  return (
    <div>
      <div className="h-40 flex items-end gap-1.5">
        {rows.map((r) => {
          const v = value(r);
          const s = stack ? stack(r) : 0;
          return (
            <div key={r.day} className="group relative flex-1 h-full flex flex-col justify-end" title={`${r.day}: ${fmt(v)}`}>
              <div className="w-full rounded-t-md bg-accent/80 transition-colors group-hover:bg-accent" style={{ height: `${((v - s) / max) * 100}%`, minHeight: v ? 3 : 0 }} />
              {stack && s > 0 && <div className="w-full bg-ink-300/50" style={{ height: `${(s / max) * 100}%` }} />}
              <span className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 num text-[10px] text-ink-100 opacity-0 group-hover:opacity-100 whitespace-nowrap">{fmt(v)}</span>
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 mt-2 num text-[10px] text-ink-400 whitespace-nowrap overflow-hidden">
        {rows.map((r, i) => (
          <span key={r.day} className={`flex-1 min-w-0 text-center overflow-visible ${i % 3 === (rows.length - 1) % 3 ? "" : "invisible"}`}>
            {new Date(r.day + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}
          </span>
        ))}
      </div>
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  "Paid out": "text-up border-up/30",
  Live: "text-accent border-accent/40",
  "Awaiting payout": "text-accent border-accent/30",
  Open: "text-ink-100 border-white/20",
  Refunded: "text-ink-300 border-white/15",
  Cancelled: "text-ink-400 border-white/10",
  "Not started": "text-ink-400 border-white/10",
  Stuck: "text-down border-down/30",
};

function RevenueSection({ r, byDay }: { r: NonNullable<Analytics["revenue"]>; byDay: NonNullable<Analytics["byDay"]> }) {
  return (
    <section id="revenue" className="mt-3 surface-glow relative rounded-3xl p-5 sm:p-6 min-w-0 ring-1 ring-accent/40 shadow-[0_0_60px_-20px] shadow-accent/40">
      <header className="relative flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-xl bg-accent/15 border border-accent/40 grid place-items-center text-accent text-lg">$</span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-ink-50">House revenue</h2>
              <span className="rounded-full bg-accent/15 border border-accent/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
                {r.feeBps / 100}% fee · live
              </span>
            </div>
            <div className="text-xs text-ink-400 mt-0.5">Taken from each USDC pot only, never from chips a player didn&apos;t bet. Practice games are free.</div>
          </div>
        </div>
      </header>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-5">
        <div className="min-w-0">
          <div className="text-xs text-ink-300">Earned so far</div>
          <div className="num font-semibold text-5xl text-grad mt-1">{fine(r.total)}</div>
          <div className="text-xs text-ink-400 mt-1">
            from {int(r.feeGames)} paid-out game{r.feeGames === 1 ? "" : "s"} · {fine(r.potsTaxed)} in pots
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
            {[
              ["Collected to treasury", fine(r.collected)],
              ["Waiting to be collected", fine(r.pending)],
              ["Average per game", fine(r.perGame)],
              ["Treasury USDC balance", r.treasuryBalance === null ? "—" : fine(r.treasuryBalance)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-white/[0.03] border border-white/[0.06] p-3">
                <dt className="text-[11px] text-ink-400">{k}</dt>
                <dd className="num text-lg text-ink-50 mt-0.5">{v}</dd>
              </div>
            ))}
          </dl>
          {r.treasury && (
            <p className="mt-3 text-xs text-ink-400">
              Treasury{" "}
              <a href={explorer("address", r.treasury)} target="_blank" rel="noreferrer" className="num text-accent hover:underline">
                {short(r.treasury, 4)} ↗
              </a>{" "}
              {shownNet === "mainnet"
                ? "is the team's deployment wallet for this mainnet trial."
                : "is the 2-of-3 multisig vault, so no single key can move the revenue."}
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-5">
          <div>
            <div className="text-xs text-ink-400 mb-2">Revenue by day · last 14 days</div>
            <Bars rows={byDay} value={(x) => x.revenue} fmt={fine} empty="No fees in the last 14 days." />
          </div>
          {r.recent.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[420px]">
                <thead>
                  <tr className="text-left text-xs text-ink-400">
                    <th className="py-1.5 pr-3 font-normal">Table</th>
                    <th className="py-1.5 pr-3 font-normal">Pot</th>
                    <th className="py-1.5 pr-3 font-normal">Fee</th>
                    <th className="py-1.5 font-normal">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {r.recent.map((g) => (
                    <tr key={g.address} className="border-t border-white/[0.06]">
                      <td className="py-2 pr-3">
                        <a href={explorer("address", g.address)} target="_blank" rel="noreferrer" className="num text-ink-50 hover:text-accent">
                          #{g.id.slice(-6)}
                        </a>
                        <span className="text-[11px] text-ink-400 ml-2">
                          {g.at ? new Date(g.at * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}
                        </span>
                      </td>
                      <td className="py-2 pr-3 num text-ink-100">{fine(g.pot)}</td>
                      <td className="py-2 pr-3 num text-up">{fine(g.fee)}</td>
                      <td className="py-2 text-xs">{g.collected ? <span className="text-up">✓ in treasury</span> : <span className="text-ink-300">in escrow</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function AnalyticsPage() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  // mainnet first; devnet only when asked for
  const network: Network = params.get("network") === "devnet" ? "devnet" : "mainnet";
  shownNet = network;
  const [data, setData] = useState<Analytics | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setErr(null);
    const load = () =>
      fetch(`/api/analytics?network=${network}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => live && (d.error ? setErr(d.error) : (setData(d), setErr(null))))
        .catch((e) => live && setErr(String(e)));
    void load();
    const id = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [network]);

  const pick = (n: Network) => router.replace(`${path}?network=${n}`, { scroll: false });
  // plain /analytics shows mainnet; spell it out in the address so the tab is shareable
  useEffect(() => {
    if (!params.get("network")) router.replace(`${path}?network=mainnet`, { scroll: false });
  }, [params, path, router]);

  return (
    <main className="grid-bg flex-1">
      <div className="mx-auto max-w-[1200px] px-5 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="eyebrow text-accent">Analytics</div>
            <h1 className="mt-1 text-4xl sm:text-5xl font-semibold text-ink-50">
              every hand, <span className="text-grad">on the record.</span>
            </h1>
            <p className="mt-2 text-ink-300">Live from Solana. Nothing here is estimated: it&apos;s read from the game&apos;s on-chain accounts.</p>
          </div>
          <div className="flex rounded-full border border-white/[0.08] bg-white/[0.03] p-1" role="tablist" aria-label="Network">
            {(["mainnet", "devnet"] as Network[]).map((n) => (
              <button
                key={n}
                role="tab"
                aria-selected={network === n}
                onClick={() => pick(n)}
                className={`rounded-full px-4 py-1.5 text-sm capitalize transition-colors ${network === n ? "btn-primary !shadow-none" : "text-ink-300 hover:text-ink-50"}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {err && <div className="mt-8 surface rounded-3xl p-5 text-sm text-down">Couldn&apos;t read {network} right now: {err}</div>}
        {!data && !err && (
          <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="surface rounded-3xl h-[104px] animate-pulse" />
            ))}
          </div>
        )}

        {data && !data.deployed && (
          <div className="mt-8 surface-glow rounded-[28px] p-6 sm:p-8">
            <div className="flex items-center gap-2 text-sm text-ink-300">
              <span className="w-2 h-2 rounded-full bg-ink-400" />
              {network === "mainnet" ? "Mainnet" : "Devnet"} · not live
            </div>
            <h2 className="mt-3 font-display text-2xl font-semibold text-ink-50">{data.note}</h2>
            <p className="mt-2 text-sm text-ink-300 max-w-[640px]">
              Checked just now: the game program <span className="num text-ink-100">{short("HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ", 6)}</span> has no account on mainnet.
              Volume, payouts, players and the leaderboard will show here, read straight from mainnet, once it launches. Until then, see the{" "}
              <button onClick={() => pick("devnet")} className="text-accent hover:underline">
                devnet numbers
              </button>
              .
            </p>
          </div>
        )}

        {data?.deployed && data.money && (
          <>
            {/* headline */}
            <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="col-span-2 lg:col-span-1 lg:row-span-2 grid">
                <Tile big label="USDC volume" value={usd(data.money.volume)} sub={`buy-ins in ${data.games!.usdc} paid-out USDC games · ${shownNet === "mainnet" ? "real USDC" : "devnet test USDC"}`} />
              </div>
              <Tile label="Paid to winners" value={usd(data.money.paidToWinners)} sub="pots won, after fees" />
              <a href="#revenue" className="grid rounded-3xl ring-1 ring-accent/40 hover:ring-accent transition">
                <Tile label="House revenue ↓" value={fine(data.money.revenue)} sub={`${data.money.feeBps / 100}% fee on USDC pots · see breakdown`} />
              </a>
              <Tile label="Games played" value={int(data.games!.usdc + data.games!.practice + data.games!.sol)} sub={`${data.games!.usdc} USDC · ${data.games!.practice} practice${data.games!.sol ? ` · ${data.games!.sol} SOL test` : ""}`} />
              <Tile label="Players" value={int(data.players!.total)} sub={`${data.players!.returning} came back · ${data.players!.thisWeek} this week`} />
              <Tile label="Average pot" value={usd(data.money.averagePot)} sub={`biggest ${usd(data.money.biggestPot)}`} />
              <Tile label="Claimed by players" value={usd(data.money.claimed)} sub={`${usd(data.money.unclaimed)} still unclaimed`} />
            </div>

            <div className="mt-3 grid sm:grid-cols-3 gap-3">
              <Tile label="Live now" value={int(data.now!.live)} sub="hands being played on the private rollup" />
              <Tile label="Open now" value={int(data.now!.open)} sub="tables waiting for players" />
              <Tile label="Refunded" value={usd(data.money.refunded)} sub={`${data.games!.voided} stuck games voided, full buy-ins back`} />
            </div>

            {data.revenue && <RevenueSection r={data.revenue} byDay={data.byDay!} />}

            <div className="mt-3 grid lg:grid-cols-2 gap-3">
              <Card title="USDC volume by day" right={<span className="text-xs text-ink-400">last 14 days</span>}>
                <Bars rows={data.byDay!} value={(r) => r.volume} fmt={(n) => usd(n)} empty="No USDC volume in the last 14 days." />
              </Card>
              <Card
                title="Games by day"
                right={
                  <span className="flex gap-3 text-xs text-ink-400">
                    <span className="flex items-center gap-1">
                      <i className="w-2 h-2 rounded-sm bg-accent/80" />
                      USDC
                    </span>
                    <span className="flex items-center gap-1">
                      <i className="w-2 h-2 rounded-sm bg-ink-300/50" />
                      practice
                    </span>
                  </span>
                }
              >
                <Bars rows={data.byDay!} value={(r) => r.usdc + r.practice} stack={(r) => r.practice} fmt={(n) => `${n} games`} empty="No games in the last 14 days." />
              </Card>
            </div>

            <div className="mt-3 grid lg:grid-cols-[1fr_1.4fr] gap-3">
              <Card title="Table outcomes">
                <ul className="space-y-2">
                  {data.outcomes!.map((o) => {
                    const total = data.outcomes!.reduce((s, x) => s + x.count, 0) || 1;
                    return (
                      <li key={o.label}>
                        <div className="flex justify-between text-sm">
                          <span className="text-ink-100">{o.label}</span>
                          <span className="num text-ink-50">{o.count}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                          <div className="h-full bg-accent/70" style={{ width: `${(o.count / total) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
              <Card title="Tokens dealt" right={<span className="text-xs text-ink-400">hands that held it · avg move during a hand</span>}>
                <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5">
                  {data.tokens!.map((t) => (
                    <div key={t.symbol} className="flex items-center justify-between gap-3 text-sm">
                      <span className="num text-ink-100 w-16">{t.symbol}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                        <span className="block h-full bg-accent/60" style={{ width: `${(t.hands / Math.max(...data.tokens!.map((x) => x.hands), 1)) * 100}%` }} />
                      </span>
                      <span className="num text-ink-300 w-6 text-right">{t.hands}</span>
                      <span className={`num text-xs w-16 text-right ${t.avgChangePct === null ? "text-ink-400" : t.avgChangePct >= 0 ? "text-up" : "text-down"}`}>
                        {t.avgChangePct === null ? "—" : fmtPct(t.avgChangePct, 3)}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <div className="mt-3">
              <Card title="MagicBlock at work" right={<span className="text-xs text-ink-400">across {data.magicblock!.erGames} finished games</span>}>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    [int(data.magicblock!.moves), "moves played on the private rollup", "no fees, no popups"],
                    [int(data.magicblock!.crankTicks), "Hydra crank ticks", "turn timers enforced on-chain"],
                    [int(data.magicblock!.vrfDeals), "decks shuffled by VRF", "provably fair deals"],
                    [int(data.magicblock!.erGames), "games settled back to Solana", "results committed on-chain"],
                  ].map(([v, k, s]) => (
                    <div key={k} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
                      <div className="num text-2xl font-semibold text-grad">{v}</div>
                      <div className="text-sm text-ink-100 mt-0.5">{k}</div>
                      <div className="text-xs text-ink-400">{s}</div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <div className="mt-3 grid lg:grid-cols-[1.4fr_1fr] gap-3">
              <Card title="Leaderboard" right={<span className="text-xs text-ink-400">USDC games · net result</span>}>
                {data.leaderboard!.length === 0 ? (
                  <div className="text-sm text-ink-400">No USDC games yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-ink-400">
                          <th className="py-1.5 pr-3 font-normal">#</th>
                          <th className="py-1.5 pr-3 font-normal">Player</th>
                          <th className="py-1.5 pr-3 font-normal text-right">Games</th>
                          <th className="py-1.5 pr-3 font-normal text-right">Wins</th>
                          <th className="py-1.5 font-normal text-right">Net</th>
                        </tr>
                      </thead>
                      <tbody className="num">
                        {data.leaderboard!.map((p, i) => (
                          <tr key={p.wallet} className="border-t border-white/[0.06]">
                            <td className="py-2 pr-3 text-ink-400">{i + 1}</td>
                            <td className="py-2 pr-3">
                              <a href={explorer("address", p.wallet)} target="_blank" rel="noreferrer" className="text-ink-100 hover:text-accent">
                                <Who wallet={p.wallet} />
                              </a>
                            </td>
                            <td className="py-2 pr-3 text-right text-ink-300">{p.games}</td>
                            <td className="py-2 pr-3 text-right text-ink-300">{p.wins}</td>
                            <td className={`py-2 text-right ${p.net > 0 ? "text-up" : p.net < 0 ? "text-down" : "text-ink-300"}`}>
                              {p.net >= 0 ? "+" : "−"}
                              {usd(Math.abs(p.net))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
              <Card title="Protocol">
                <dl className="space-y-2.5 text-sm">
                  {[
                    ["Program", <a key="p" href={explorer("address", data.protocol!.program)} target="_blank" rel="noreferrer" className="num text-accent hover:underline">{short(data.protocol!.program, 4)} ↗</a>],
                    ["House fee", `${data.protocol!.feeBps / 100}%`],
                    ["Buy-in", `${data.protocol!.buyIn} USDC`],
                    ["Status", data.protocol!.paused ? "Paused" : "Running"],
                    ["Admin", <a key="a" href={explorer("address", data.protocol!.admin)} target="_blank" rel="noreferrer" className="num text-ink-100 hover:text-accent">{short(data.protocol!.admin, 4)} · {shownNet === "mainnet" ? "deployment wallet" : "multisig"}</a>],
                    ["Private validator", <span key="v" className="num text-ink-100">{short(data.protocol!.validator, 4)} · TEE</span>],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="flex justify-between gap-4">
                      <dt className="text-ink-400">{k}</dt>
                      <dd className="text-ink-100 text-right">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </div>

            <div className="mt-3">
              <Card title="Recent tables">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[720px]">
                    <thead>
                      <tr className="text-left text-xs text-ink-400">
                        <th className="py-1.5 pr-3 font-normal">Table</th>
                        <th className="py-1.5 pr-3 font-normal">Game</th>
                        <th className="py-1.5 pr-3 font-normal">Players</th>
                        <th className="py-1.5 pr-3 font-normal">Pot</th>
                        <th className="py-1.5 pr-3 font-normal">Winner · payout</th>
                        <th className="py-1.5 font-normal">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent!.map((g) => (
                        <tr key={g.address} className="border-t border-white/[0.06] align-top">
                          <td className="py-2.5 pr-3">
                            <a href={explorer("address", g.address)} target="_blank" rel="noreferrer" className="num text-ink-50 hover:text-accent">
                              #{g.id.slice(-6)}
                            </a>
                            <div className="text-[11px] text-ink-400">
                              {new Date(g.at * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-ink-100">{g.kind === "usdc" ? "USDC" : g.kind === "demo" ? "Practice" : "SOL (test)"}</td>
                          <td className="py-2.5 pr-3 num text-ink-300">{g.players}/4</td>
                          <td className="py-2.5 pr-3 num text-ink-100">{g.kind === "usdc" ? usd(g.pot) : `${g.pot}u`}</td>
                          <td className="py-2.5 pr-3 num text-ink-100">
                            {g.winners.length === 0
                              ? "—"
                              : g.winners.map((w) => (
                                  <div key={w.wallet}>
                                    <Who wallet={w.wallet} />
                                    {w.amount !== null && <span className="text-up"> · {usd(w.amount)}</span>}
                                  </div>
                                ))}
                          </td>
                          <td className="py-2.5">
                            <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${STATUS_TONE[g.status] ?? "text-ink-300 border-white/10"}`}>{g.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </>
        )}

        {data && (
          <p className="mt-6 text-xs text-ink-400">
            Read from {network} at {new Date(data.readAt).toLocaleTimeString([], { hour12: false })} · refreshes every minute
          </p>
        )}
      </div>
    </main>
  );
}
