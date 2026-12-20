// Decoded, JS-friendly views of the on-chain accounts.
import { Buffer } from "buffer";
import { BorshCoder } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";

// On-chain discriminant order (MarketRun was appended last).
export const PHASES = ["Waiting", "Dealing", "Betting", "Showdown", "Settled", "Cancelled", "MarketRun"] as const;
export type PhaseName = (typeof PHASES)[number];

export interface TableState {
  address: PublicKey;
  tableId: bigint;
  host: PublicKey;
  buyIn: bigint;
  unit: bigint;
  createdAt: number;
  seats: PublicKey[];
  seatCount: number;
  phase: number;
  phaseName: PhaseName;
  vrfNonce: number;
  vrfPending: boolean;
  vrfRequestSlot: bigint;
  dealt: boolean;
  dealtMask: number;
  startPrices: bigint[];
  startExpos: number[];
  startSlot: bigint;
  bettingRound: number;
  dealer: number;
  pot: bigint;
  currentBet: bigint;
  raises: number;
  roundContrib: bigint[];
  totalContrib: bigint[];
  folded: number;
  acted: number;
  toAct: number;
  lastAggressor: number;
  turnDeadlineSlot: bigint;
  actionCount: number;
  endPrices: bigint[];
  scores: bigint[];
  winners: number;
  crank: PublicKey;
  ticks: bigint;
  validator: PublicKey;
  /** Minimum hand length in seconds, from open_betting. */
  marketSecs: number;
  /** Unix seconds (ER clock) before which a hand with ≥2 live seats cannot reach showdown. */
  showdownAt: number;
  /** Default key = devnet SOL, `DEMO_CREDITS` = demo credits, else the USDC mint. */
  tokenMint: PublicKey;
  /** "sol": devnet SOL stakes; "usdc": USDC buy-in played as 24 CHIP; "demo": virtual credits. */
  kind: TableKind;
  /** USDC tables: the CHIP mint, CHIP base units per betting unit, CHIP each seat put in so far. */
  chipMint: PublicKey;
  chipUnit: bigint;
  chipsIn: bigint[];
  /** Unix seconds of start_game (0 before); a game still unsettled an hour later can be voided. */
  startedAt: number;
  voided: boolean;
}

export type TableKind = "sol" | "usdc" | "demo";
const DEMO = new PublicKey(Buffer.from("market-holdem-demo-credits-only!"));

export interface HandState {
  address: PublicKey;
  table: PublicKey;
  player: PublicKey;
  seat: number;
  tokens: number[];
  dealt: boolean;
  revealed: boolean;
}

const big = (v: any): bigint => BigInt(v?.toString?.() ?? v);
const num = (v: any): number => Number(v?.toString?.() ?? v);
// The raw-IDL coder keeps snake_case field names.
const get = (o: any, snake: string) => o[snake] ?? o[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];

function phaseIndex(p: any): number {
  const key = Object.keys(p)[0].toLowerCase();
  return PHASES.findIndex((n) => n.toLowerCase() === key);
}

export function decodeTable(coder: BorshCoder, address: PublicKey, data: Buffer): TableState {
  const t: any = coder.accounts.decode("Table", data);
  const phase = phaseIndex(get(t, "phase"));
  return {
    address,
    tableId: big(get(t, "table_id")),
    host: get(t, "host"),
    buyIn: big(get(t, "buy_in")),
    unit: big(get(t, "unit")),
    createdAt: num(get(t, "created_at")),
    seats: get(t, "seats"),
    seatCount: get(t, "seat_count"),
    phase,
    phaseName: PHASES[phase],
    vrfNonce: get(t, "vrf_nonce"),
    vrfPending: get(t, "vrf_pending"),
    vrfRequestSlot: big(get(t, "vrf_request_slot")),
    dealt: get(t, "dealt"),
    dealtMask: get(t, "dealt_mask"),
    startPrices: get(t, "start_prices").map(big),
    startExpos: get(t, "start_expos"),
    startSlot: big(get(t, "start_slot")),
    bettingRound: get(t, "betting_round"),
    dealer: get(t, "dealer"),
    pot: big(get(t, "pot")),
    currentBet: big(get(t, "current_bet")),
    raises: get(t, "raises"),
    roundContrib: get(t, "round_contrib").map(big),
    totalContrib: get(t, "total_contrib").map(big),
    folded: get(t, "folded"),
    acted: get(t, "acted"),
    toAct: get(t, "to_act"),
    lastAggressor: get(t, "last_aggressor"),
    turnDeadlineSlot: big(get(t, "turn_deadline_slot")),
    actionCount: get(t, "action_count"),
    endPrices: get(t, "end_prices").map(big),
    scores: get(t, "scores").map(big),
    winners: get(t, "winners"),
    crank: get(t, "crank"),
    ticks: big(get(t, "ticks")),
    validator: get(t, "validator"),
    marketSecs: get(t, "market_secs"),
    showdownAt: num(get(t, "showdown_at")),
    tokenMint: get(t, "token_mint"),
    kind: (get(t, "token_mint") as PublicKey).equals(PublicKey.default)
      ? "sol"
      : (get(t, "token_mint") as PublicKey).equals(DEMO)
        ? "demo"
        : "usdc",
    chipMint: get(t, "chip_mint"),
    chipUnit: big(get(t, "chip_unit")),
    chipsIn: get(t, "chips_in").map(big),
    startedAt: num(get(t, "started_at")),
    voided: get(t, "voided"),
  };
}

export function decodeHand(coder: BorshCoder, address: PublicKey, data: Buffer): HandState {
  const h: any = coder.accounts.decode("Hand", data);
  return {
    address,
    table: get(h, "table"),
    player: get(h, "player"),
    seat: get(h, "seat"),
    tokens: Array.from(get(h, "tokens") as number[]),
    dealt: get(h, "dealt"),
    revealed: get(h, "revealed"),
  };
}

export const liveMask = (t: TableState) => ~t.folded & 0b1111;
export const isLive = (t: TableState, seat: number) => (t.folded & (1 << seat)) === 0;
export const betSize = (t: TableState) => (t.bettingRound <= 1 ? t.unit : t.unit * 2n);
export const owed = (t: TableState, seat: number) =>
  t.currentBet > t.roundContrib[seat] ? t.currentBet - t.roundContrib[seat] : 0n;

/** Legal actions for the seat to act (mirrors betting.rs `legal`). */
export function legalActions(t: TableState): ("check" | "bet" | "call" | "raise" | "fold")[] {
  if (t.phaseName !== "Betting") return [];
  const s = t.toAct;
  const out: ("check" | "bet" | "call" | "raise" | "fold")[] = [];
  const o = owed(t, s);
  if (o === 0n) out.push("check");
  if (t.currentBet === 0n) out.push("bet");
  if (o > 0n) out.push("call");
  if (t.currentBet > 0n && t.raises < 3) out.push("raise");
  out.push("fold");
  return out;
}

/** Seconds left in the market run (0 when it is over or not running). */
export const marketSecsLeft = (t: TableState, nowSecs = Date.now() / 1000) =>
  t.phaseName === "MarketRun" ? Math.max(0, t.showdownAt - nowSecs) : 0;
