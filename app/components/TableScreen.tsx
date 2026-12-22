"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActionName,
  formatChip,
  formatUsdc,
  handScore,
  payouts,
  scoreToPct,
  Session,
  TokenPayoutState,
  TOKENS,
  TURN_SLOTS,
  vaultPda,
} from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { BOT_STYLES, useActivity, useErClock, useHelpers, useMyHand, usePrices, useRevealedHands, useTable } from "@/lib/hooks";
import { botsAllowed, createTable, ensureSession, fillWithBots, joinTable, liveSession, playVsBots, teeSignIn } from "@/lib/game";
import { BOT_NAMES, explorerTx, fmtPct, money, short, stake } from "@/lib/format";
import { PokerTable, SeatView } from "./PokerTable";
import { ActionBar } from "./ActionBar";
import { MarketBoard } from "./MarketBoard";
import { ActivityFeed, MagicPanel } from "./Panels";
import { Showdown } from "./Showdown";
import { TokenCard } from "./cards";
import { LogoMark } from "./Logo";
import { useConnect } from "./ConnectWallet";
import { aiOf } from "@/lib/ai";
import { useAiTick } from "@/lib/useAi";
import { type Net, tableHref } from "@/lib/net";

export function TableScreen({ id, net: tableNet }: { id: string; net: Net }) {
  const tableId = useMemo(() => {
    try {
      return BigInt(id);
    } catch {
      return null;
    }
  }, [id]);
  const { player, reader, net, setNet } = usePlayer();
  // the whole page runs on the table's network; nothing renders until the clients are switched
  useEffect(() => setNet(tableNet), [tableNet, setNet]);
  const onNet = net === tableNet;
  const tee = useMemo(() => reader.teeAuth.public_(), [reader]);
  const { table, missing } = useTable(reader, onNet ? tableId : null);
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
  const [record, setRecord] = useState<(TokenPayoutState & { where: string }) | null>(null);
  const [claimSig, setClaimSig] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 520px)");
    const f = () => setNarrow(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  const { open: openConnect } = useConnect();
  const router = useRouter();
  const [restarting, setRestarting] = useState(false);
  const [, tick] = useState(0);
  const bettingStartedAt = useRef<number | null>(null);
  const showdownSeenAt = useRef<number | null>(null);

  const client = onNet ? (player?.client ?? null) : null;
  const helpers = useHelpers(onNet ? (player?.pubkey ?? null) : null, tableId, tableNet);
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
    setSession(null);
    void liveSession(client).then(setSession);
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
      if (table.kind === "demo") return;
      if (table.kind === "usdc") {
        // the CHIP is settled on the TEE (pay_chips); the evidence on Solana is the TokenPayout
        // record committed back with paid = true. Then every seat claims its USDC.
        for (let i = 0; i < 600 && !stop; i++) {
          const c = await reader.fetchPayout(table.address).catch(() => null);
          if (c) setRecord(c);
          if (c?.where === "base" && c.paid && !payoutSig) {
            const sigs = await reader.base.getSignaturesForAddress(c.address, { limit: 1 }, "confirmed").catch(() => []);
            if (sigs[0]) setPayoutSig(sigs[0].signature);
          }
          if (c?.where === "base" && c.paid && (c.claimed & 0b1111) === 0b1111) return;
          await new Promise((r) => setTimeout(r, 3000));
        }
        return;
      }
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
  }, [settledOnBase, table?.address.toBase58(), reader]);

  const live = TOKENS.map((t, i) => prices[i]?.raw ?? table?.startPrices[i] ?? 0n);
  const seatViews: SeatView[] = (table?.seats ?? []).map((p, s) => {
    const seed = p.toBase58();
    if (player && p.equals(player.pubkey)) return { name: "You", tag: s === 0 ? "host" : undefined, seed };
    const ai = aiOf(p);
    // devnet: AI seats look like other players (docs/AI_PLAYERS.md). With real money (mainnet)
    // every AI seat is labelled as one, always.
    if (ai) return { name: ai.name, tag: tableNet === "mainnet" ? "AI player" : s === 0 ? "host" : undefined, seed };
    const bi = helpers.botKeys.indexOf(p.toBase58());
    if (bi >= 0) return { name: BOT_NAMES[bi % BOT_NAMES.length], tag: `bot · ${BOT_STYLES[bi % BOT_STYLES.length]}`, seed };
    return { name: short(p), tag: s === 0 ? "host" : undefined, seed };
  });
  const nameOf = (s: number) => seatViews[s]?.name ?? `Seat ${s + 1}`;
  const aiTick = useAiTick(onNet ? table : null, tableNet);
  const activity = useActivity(table, nameOf);

  if (tableId === null) return <Center>Bad table id.</Center>;
  if (!table)
    return (
      <Center>
        {missing ? (
          <>
            <span>Table not found. It may have been closed, or the link is wrong.</span>
            <Link href="/#tables" className="btn-primary inline-block rounded-full px-7 py-3 text-sm">
              back to the lobby
            </Link>
          </>
        ) : (
          "Loading table…"
        )}
      </Center>
    );

  const slotNow = clock.now();
  const msPerSlot = clock.msPerSlot();
  const turnLeft = slotNow !== null && table.phaseName === "Betting" ? ((Number(table.turnDeadlineSlot) - slotNow) * msPerSlot) / 1000 : null;
  const marketLeft = table.showdownAt - Date.now() / 1000;
  const isHost = !!player && table.host.equals(player.pubkey);
  const seated = mySeat >= 0;
  const settled = table.phaseName === "Settled" && table.where === "base";
  const usdc = table.kind === "usdc";
  const recordPaid = usdc && record?.where === "base" && record.paid;
  const myClaimed = recordPaid && mySeat >= 0 && (record!.claimed & (1 << mySeat)) !== 0;
  const cancellable =
    table.phaseName === "Waiting" && table.where === "base" && (isHostOf(table, player?.pubkey) || Date.now() / 1000 >= table.createdAt + 600);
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
      await client.act(table.tableId, a, session ?? undefined, table);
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

  const claim = () =>
    guarded("Claiming your USDC…", async () => {
      const sig = await client!.claimUsdc(table.tableId);
      if (sig) setClaimSig(sig);
      const c = await reader.fetchPayout(table.address);
      if (c) setRecord(c);
    });
  const join = () =>
    guarded("Joining…", async () => (await joinTable(client!, table.tableId), await teeSignIn(client!), setAuthed(true), setSession(await liveSession(client!))));
  const copyInvite = async () => {
    await navigator.clipboard.writeText(window.location.href).catch(() => {});
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 1500);
  };
  const secs = (x: number | null) => (x === null ? "" : `${Math.max(0, Math.ceil(x))}s`);
  const mmss = (x: number) => `${Math.floor(Math.max(0, x) / 60)}:${String(Math.floor(Math.max(0, x) % 60)).padStart(2, "0")}`;
  const iFolded = seated && (table.folded & (1 << mySeat)) !== 0;
  const iWon = seated && (table.winners & (1 << mySeat)) !== 0;
  const myTurn = seated && table.phaseName === "Betting" && table.toAct === mySeat;
  const btn = "rounded-full px-5 py-2.5 text-sm font-semibold";
  const primaryBtn = `${btn} btn-primary`;
  const ghostBtn = `${btn} btn-ghost`;
  const step: Step = (() => {
    if (table.phaseName === "Cancelled") return { tone: "info", title: "This table was cancelled", detail: "Every buy-in was refunded in full.", actions: <Link href="/" className={primaryBtn}>Back to the lobby</Link> };
    if (table.phaseName === "Waiting") {
      const left = 4 - table.seatCount;
      const actions = (
        <>
          {!client && <button onClick={openConnect} className={primaryBtn}>Connect a wallet to join</button>}
          {client && !seated && left > 0 && (
            <button onClick={join} className={primaryBtn}>
              {usdc ? `Deposit ${stake(table, table.buyIn)} & join` : `Join · ${stake(table, table.buyIn)}`}
            </button>
          )}
          <button onClick={copyInvite} className={seated ? primaryBtn : ghostBtn}>
            {inviteCopied ? "Link copied ✓" : "Copy invite link"}
          </button>
          {client && isHost && left > 0 && botsAllowed(table.kind) && (
            <button
              onClick={() =>
                guarded("Funding bots…", async () => {
                  await fillWithBots(client, table.tableId, table.buyIn, left, table.kind);
                  helpers.restart();
                })
              }
              className={ghostBtn}
            >
              Fill {left} seat{left > 1 ? "s" : ""} with bots
            </button>
          )}
          {client && cancellable && (
            <button onClick={() => guarded("Cancelling and refunding every seat…", () => client.cancelTable(table.tableId))} className={`${ghostBtn} text-ink-300`}>
              Cancel & refund everyone
            </button>
          )}
        </>
      );
      if (left === 0) return { tone: "live", title: "Everyone's here, starting the game…", detail: "Moving the table to the private rollup and dealing.", actions: null };
      return {
        tone: seated ? "wait" : "action",
        title: seated
          ? usdc && aiTick?.status === "waiting" && aiTick.fillInSecs !== undefined
            ? `Waiting for ${left} more player${left > 1 ? "s" : ""} · open seats fill in ${aiTick.fillInSecs}s`
            : usdc && aiTick?.status === "filled"
              ? "Players are taking their seats…"
              : `Waiting for ${left} more player${left > 1 ? "s" : ""}`
          : `${table.seatCount} of 4 seated — take a seat`,
        detail: seated
          ? usdc
            ? aiTick?.status === "filled" && (aiTick as any).seats?.some((x: any) => !x.joined && /insufficient/.test(x.reason ?? ""))
              ? "Not enough players are available right now. Invite friends from the link, or cancel for a full refund."
              : "Friends can still join from the invite link. Open seats are filled automatically after a few seconds."
            : `Send the invite link to friends${botsAllowed(table.kind) ? " or fill the seats with bots" : ""}. The game starts when the table is full.`
          : usdc
            ? `You deposit ${stake(table, table.buyIn)} and play with 24 chips. If the table never fills, everyone gets a full refund.`
            : "Join to play, or watch from here.",
        actions,
        progress: table.seatCount / 4,
      };
    }
    if (table.phaseName === "Dealing") return { tone: "live", title: "Dealing", detail: "Shuffling with verifiable randomness. Your three tokens are dealt privately.", actions: null };
    if (table.phaseName === "Betting") {
      if (myTurn)
        return {
          tone: "action",
          title: `Your turn · ${secs(turnLeft)}`,
          detail: session ? "Pick your move in the actions panel. It's signed by your session key, so no popup." : "Pick your move in the actions panel.",
          // on wide screens the actions are always in view; the jump link is only for stacked layouts
          actions: <a href="#actions" className={`${primaryBtn} xl:hidden`}>Go to my actions ↓</a>,
        };
      if (iFolded) return { tone: "wait", title: "You folded", detail: usdc ? "Whatever you didn't bet comes back to you after the hand." : "Watch the rest of the hand.", actions: null };
      return {
        tone: "wait",
        title: `Waiting for ${nameOf(table.toAct)} · ${secs(turnLeft)}`,
        detail: `Betting round ${table.bettingRound} of 3. Idle players are checked or folded automatically when their timer runs out.`,
        actions: null,
      };
    }
    if (table.phaseName === "MarketRun")
      return { tone: "live", title: `Betting's over — the market decides in ${mmss(marketLeft)}`, detail: "Live prices keep moving every hand's score until the showdown.", actions: null };
    if (table.phaseName === "Showdown") return { tone: "live", title: "Showdown", detail: "Reading the final prices and revealing the hands…", actions: null };
    // Settled
    if (!settled) return { tone: "live", title: "Settling", detail: "Committing the result back to Solana…", actions: null };
    // one click: a new table of the same kind, buy-in and hand length (SOL tables are no longer offered)
    const sameKind = table.kind !== "sol";
    const modeQ = `/?mode=${table.kind === "usdc" ? "usdc" : "practice"}&secs=${table.marketSecs}#play`;
    const playAgain = () => {
      if (!client) return openConnect();
      setRestarting(true);
      void guarded(table.kind === "usdc" ? "Depositing and opening a new table…" : "Setting up a new table and 3 bots…", async () => {
        try {
          const id =
            table.kind === "usdc"
              ? (await createTable(client, table.buyIn, table.marketSecs, "usdc")).tableId
              : (await playVsBots(client, table.buyIn, table.marketSecs, table.kind)).tableId;
          await teeSignIn(client);
          router.push(tableHref(id, tableNet));
        } finally {
          setRestarting(false);
        }
      });
    };
    const again = sameKind ? (
      <>
        <button onClick={playAgain} disabled={restarting} className={`${primaryBtn} disabled:opacity-60`}>
          {restarting ? "Starting…" : table.kind === "usdc" ? `Play again · ${stake(table, table.buyIn)}` : "Play again"}
        </button>
        <Link href={modeQ} className={ghostBtn}>
          Change game
        </Link>
      </>
    ) : (
      <Link href="/#play" className={primaryBtn}>Play again</Link>
    );
    if (usdc && seated) {
      if (!recordPaid) return { tone: "live", title: iWon ? "You won! Settling the chips…" : "Settling the chips…", detail: "Takes a few seconds on the private rollup.", actions: null };
      const amt = formatUsdc(record!.amounts[mySeat]);
      if (myClaimed) return { tone: "done", title: `${amt} USDC is in your wallet ✓`, detail: iWon ? "Nice hand." : "Thanks for playing.", actions: again };
      return {
        tone: "action",
        title: record!.voided ? `Game voided — claim your ${amt} USDC` : iWon ? `You won! Claim ${amt} USDC` : `Claim your ${amt} USDC`,
        detail: "One approval sends it straight from the table's escrow to your wallet.",
        actions: (
          <>
            <button onClick={claim} className={primaryBtn}>Claim {amt} USDC</button>
            <Link href={modeQ} className={ghostBtn}>New game</Link>
          </>
        ),
      };
    }
    const winnerNames = [0, 1, 2, 3].filter((x) => table.winners & (1 << x)).map(nameOf).join(" & ");
    return {
      tone: "done",
      title: iWon ? `You won ${money(table, table.pot)}!` : table.voided ? "Game voided — everyone was refunded" : `${winnerNames} won ${money(table, table.pot)}`,
      detail: seated ? (table.kind === "sol" ? "Winnings were paid to your wallet automatically." : "See the showdown below.") : "See the showdown below.",
      actions: again,
    };
  })();

  // Once the game starts, the live activity takes the right column; the MagicBlock evidence moves under the table.
  const started = table.phaseName !== "Waiting" && table.phaseName !== "Cancelled";
  const magic = (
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
  );
  // A live hand with you in it: lay the page out to fit one screen on wide displays.
  const focus = started && seated && !settled;
  const tableView = (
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
  );
  const handPanel = (compact: boolean) => (
    <div className={`surface-glow rounded-[28px] ${compact ? "p-4" : "p-5"}`}>
      <div className="flex items-baseline justify-between gap-6">
        <h3 className="eyebrow">Your hand</h3>
        {myScore !== null && !iFolded && (
          <span className={`pct-pill px-2.5 py-1 num text-sm font-semibold ${myScore > 0 ? "text-up" : myScore < 0 ? "text-down" : "text-ink-300"}`}>
            score {fmtPct(myScore, 4)}
          </span>
        )}
      </div>
      <div className={`flex gap-3 ${compact ? "mt-2" : "mt-3"}`}>
        {myHand?.dealt ? (
          myHand.tokens.map((k) => (
            <TokenCard key={k} index={k} start={table.startPrices[k] || undefined} live={settled ? table.endPrices[k] : live[k]} size={compact || narrow ? "md" : "lg"} highlight />
          ))
        ) : (
          <div className={`text-sm text-ink-400 px-4 ${compact ? "py-4" : "py-10"}`}>
            {table.dealt ? (authed ? "Reading your hand from the TEE…" : "Sign in to see your hand") : "Cards are dealt by VRF once the table is delegated."}
          </div>
        )}
      </div>
      {!compact && <div className="text-[10px] text-ink-400 mt-3">Only you can read these: the hand account&apos;s permission lists you as the only member.</div>}
    </div>
  );
  const actions = (
    <div id="actions" className="scroll-mt-24">
      <ActionBar table={table} mySeat={mySeat} busy={busy} hasSession={!!session} onAct={act} error={actErr} />
    </div>
  );
  const market = (
    <MarketBoard
      prices={prices}
      history={history}
      startPrices={table.startPrices.some((p) => p > 0n) ? table.startPrices : undefined}
      dealtMask={table.dealtMask}
      mine={myHand?.dealt ? myHand.tokens : []}
      sinceMs={bettingStartedAt.current ?? undefined}
    />
  );

  return (
    <main className="grid-bg flex-1">
      <div className={`mx-auto max-w-[1400px] px-5 ${focus ? "py-4 xl:flex xl:flex-col xl:h-[calc(100dvh-4rem)] xl:min-h-[640px]" : "py-6"}`}>
        <div className={`flex flex-wrap items-center gap-3 ${focus ? "mb-3" : "mb-5"}`}>
          <Link href="/" className="btn-ghost rounded-full px-3 py-1.5 text-xs text-ink-300">
            ← lobby
          </Link>
          <h1 className="text-2xl font-semibold text-ink-50">
            Table <span className="num text-grad">#{table.tableId.toString().slice(-6)}</span>
          </h1>
          <span className="chip num text-[11px] text-ink-300">
            {stake(table, table.buyIn)} buy-in · 1u = {usdc ? `1 CHIP (${formatUsdc(table.unit)} USDC)` : stake(table, table.unit, 4)} · {Math.round(table.marketSecs / 60) || "<1"}-min hands · on{" "}
            {table.where === "tee" ? "the private rollup (TEE)" : "Solana"}
          </span>
          <div className="flex-1" />
          {helpers.status === "running" && <span className="text-[11px] text-ink-400">this browser runs the dealer{helpers.botKeys.length ? ` + ${helpers.botKeys.length} bots` : ""}</span>}
          {helpers.status === "sweeping" && <span className="text-[11px] text-accent">returning the bot & dealer SOL…</span>}
          {helpers.status === "done" && <span className="text-[11px] text-ink-400">bot & dealer SOL returned</span>}
        </div>

        <NextStepBanner step={step} compact={focus} />
        {notice && <div role="status" className={`rise mb-4 surface rounded-full inline-flex px-4 py-2 text-sm ${notice.startsWith("Failed") ? "text-down" : "text-accent"}`}>{notice}</div>}
        {client && seated && !authed && table.dealt && table.where === "tee" && (
          <div className="mb-4 surface-glow rounded-3xl p-4 flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-100">Sign in to the private rollup to see your hand (one message signature).</span>
            <button onClick={() => guarded("Waiting for the signature…", async () => (await teeSignIn(client), setAuthed(true)))} className="btn-primary rounded-full px-4 py-2 text-xs">
              Sign in
            </button>
          </div>
        )}
        {client && seated && !session && !settled && table.phaseName !== "Waiting" && (
          <div className="mb-4 surface rounded-3xl p-4 flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-300">No session key in this browser: each action will ask your wallet.</span>
            <button onClick={() => guarded("Creating a session key…", async () => setSession(await ensureSession(client)))} className="btn-ghost rounded-full px-4 py-2 text-xs">
              Create session key
            </button>
          </div>
        )}

        {usdc && settled && (
          <div className="mb-6 surface-glow rounded-[28px] p-5">
            <div className="flex flex-wrap items-center gap-4">
              <div className="eyebrow">USDC settlement</div>
              {!recordPaid && <span className="text-sm text-accent animate-pulse">Settling the CHIP on the private rollup…</span>}
              {recordPaid && record!.voided && <span className="text-sm text-ink-100">Game voided: every seat gets its whole buy-in back.</span>}
              <div className="flex-1" />
              {payoutSig && (
                <a href={explorerTx(payoutSig)} target="_blank" className="chip chip-brand text-xs">
                  record on Solana ↗
                </a>
              )}
            </div>
            {recordPaid && (
              <>
                <div className="grid sm:grid-cols-4 gap-3 mt-3">
                  {[0, 1, 2, 3].map((s) => (
                    <div
                      key={s}
                      className={`relative overflow-hidden rounded-3xl p-4 ${s === mySeat ? "tile-lime text-white" : "surface"}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className={`text-xs ${s === mySeat ? "text-accent" : "text-ink-300"}`}>{nameOf(s)}</div>
                        <span className="w-5 h-5 rounded-full bg-[#2775ca] grid place-items-center text-[9px] font-bold text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.4)]">$</span>
                      </div>
                      <div className="num text-xl font-bold mt-2">{formatUsdc(record!.amounts[s])} <span className="text-xs font-medium opacity-75">USDC</span></div>
                      <div className={`num text-[11px] ${s === mySeat ? "text-ink-300" : "text-ink-400"}`}>
                        {formatChip(record!.chips[s])} CHIP · bet {(record!.totalContrib[s] / record!.unit).toString()}
                      </div>
                      <div className="text-[11px] mt-2">
                        {record!.claimed & (1 << s) ? (
                          <span className="pct-pill px-2 py-0.5 text-up">✓ claimed</span>
                        ) : (
                          <span className="pct-pill px-2 py-0.5 text-ink-300">unclaimed</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {record!.rake > 0n && (
                  <div className="text-[11px] text-ink-400 mt-2">
                    House fee ({record!.rakeBps / 100}% of the pot, from the winner&apos;s share): {formatUsdc(record!.rake)} USDC ·{" "}
                    {record!.claimed & (1 << 4) ? "collected to the treasury" : "collected with the first claim"}
                  </div>
                )}
                {claimSig && (
                  <a href={explorerTx(claimSig)} target="_blank" className="inline-flex mt-4 chip chip-brand text-xs">
                    your claim transaction ↗
                  </a>
                )}
              </>
            )}
          </div>
        )}

        {settled && revealed && (
          <div className="mb-6">
            <Showdown
              table={table}
              hands={revealed}
              seatViews={seatViews}
              payout={recordPaid ? record!.amounts : table.voided ? [0, 1, 2, 3].map(() => table.buyIn) : payouts(table.buyIn, table.totalContrib, table.pot, table.winners, table.buyIn * 4n)}
              payoutSig={payoutSig}
              history={history}
              bettingStartedAt={bettingStartedAt.current}
              showdownAt={showdownSeenAt.current}
            />
          </div>
        )}

        {focus ? (
          // During a hand on wide screens everything you need fits in one screen: table on the left;
          // activity (scrolls), your hand and your actions on the right. Extras sit below the fold.
          <>
            <div className="grid xl:grid-cols-[1fr_400px] xl:grid-rows-[minmax(0,1fr)] gap-4 xl:flex-1 xl:min-h-0">
              <div className="min-w-0 xl:min-h-0 xl:[container-type:size] flex items-center justify-center">
                <div className="w-full max-w-[min(820px,160cqh)] mx-auto">{tableView}</div>
              </div>
              <div className="flex flex-col gap-3 min-h-0">
                <div className="hidden xl:flex flex-col flex-1 min-h-[180px]">
                  <ActivityFeed items={activity} fill />
                </div>
                {handPanel(true)}
                {actions}
              </div>
            </div>
          </>
        ) : (
          <div className="grid xl:grid-cols-[1fr_380px] gap-6">
            <div className="space-y-6 min-w-0">
              <div className="py-2 sm:py-8 sm:px-6">{tableView}</div>
              {seated && (
                <div className="grid lg:grid-cols-[auto_1fr] gap-6 items-start">
                  {handPanel(false)}
                  {actions}
                </div>
              )}
              {started ? <div className="hidden xl:block">{magic}</div> : <ActivityFeed items={activity} />}
            </div>

            <div className="space-y-6">
              {started ? (
                <>
                  <ActivityFeed items={activity} tall />
                  {/* stacked layout: the evidence panel goes after the activity, not before it */}
                  <div className="xl:hidden">{magic}</div>
                </>
              ) : (
                magic
              )}
              {market}
            </div>
          </div>
        )}
      </div>
      {focus && (
        // below the one-screen game area: activity (narrow screens), MagicBlock evidence, market board
        <div className="mx-auto max-w-[1400px] px-5 pb-8 grid xl:grid-cols-[1fr_400px] gap-6 items-start">
          <div className="xl:hidden">
            <ActivityFeed items={activity} tall />
          </div>
          {magic}
          {market}
        </div>
      )}
    </main>
  );
}

const isHostOf = (t: { host: { equals(k: any): boolean } }, me?: { toBase58(): string } | null) => !!me && t.host.equals(me);

type Step = { tone: "action" | "wait" | "live" | "done" | "info"; title: string; detail: string; actions: React.ReactNode; progress?: number };

/** The one thing to do (or wait for) right now, with its button. */
function NextStepBanner({ step, compact }: { step: Step; compact?: boolean }) {
  const ring = {
    action: "surface-glow",
    wait: "surface",
    live: "surface shadow-[0_20px_60px_-30px_rgba(63,207,142,0.6)]",
    done: "surface shadow-[0_20px_60px_-30px_rgba(79,240,176,0.5)]",
    info: "surface",
  }[step.tone];
  const dot = { action: "btn-primary", wait: "bg-ink-400", live: "bg-violet animate-pulse", done: "bg-up", info: "bg-ink-400" }[step.tone];
  return (
    <div className={`rise rounded-[28px] ${compact ? "mb-3 px-5 py-3" : "mb-5 p-5 sm:p-6"} ${ring}`} role="status" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className={`w-3 h-3 rounded-full shrink-0 ${dot}`} />
        <div className="flex-1 min-w-[220px]">
          <div className={`font-display font-semibold text-ink-50 ${compact ? "text-base sm:text-lg" : "text-lg sm:text-xl"}`}>{step.title}</div>
          <div className="text-xs sm:text-sm text-ink-300 mt-0.5">{step.detail}</div>
        </div>
        {step.actions && <div className="flex flex-wrap gap-2">{step.actions}</div>}
      </div>
      {step.progress !== undefined && (
        <div className={`${compact ? "mt-2" : "mt-4"} h-1.5 rounded-full bg-white/[0.06] overflow-hidden`}>
          <div className="h-full btn-primary !shadow-none transition-all" style={{ width: `${step.progress * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex-1 grid place-items-center text-ink-300 text-sm">
      <div className="flex flex-col items-center gap-4">
        <LogoMark size={52} className="animate-pulse drop-shadow-[0_10px_30px_rgba(166,240,140,0.35)]" />
        {children}
      </div>
    </main>
  );
}
