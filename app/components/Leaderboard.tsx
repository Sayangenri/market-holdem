"use client";
import { useEffect, useState } from "react";
import { LeaderboardEntry, MAX_USERNAME, SOAR_LEADERBOARD } from "@market-holdem/sdk";
import { usePlayer } from "@/lib/providers";
import { explorerAddr, short, sol } from "@/lib/format";

type Status = { profile: boolean; registered: boolean; username: string | null };

/** SOAR leaderboard: biggest single-hand net profits, read straight from the on-chain top list. */
export function Leaderboard() {
  const { player, reader } = usePlayer();
  const [rows, setRows] = useState<LeaderboardEntry[] | null>(null);
  const [me, setMe] = useState<Status | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let stop = false;
    const run = async () => {
      while (!stop) {
        const r = await reader.leaderboard().catch(() => null);
        if (!stop && r) setRows(r);
        await new Promise((res) => setTimeout(res, 20_000));
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [reader, refresh]);

  useEffect(() => {
    if (!player) return setMe(null);
    let stop = false;
    reader
      .soarStatus(player.pubkey)
      .then((s) => !stop && (setMe(s), setName((n) => n || s.username || "")))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [player, reader, refresh]);

  const join = async () => {
    if (!player) return;
    setBusy(true);
    setErr(null);
    try {
      await player.client.registerForLeaderboard(name);
      setRefresh((x) => x + 1);
    } catch (e: any) {
      setErr(String(e?.message ?? e).slice(0, 200));
    } finally {
      setBusy(false);
    }
  };

  const mine = (e: LeaderboardEntry) => !!player && !!e.user && e.user.equals(player.pubkey);

  return (
    <section>
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="text-xs uppercase tracking-[0.18em] text-ink-300">Leaderboard</h3>
        <a href={explorerAddr(SOAR_LEADERBOARD)} target="_blank" rel="noreferrer" className="text-[10px] text-ink-400 hover:text-accent">
          biggest wins · SOAR ↗
        </a>
      </div>
      <div className="rounded-2xl border border-ink-700 bg-ink-900/70">
        <div className="divide-y divide-ink-800">
          {rows === null && <div className="p-4 text-sm text-ink-400">Loading…</div>}
          {rows?.length === 0 && <div className="p-4 text-sm text-ink-400">No wins recorded yet. Join, then win a hand.</div>}
          {rows?.map((e) => (
            <div key={e.player.toBase58()} className={`flex items-center gap-3 px-4 py-2.5 ${mine(e) ? "bg-accent/10" : ""}`}>
              <span className={`num w-5 text-xs ${e.rank <= 3 ? "text-accent" : "text-ink-400"}`}>{e.rank}</span>
              <span className="flex-1 min-w-0 truncate text-sm text-ink-50">
                {e.username ?? short(e.player)}
                {mine(e) && <span className="ml-2 text-[10px] text-accent">you</span>}
              </span>
              <span className="num text-sm text-up">+{sol(e.score, 4)} SOL</span>
            </div>
          ))}
        </div>
        {player && me && !me.registered && (
          <div className="border-t border-ink-800 p-4">
            <div className="text-xs text-ink-300 mb-2">Put your wins on the board: one signature, ~0.003 SOL of rent.</div>
            <div className="flex gap-2">
              <input
                value={name}
                maxLength={MAX_USERNAME}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="flex-1 min-w-0 rounded-lg border border-ink-600 bg-ink-950 px-3 py-1.5 text-sm text-ink-50 placeholder:text-ink-400 focus:border-accent outline-none"
              />
              <button
                disabled={busy || !name.trim()}
                onClick={join}
                className="rounded-lg bg-accent/90 px-3 py-1.5 text-xs font-semibold text-ink-950 hover:bg-accent disabled:opacity-50"
              >
                {busy ? "Joining…" : "Join"}
              </button>
            </div>
            {err && <div className="mt-2 text-[11px] text-down break-words">{err}</div>}
          </div>
        )}
        {player && me?.registered && (
          <div className="border-t border-ink-800 px-4 py-2.5 text-[11px] text-ink-400">
            Playing as <span className="text-ink-100">{me.username}</span> · your wins are recorded after each payout
          </div>
        )}
      </div>
    </section>
  );
}
