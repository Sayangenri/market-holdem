// Game rules. Every number here comes from the program (programs/market_holdem/src: betting.rs,
// scoring.rs, state.rs, lib.rs `open_betting`) or the live config (house fee 3% = rake_bps 300, USDC tables only): keep them in step.
import Link from "next/link";
import type { ReactNode } from "react";
import { TOKENS } from "@market-holdem/sdk";

const SECTIONS = [
  ["glance", "At a glance"],
  ["cards", "Your cards & score"],
  ["start", "Buy-in & ante"],
  ["rounds", "Betting rounds"],
  ["actions", "Every action"],
  ["timer", "Turn timer"],
  ["end", "How a hand ends"],
  ["win", "Who wins"],
  ["money", "Pot & prize money"],
  ["paid", "Getting paid"],
  ["safety", "If something goes wrong"],
] as const;

function Section({ id, n, title, children }: { id: string; n: number; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 surface rounded-[28px] p-5 sm:p-7">
      <div className="flex items-baseline gap-3">
        <span className="num text-xs text-accent">{String(n).padStart(2, "0")}</span>
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-ink-50">{title}</h2>
      </div>
      <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-ink-100">{children}</div>
    </section>
  );
}

const Stat = ({ k, v }: { k: string; v: string }) => (
  <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
    <div className="num text-2xl font-semibold text-grad">{v}</div>
    <div className="text-xs text-ink-400 mt-0.5">{k}</div>
  </div>
);

const Note = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-accent/20 bg-accent/[0.06] px-4 py-3 text-sm text-ink-100">{children}</div>
);

const ACTIONS: { name: string; tone: string; does: string; when: string; whenNot: string; cost: string }[] = [
  {
    name: "Check",
    tone: "text-ink-100 border-white/15",
    does: "Pass without adding chips. You stay in the hand.",
    when: "Nobody has bet this round, or you have already matched the current bet.",
    whenNot: "Someone bet or raised more than you have put in this round: you must Call, Raise or Fold.",
    cost: "0",
  },
  {
    name: "Bet",
    tone: "text-accent border-accent/40",
    does: "Open the betting for this round.",
    when: "Nobody has bet yet in this round.",
    whenNot: "There is already a bet this round: use Raise instead.",
    cost: "1u in round 1, 2u in rounds 2 and 3",
  },
  {
    name: "Call",
    tone: "text-ink-100 border-white/15",
    does: "Match the current bet so you stay in.",
    when: "Someone has bet or raised more than you have put in this round.",
    whenNot: "There is nothing to match (then you can Check).",
    cost: "The difference between the current bet and what you put in this round",
  },
  {
    name: "Raise",
    tone: "text-accent border-accent/40",
    does: "Match the current bet and add one more bet on top. Everyone else must answer again.",
    when: "There is a bet this round and fewer than 3 raises have been made.",
    whenNot: "Nobody has bet yet (use Bet), or the round already has 3 raises (only Call or Fold).",
    cost: "What you owe plus one bet size. The button shows the total, e.g. Raise +3u",
  },
  {
    name: "Fold",
    tone: "text-down border-down/40",
    does: "Give up this hand. You can't win the pot, but you can't lose any more either.",
    when: "Any time it is your turn.",
    whenNot: "It isn't your turn.",
    cost: "0. What you already put in stays in the pot; the rest of your buy-in comes back to you",
  },
];

