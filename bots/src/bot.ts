// A seat-filling bot: joins a table, opens a session key, and plays its turns on the TEE with
// the strategy in strategy.ts. Driver bots also push the permissionless steps (advance()).
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  advance,
  fetchPrices,
  HandState,
  MarketHoldemClient,
  Session,
  tablePda,
  TableState,
  TOKENS,
  TxError,
} from "@market-holdem/sdk";
import { decide, defaultOpts, StrategyOpts } from "./strategy";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface BotLog {
  (bot: string, msg: string, extra?: Record<string, unknown>): void;
}

export const consoleLog: BotLog = (bot, msg, extra) =>
  console.log(`[${new Date().toISOString().slice(11, 23)}] ${bot.padEnd(7)} ${msg}${extra ? " " + JSON.stringify(extra, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : ""}`);

export interface BotOpts {
  name: string;
  driver?: boolean;
  /** Think time before acting, ms range. */
  thinkMs?: [number, number];
  strategy?: Partial<StrategyOpts>;
  useSession?: boolean;
  /** Sit out this many turns (lets the Hydra tick time the seat out — used by the E2E). */
  skipTurns?: number;
  log?: BotLog;
}

export class Bot {
  readonly client: MarketHoldemClient;
  readonly name: string;
  session?: Session;
  hand?: HandState;
  actions: { round: number; action: string; reason: string; winProb: number; bluff: boolean; sig: string }[] = [];
  skipped = 0;
  private log: BotLog;

  constructor(
    readonly keypair: Keypair,
    readonly opts: BotOpts,
    endpoints = {},
  ) {
    this.client = MarketHoldemClient.fromKeypair(keypair, endpoints);
    this.name = opts.name;
    this.log = opts.log ?? consoleLog;
  }

  get pubkey(): PublicKey {
    return this.keypair.publicKey;
  }

  async openSession() {
    if (this.opts.useSession === false) return;
    this.session = await this.client.createSession(3600);
    this.log(this.name, "session key created", { signer: this.session.signer.publicKey.toBase58() });
  }

  /** Read my private hand from the TEE (only I am a permission member). */
  async loadHand(tableId: bigint): Promise<HandState | null> {
    const h = await this.client.fetchHand(tablePda(tableId), this.pubkey, "tee").catch(() => null);
    if (h?.dealt) this.hand = h;
    return h;
  }

  mySeat(t: TableState) {
    return t.seats.findIndex((s) => s.equals(this.pubkey));
  }

  private async liveRaw(): Promise<bigint[]> {
    const prices = await fetchPrices(await this.client.tee());
    return TOKENS.map((_, i) => prices[i]?.raw ?? 0n);
  }

  async takeTurn(tableId: bigint, t: TableState) {
    const seat = this.mySeat(t);
    if (!this.hand) await this.loadHand(tableId);
    if (!this.hand) throw new Error(`${this.name}: cannot read my hand on the TEE`);
    const live = await this.liveRaw();
    // a token with no fresh price counts as unchanged
    const end = live.map((p, i) => (p > 0n ? p : t.startPrices[i]));
    const d = decide(t, seat, this.hand.tokens, end, { ...defaultOpts(), ...this.opts.strategy });
    const [lo, hi] = this.opts.thinkMs ?? [300, 1200];
    await sleep(lo + Math.random() * (hi - lo));
    const sig = await this.client.act(tableId, d.action, this.session, t);
    this.actions.push({ round: t.bettingRound, action: d.action, reason: d.reason, winProb: d.winProb, bluff: d.bluff, sig });
    this.log(this.name, `${d.action}${d.bluff ? " (BLUFF)" : ""}`, { round: t.bettingRound, reason: d.reason });
  }

  /** Play until the table is settled on base (and paid) or cancelled. */
  async play(tableId: bigint, { timeoutMs = 15 * 60_000, pollMs = 400 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let lastAction = -1;
    while (Date.now() < deadline) {
      try {
        if (this.opts.driver) {
          const r = await advance(this.client, tableId);
          if (r.step !== "wait" && r.step !== "done") this.log(this.name, `driver: ${r.step}`, r.sig ? { sig: r.sig } : undefined);
          if (r.step === "done") return r.table;
        }
        const t = await this.client.fetchTable(tablePda(tableId));
        if (!t) {
          await sleep(pollMs);
          continue;
        }
        if (!this.opts.driver && t.where === "base" && (t.phaseName === "Settled" || t.phaseName === "Cancelled")) return t;
        if (t.where === "tee" && t.phaseName === "Betting" && this.mySeat(t) === t.toAct && t.actionCount !== lastAction) {
          if (this.skipped < (this.opts.skipTurns ?? 0)) {
            this.skipped++;
            this.log(this.name, "sitting out this turn (waiting for the Hydra timeout)");
          } else {
            await this.takeTurn(tableId, t); // throws → retried next poll (lastAction unchanged)
          }
          lastAction = t.actionCount;
        }
      } catch (e) {
        const logs = e instanceof TxError ? e.logs.filter((l) => /Error|failed|AnchorError/.test(l)).slice(-3) : [];
        this.log(this.name, `retrying after error: ${(e as Error).message.slice(0, 160)}`, logs.length ? { logs } : undefined);
        await sleep(1000);
      }
      await sleep(pollMs);
    }
    throw new Error(`${this.name}: timed out`);
  }
}
