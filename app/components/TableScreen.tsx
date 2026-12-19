"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActionName, payouts, scoreToPct, Session, TOKENS, TURN_SLOTS, vaultPda, handScore } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { useActivity, useErClock, useHelpers, useMyHand, usePrices, useRevealedHands, useTable } from "@/lib/hooks";
import { ensureSession, fillWithBots, joinTable, mySession, teeSignIn } from "@/lib/game";
import { BOT_NAMES, fmtPct, short, sol } from "@/lib/format";
import { PokerTable, SeatView } from "./PokerTable";
import { ActionBar } from "./ActionBar";
import { MarketBoard } from "./MarketBoard";
import { ActivityFeed, MagicPanel } from "./Panels";
import { Showdown } from "./Showdown";
import { TokenCard } from "./cards";

export function TableScreen({ id }: { id: string }) {
  const tableId = useMemo(() => {
    try {
      return BigInt(id);
    } catch {
      return null;
    }
  }, [id]);
  const { player, reader } = usePlayer();
  const tee = useMemo(() => reader.teeAuth.public_(), [reader]);
  const { table, missing } = useTable(reader, tableId);
  const clock = useErClock(tee);
  const { prices, history } = usePrices(tee);
  const [authed, setAuthed] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<ActionName | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [myActions, setMyActions] = useState(0);
  const [privacy, setPrivacy] = useState<string | null>(null);
  const [payoutSig, setPayoutSig] = useState<string | null>(null);
  const [commitSig, setCommitSig] = useState<string | null>(null);
  const [, tick] = useState(0);
  const bettingStartedAt = useRef<number | null>(null);
  const showdownSeenAt = useRef<number | null>(null);

  const client = player?.client ?? null;
  const helpers = useHelpers(player?.pubkey ?? null, tableId);
  const mySeat = table && player ? table.seats.slice(0, table.seatCount).findIndex((s) => s.equals(player.pubkey)) : -1;
  const myHand = useMyHand(client, table, authed);
  const revealed = useRevealedHands(reader, table);

  // re-render for countdowns
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(i);
  }, []);

  useEffect(() => {
    if (!client) return;
    setSession(mySession(client));
    setAuthed(client.teeAuth.has(client.me));
    // Burner wallets sign the TEE challenge locally: authenticate without asking.
    if (player?.kind === "burner" && !client.teeAuth.has(client.me)) void teeSignIn(client).then(() => setAuthed(true));
  }, [client, player?.kind]);

  useEffect(() => {
    if (table?.phaseName === "Betting" && !bettingStartedAt.current) bettingStartedAt.current = Date.now();
    // Betting started on this page and the hand reached its end: the replay chart stops here.
    if (bettingStartedAt.current && !showdownSeenAt.current && (table?.phaseName === "Showdown" || table?.phaseName === "Settled"))
      showdownSeenAt.current = Date.now();
  }, [table?.phaseName]);

  // Privacy proof: with my own TEE token, try to read an opponent's hand. The TEE must refuse.
  useEffect(() => {
    if (!client || !table || !authed || mySeat < 0 || !table.dealt || table.where !== "tee" || privacy) return;
    const opp = table.seats[(mySeat + 1) % 4];
    void client.fetchHand(table.address, opp, "tee").then(
      (h) => setPrivacy(h ? "⚠ opponent hand was readable" : `Checked: reading ${short(opp)}'s hand with your TEE token returns nothing`),
      () => setPrivacy("Checked: the TEE refused to serve an opponent's hand"),
    );
  }, [client, table, authed, mySeat, privacy]);

  // Payout evidence once the table is back on Solana.
  const settledOnBase = table?.where === "base" && table.phaseName === "Settled";
  useEffect(() => {
    if (!table || !settledOnBase || payoutSig) return;
    let stop = false;
    const run = async () => {
      const vault = vaultPda(table.address);
      for (let i = 0; i < 60 && !stop; i++) {
        const [bal, sigs, tsigs] = await Promise.all([
          reader.base.getBalance(vault, "confirmed"),
          reader.base.getSignaturesForAddress(vault, { limit: 1 }, "confirmed"),
          reader.base.getSignaturesForAddress(table.address, { limit: 1 }, "confirmed"),
        ]).catch(() => [null, [], []] as const);
        if (tsigs?.[0]) setCommitSig(tsigs[0].signature);
        if (bal === 0 && sigs?.[0]) {
          setPayoutSig(sigs[0].signature);
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [settledOnBase, table, payoutSig, reader]);

  const live = TOKENS.map((t, i) => prices[i]?.raw ?? table?.startPrices[i] ?? 0n);
  const seatViews: SeatView[] = (table?.seats ?? []).map((p, s) => {
    if (player && p.equals(player.pubkey)) return { name: "You", tag: s === 0 ? "host" : undefined };
    const bi = helpers.botKeys.indexOf(p.toBase58());
    if (bi >= 0) return { name: BOT_NAMES[bi % BOT_NAMES.length], tag: "bot" };
    return { name: short(p), tag: s === 0 ? "host" : undefined };
  });
  const nameOf = (s: number) => seatViews[s]?.name ?? `Seat ${s + 1}`;
  const activity = useActivity(table, nameOf);

  if (tableId === null) return <Center>Bad table id.</Center>;
  if (!table) return <Center>{missing ? "Table not found on devnet." : "Loading table…"}</Center>;

  const slotNow = clock.now();
  const msPerSlot = clock.msPerSlot();
  const turnLeft = slotNow !== null && table.phaseName === "Betting" ? ((Number(table.turnDeadlineSlot) - slotNow) * msPerSlot) / 1000 : null;
  const marketLeft = table.showdownAt - Date.now() / 1000;
  const isHost = !!player && table.host.equals(player.pubkey);
  const seated = mySeat >= 0;
  const settled = table.phaseName === "Settled" && table.where === "base";
  // Live score while the hand runs; the program's own score once it is settled.
  const myScore = !myHand?.dealt || !table.startPrices.some((p) => p > 0n)
    ? null
    : table.phaseName === "Settled"
      ? scoreToPct(table.scores[mySeat])
      : scoreToPct(handScore(myHand.tokens, table.startPrices, live));
  const feedAge = prices.reduce((m, p) => (p ? Math.max(m, p.publishTimeMs) : m), 0);

  const act = async (a: ActionName) => {
    if (!client) return;
    setBusy(a);
    setActErr(null);
    try {
      await client.act(table.tableId, a, session ?? undefined);
      setMyActions((n) => n + 1);
    } catch (e: any) {
      setActErr(String(e?.message ?? e).slice(0, 200));
    } finally {
      setBusy(null);
    }
  };
  const guarded = async (msg: string, f: () => Promise<unknown>) => {
    setNotice(msg);
    try {
      await f();
      setNotice(null);
    } catch (e: any) {
      setNotice(`Failed: ${String(e?.message ?? e).slice(0, 160)}`);
    }
  };

  return (
    <main className="grid-bg flex-1">
      <div className="mx-auto max-w-[1400px] px-5 py-6">
        <div className="flex flex-wrap items-center gap-3 mb-5">
          <Link href="/" className="text-xs text-ink-400 hover:text-ink-100">
            ← lobby
          </Link>
          <h1 className="text-lg font-semibold text-ink-50">
            Table <span className="num">#{table.tableId.toString().slice(-6)}</span>
          </h1>
          <span className="num text-xs text-ink-400">
            {sol(table.buyIn)} SOL buy-in · 1u = {sol(table.unit, 4)} SOL · {Math.round(table.marketSecs / 60) || "<1"}-min hands · on{" "}
            {table.where === "tee" ? "the private rollup (TEE)" : "Solana devnet"}
          </span>
          <div className="flex-1" />
          {helpers.status === "running" && <span className="text-[11px] text-ink-400">this browser runs the dealer{helpers.botKeys.length ? ` + ${helpers.botKeys.length} bots` : ""}</span>}
          {helpers.status === "sweeping" && <span className="text-[11px] text-gold">sweeping bot & dealer SOL back to you…</span>}
          {helpers.status === "done" && <span className="text-[11px] text-ink-400">bot & dealer SOL returned</span>}
        </div>

        {table.phaseName === "Waiting" && (
          <div className="mb-5 rounded-2xl border border-ink-700 bg-ink-900/80 p-4 flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-100">
              Waiting for players · {table.seatCount}/4 seated
            </span>
            <span className="text-xs text-ink-400">Share this page&apos;s link, or fill the empty seats with bots.</span>
            <div className="flex-1" />
            {client && !seated && table.seatCount < 4 && (
              <button
                onClick={() => guarded("Joining…", async () => (await joinTable(client, table.tableId), await teeSignIn(client), setAuthed(true), setSession(mySession(client))))}
                className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-ink-950"
              >
                Join · {sol(table.buyIn)} SOL
              </button>
            )}
            {client && isHost && table.seatCount < 4 && (
              <button
                onClick={() =>
                  guarded("Funding bots…", async () => {
                    await fillWithBots(client, table.tableId, table.buyIn, 4 - table.seatCount);
                    helpers.restart();
                  })
                }
                className="rounded-xl border border-ink-600 px-4 py-2 text-sm text-ink-50 hover:bg-ink-800"
              >
                Fill {4 - table.seatCount} seat{4 - table.seatCount > 1 ? "s" : ""} with bots
              </button>
            )}
          </div>
        )}
        {notice && <div className="mb-4 text-sm text-gold">{notice}</div>}
        {client && seated && !authed && table.dealt && table.where === "tee" && (
          <div className="mb-4 rounded-2xl border border-gold/40 bg-gold/5 p-3 flex items-center gap-3">
            <span className="text-sm text-ink-100">Sign in to the private rollup to see your hand (one message signature).</span>
            <button onClick={() => guarded("Waiting for the signature…", async () => (await teeSignIn(client), setAuthed(true)))} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-ink-950">
              Sign in
            </button>
          </div>
        )}
        {client && seated && !session && !settled && table.phaseName !== "Waiting" && (
          <div className="mb-4 rounded-2xl border border-ink-700 bg-ink-900/80 p-3 flex items-center gap-3">
            <span className="text-sm text-ink-300">No session key in this browser: each action will ask your wallet.</span>
            <button onClick={() => guarded("Creating a session key…", async () => setSession(await ensureSession(client)))} className="rounded-lg border border-ink-600 px-3 py-1.5 text-xs text-ink-50">
              Create session key
            </button>
          </div>
        )}

        {settled && revealed && (
          <div className="mb-6">
            <Showdown
              table={table}
              hands={revealed}
              seatViews={seatViews}
              payout={payouts(table.buyIn, table.totalContrib, table.pot, table.winners, table.buyIn * 4n)}
              payoutSig={payoutSig}
              history={history}
              bettingStartedAt={bettingStartedAt.current}
              showdownAt={showdownSeenAt.current}
            />
          </div>
        )}

        <div className="grid xl:grid-cols-[1fr_380px] gap-6">
          <div className="space-y-6 min-w-0">
            <div className="py-8 px-6">
              <PokerTable
                table={table}
                mySeat={mySeat}
                seatViews={seatViews}
                myHand={myHand}
                revealed={revealed}
                turnSecsLeft={turnLeft}
                turnSecsTotal={(TURN_SLOTS * msPerSlot) / 1000}
                marketSecsLeft={marketLeft}
                live={live}
              />
            </div>

            {seated && (
              <div className="grid lg:grid-cols-[auto_1fr] gap-6 items-start">
                <div className="rounded-2xl border border-gold/30 bg-ink-900/80 p-4">
                  <div className="flex items-baseline justify-between gap-6">
                    <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300">Your hand</h3>
                    {myScore !== null && (
                      <span className={`num text-sm font-semibold ${myScore > 0 ? "text-up" : myScore < 0 ? "text-down" : "text-ink-300"}`}>
                        score {fmtPct(myScore, 4)}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-3 mt-3">
                    {myHand?.dealt ? (
                      myHand.tokens.map((k) => <TokenCard key={k} index={k} start={table.startPrices[k] || undefined} live={settled ? table.endPrices[k] : live[k]} size="lg" highlight />)
                    ) : (
                      <div className="text-sm text-ink-400 py-10 px-4">
                        {table.dealt ? (authed ? "Reading your hand from the TEE…" : "Sign in to see your hand") : "Cards are dealt by VRF once the table is delegated."}
                      </div>
                    )}
                  </div>
                  <div className="text-[10px] text-ink-400 mt-3">Only you can read these: the hand account&apos;s permission lists you as the only member.</div>
                </div>
                <ActionBar table={table} mySeat={mySeat} busy={busy} hasSession={!!session} onAct={act} error={actErr} />
              </div>
            )}
            <ActivityFeed items={activity} />
          </div>

          <div className="space-y-6">
            <MagicPanel
              table={table}
              steps={helpers.steps}
              privacy={privacy}
              sessionSigner={session?.signer.publicKey.toBase58() ?? null}
              myActions={myActions}
              feedAgeMs={feedAge ? Math.max(0, Date.now() - feedAge) : null}
              payoutSig={payoutSig}
              commitSig={commitSig}
            />
            <MarketBoard
              prices={prices}
              history={history}
              startPrices={table.startPrices.some((p) => p > 0n) ? table.startPrices : undefined}
              dealtMask={table.dealtMask}
              mine={myHand?.dealt ? myHand.tokens : []}
              sinceMs={bettingStartedAt.current ?? undefined}
            />
          </div>
        </div>
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="flex-1 grid place-items-center text-ink-300 text-sm">{children}</main>;
}