export function Rules() {
  return (
    <main className="grid-bg flex-1">
      <div className="mx-auto max-w-[1100px] px-5 py-10">
        <div className="eyebrow text-accent">Game rules</div>
        <h1 className="mt-1 text-3xl sm:text-5xl font-semibold text-ink-50">
          poker where the market <span className="text-grad">deals the winner.</span>
        </h1>
        <p className="mt-3 max-w-[680px] text-ink-300">
          Everything you can do at the table, when you can and can&apos;t do it, how a winner is picked and exactly how the money moves. These rules are
          enforced by the game&apos;s on-chain program, not by this website.
        </p>

        <nav className="mt-6 flex flex-wrap gap-2" aria-label="Rules sections">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="chip text-xs text-ink-300 hover:text-ink-50 transition-colors">
              {label}
            </a>
          ))}
        </nav>

        <div className="mt-8 space-y-5">
          <Section id="glance" n={1} title="At a glance">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <Stat v="4" k="players per table" />
              <Stat v="3" k="token cards each" />
              <Stat v="3" k="betting rounds" />
              <Stat v="30s" k="to make each move" />
              <Stat v="24u" k="buy-in, in units" />
              <Stat v="3%" k="house fee, USDC pots" />
            </div>
            <p>
              You&apos;re dealt three crypto tokens instead of playing cards. You bet over three rounds, then the market moves. The player whose tokens rose the
              most on average, among those who didn&apos;t fold, wins the pot.
            </p>
            <p>
              <span className="text-ink-50 font-medium">u = unit</span>, the size of one chip. In practice games 1u = 1 demo credit. In USDC games 1u = 1 CHIP,
              about 0.0208 USDC (0.5 USDC ÷ 24).
            </p>
          </Section>

          <Section id="cards" n={2} title="Your cards & score">
            <p>
              The deck has 16 tokens. Each of the 4 players gets 3, shuffled with verifiable on-chain randomness, so nobody (not the host, not us) can pick the
              cards.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {TOKENS.map((t) => (
                <span key={t.symbol} className="chip num text-[11px] text-ink-100">
                  {t.symbol}
                </span>
              ))}
            </div>
            <p>
              Your hand is private: only your wallet can read it until the showdown. When betting opens, the game records each dealt token&apos;s price from the
              price oracle. That is your <span className="text-ink-50 font-medium">start price</span>.
            </p>
            <p>
              <span className="text-ink-50 font-medium">Your score</span> = the average % change of your three tokens from their start price to their price at
              the showdown. Example: SOL +1.2%, BONK −0.6%, JUP +0.3% → score = (1.2 − 0.6 + 0.3) ÷ 3 = <span className="text-up num">+0.30%</span>. A
              falling market can still have a winner: the least-negative score wins.
            </p>
          </Section>

          <Section id="start" n={3} title="Buy-in & ante">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <span className="text-ink-50 font-medium">Practice:</span> free. You get 24 demo credits and play against 3 bots. Credits have no value.
              </li>
              <li>
                <span className="text-ink-50 font-medium">USDC:</span> you deposit 0.5 USDC into the table&apos;s escrow and receive 24 CHIP to play with. Share
                the table link with friends; seats still open after a few seconds are filled automatically.
              </li>
              <li>
                <span className="text-ink-50 font-medium">Ante:</span> when betting opens, every player automatically puts in 1u. The pot starts at 4u and you
                start with 23u.
              </li>
            </ul>
            <Note>You can never lose more than you bet. The most a player can put in during one hand is 21u (1u ante + 4u + 8u + 8u), less than the 24u buy-in.</Note>
          </Section>

          <Section id="rounds" n={4} title="Betting rounds">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-ink-400 text-xs">
                    <th className="py-2 pr-4 font-normal">Round</th>
                    <th className="py-2 pr-4 font-normal">Bet / raise size</th>
                    <th className="py-2 pr-4 font-normal">Most raises</th>
                    <th className="py-2 font-normal">Most one player can add</th>
                  </tr>
                </thead>
                <tbody className="num">
                  {[
                    ["1", "1u", "3", "4u"],
                    ["2", "2u", "3", "8u"],
                    ["3", "2u", "3", "8u"],
                  ].map((r) => (
                    <tr key={r[0]} className="border-t border-white/[0.06] text-ink-100">
                      {r.map((c, i) => (
                        <td key={i} className="py-2.5 pr-4">
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Bets are a fixed size (fixed-limit), so you never choose an amount. Each round allows one bet plus up to 3 raises. Play goes around the table in
              seat order; in round 1 the player after the host acts first.
            </p>
            <p>
              A round ends once every player still in has acted since the last bet or raise and everyone has put in the same amount. A bet or raise reopens
              the action: everyone else must check, call, raise or fold again.
            </p>
          </Section>

          <Section id="actions" n={5} title="Every action: when you can and can't">
            <p>Buttons you can&apos;t use right now are greyed out. They only light up on your turn, during betting.</p>
            <div className="grid gap-3">
              {ACTIONS.map((a) => (
                <div key={a.name} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${a.tone}`}>{a.name}</span>
                    <span className="text-ink-100">{a.does}</span>
                  </div>
                  <dl className="mt-3 grid sm:grid-cols-3 gap-3 text-sm">
                    <div>
                      <dt className="text-up text-xs mb-0.5">✓ You can when</dt>
                      <dd className="text-ink-100">{a.when}</dd>
                    </div>
                    <div>
                      <dt className="text-down text-xs mb-0.5">✕ You can&apos;t when</dt>
                      <dd className="text-ink-100">{a.whenNot}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-400 text-xs mb-0.5">Costs</dt>
                      <dd className="text-ink-100">{a.cost}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
            <Note>
              No action is possible when it isn&apos;t your turn, before betting opens, or after betting ends (while the market runs and at the showdown). After you
              fold you just watch.
            </Note>
          </Section>

          <Section id="timer" n={6} title="Turn timer">
            <p>
              You have about <span className="text-ink-50 font-medium">30 seconds</span> per move; the ring around your avatar counts down. If time runs out,
              the game acts for you: it <span className="text-ink-50 font-medium">checks</span> if that&apos;s free, otherwise it{" "}
              <span className="text-down font-medium">folds</span>. Timeouts are enforced on-chain, so a player who walks away can&apos;t stall the table.
            </p>
            <p>Your moves are signed by a session key you approve once when you sit down, so there are no wallet popups during the hand.</p>
          </Section>

          <Section id="end" n={7} title="How a hand ends">
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                <span className="text-ink-50 font-medium">Everyone else folds:</span> the last player in wins the pot straight away. There&apos;s nothing to
                score, so there&apos;s no market wait.
              </li>
              <li>
                <span className="text-ink-50 font-medium">Round 3 closes with 2+ players in:</span> betting is over. The hand waits for the table&apos;s market
                timer (1 or 3 minutes, counted from when betting opened) while prices keep moving every score.
              </li>
              <li>
                <span className="text-ink-50 font-medium">Showdown:</span> the end prices are read, every hand is revealed, and scores are final.
              </li>
            </ol>
          </Section>

          <Section id="win" n={8} title="Who wins">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>The highest score among players who did not fold wins the whole pot.</li>
              <li>A folded player can never win, even if their tokens did best.</li>
              <li>
                <span className="text-ink-50 font-medium">Ties</span> split the pot equally. If it doesn&apos;t divide evenly, the leftover goes to the tied
                player in the lowest seat.
              </li>
            </ul>
          </Section>

          <Section id="money" n={9} title="Pot & prize money">
            <p>
              The pot is every ante, bet, call and raise made during the hand. When the hand ends, the money splits two ways:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <span className="text-ink-50 font-medium">Everyone</span> gets back the part of their 24u buy-in they didn&apos;t put in the pot, win or lose,
                folded or not.
              </li>
              <li>
                <span className="text-ink-50 font-medium">The winner</span> (or the tied winners) also gets the whole pot. On USDC tables the house keeps 3% of the pot (never of the chips you didn&apos;t bet); practice games have no fee.
              </li>
            </ul>
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
              <div className="text-xs text-ink-400 mb-2">Example: you win a 30u pot</div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm num">
                  <thead>
                    <tr className="text-left text-ink-400 text-xs">
                      <th className="py-1.5 pr-4 font-normal">Player</th>
                      <th className="py-1.5 pr-4 font-normal">Put in the pot</th>
                      <th className="py-1.5 pr-4 font-normal">Gets back</th>
                      <th className="py-1.5 pr-4 font-normal">Total paid out</th>
                      <th className="py-1.5 font-normal">USDC game</th>
                    </tr>
                  </thead>
                  <tbody className="text-ink-100">
                    {[
                      ["You (winner)", "9u", "15u + 30u pot", "45u", "≈ 0.9187 USDC", true],
                      ["Player 2", "9u", "15u", "15u", "≈ 0.3125 USDC", false],
                      ["Player 3", "9u", "15u", "15u", "≈ 0.3125 USDC", false],
                      ["Player 4 (folded)", "3u", "21u", "21u", "≈ 0.4375 USDC", false],
                    ].map((r) => (
                      <tr key={String(r[0])} className="border-t border-white/[0.06]">
                        <td className={`py-2 pr-4 ${r[5] ? "text-grad font-semibold" : ""}`}>{r[0]}</td>
                        <td className="py-2 pr-4">{r[1]}</td>
                        <td className="py-2 pr-4">{r[2]}</td>
                        <td className="py-2 pr-4">{r[3]}</td>
                        <td className="py-2">{r[4]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-xs text-ink-400 mt-2">
                Pot = 9 + 9 + 9 + 3 = 30u ≈ 0.625 USDC. Chips paid out: 45 + 15 + 15 + 21 = 96u, all four buy-ins. In USDC the house fee is 3% of the pot, ≈ 0.0187 USDC, and it comes out of the winner&apos;s payout only: ≈ 0.9375 − 0.0187 = 0.9187 USDC.
              </div>
            </div>
          </Section>

          <Section id="paid" n={10} title="Getting paid">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <span className="text-ink-50 font-medium">Practice:</span> nothing to claim. Credits only keep score.
              </li>
              <li>
                <span className="text-ink-50 font-medium">USDC:</span> once the result is settled on Solana, press{" "}
                <span className="text-ink-50 font-medium">Claim</span> on the table page. One approval sends your share straight from the table&apos;s escrow to
                your wallet. Each seat can claim once, and only to its own wallet.
              </li>
              <li>The settlement transaction is public, so anyone can check who won what.</li>
            </ul>
          </Section>

          <Section id="safety" n={11} title="If something goes wrong">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <span className="text-ink-50 font-medium">Table never fills:</span> the host can cancel a waiting table at any time, and anyone can cancel it
                after 10 minutes. Every deposit is refunded.
              </li>
              <li>
                <span className="text-ink-50 font-medium">Game gets stuck:</span> if a started game hasn&apos;t finished 1 hour after it began, anyone can void
                it and every player gets their full buy-in back.
              </li>
              <li>
                <span className="text-ink-50 font-medium">You disconnect mid-hand:</span> the turn timer keeps the game moving (check if free, else fold).
                Whatever you didn&apos;t bet still comes back to you.
              </li>
            </ul>
          </Section>
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/#play" className="btn-primary rounded-full px-5 py-2.5 text-sm">
            Play now
          </Link>
          <Link href="/#how" className="btn-ghost rounded-full px-5 py-2.5 text-sm text-ink-100">
            See a hand in 4 steps
          </Link>
        </div>
      </div>
    </main>
  );
}
