// USDC tables played with CHIP (programs/market_holdem/src/escrow.rs, NOTES.md "USDC + CHIP
// tables"), demo tables, and the program config. The mints the program accepts come from the
// on-chain `Config` (`MarketHoldemClient.fetchConfig`); the constants here are the devnet values
// and what `scripts/usdc-setup.ts` configures.
import { Buffer } from "buffer";
import { BorshCoder } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { deriveEphemeralAta, deriveVault, deriveVaultAta, EPHEMERAL_SPL_TOKEN_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { PROGRAM_ID } from "./constants";

/**
 * Circle's USDC mints, from developers.circle.com/stablecoins/usdc-contract-addresses (checked
 * 2026-12-19; devnet mint read on-chain: SPL Token program, 6 decimals). Only the devnet one is
 * configured anywhere: real-money play is off until it is explicitly approved.
 */
export const USDC_DEVNET = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const USDC_MAINNET = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const USDC_DECIMALS = 6;
/** Devnet CHIP: 6 decimals, mint authority = the program's `chip-mint` PDA (only buy-ins mint). */
export const CHIP_DEVNET = new PublicKey("9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki");
export const CHIP_DECIMALS = 6;
/** 0.5 USDC: the devnet buy-in. 24 CHIP per seat whatever the buy-in. */
export const DEFAULT_USDC_BUY_IN = 500_000n;
export const CHIPS_PER_SEAT = 24n;
export const ESPL_PROGRAM_ID = EPHEMERAL_SPL_TOKEN_PROGRAM_ID;
/** `Table.token_mint` of a demo table: virtual credits, nothing escrowed. */
export const DEMO_CREDITS = new PublicKey(Buffer.from("market-holdem-demo-credits-only!"));
export const DEMO_BUY_IN = 24_000_000n;
/** `delegate_chips` index of the pot; `claim_usdc` index of the treasury. */
export const POT = 4;
export const TREASURY = 4;
export const ALL_CHIPS = 0b11111;

export const configPda = () => PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID)[0];
export const chipMintAuthorityPda = () => PublicKey.findProgramAddressSync([Buffer.from("chip-mint")], PROGRAM_ID)[0];
export const payoutPda = (table: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("payout"), table.toBuffer()], PROGRAM_ID)[0];
/** The PDA that owns a seat's CHIP. */
export const stackPda = (table: PublicKey, player: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("stack"), table.toBuffer(), player.toBuffer()], PROGRAM_ID)[0];
/** Canonical ATA (PDA owners allowed). On the ER a delegated eATA shows up at this address. */
export const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
export const eataOf = (owner: PublicKey, mint: PublicKey) => deriveEphemeralAta(owner, mint)[0];
/** eSPL global vault of `mint` and its ATA. */
export function esplVault(mint: PublicKey) {
  const [vault] = deriveVault(mint);
  return { esplVault: vault, esplVaultAta: deriveVaultAta(mint, vault) };
}

function fixed(units: bigint, decimals: number, maxDecimals: number): string {
  const d = 10n ** BigInt(decimals);
  const whole = units / d;
  const frac = Number(units % d) / Number(d);
  const fracStr = frac ? frac.toFixed(maxDecimals).replace(/0+$/, "").replace(/\.$/, "").slice(1) : "";
  return whole.toLocaleString("en-US") + fracStr;
}
/** "0.5", "12.0208" */
export const formatUsdc = (units: bigint, maxDecimals = 4) => fixed(units, USDC_DECIMALS, maxDecimals);
/** "24", "21.5" */
export const formatChip = (units: bigint, maxDecimals = 2) => fixed(units, CHIP_DECIMALS, maxDecimals);

const get = (o: any, snake: string) => o[snake] ?? o[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
const big = (v: any): bigint => BigInt(v?.toString?.() ?? v);

export interface ConfigState {
  address: PublicKey;
  admin: PublicKey;
  paused: boolean;
  tokenMint: PublicKey;
  chipMint: PublicKey;
  minTokenBuyIn: bigint;
  maxTokenBuyIn: bigint;
  rakeBps: number;
  rakeCap: bigint;
  treasury: PublicKey;
  validator: PublicKey;
}

export function decodeConfig(coder: BorshCoder, address: PublicKey, data: Buffer): ConfigState {
  const c: any = coder.accounts.decode("Config", data);
  return {
    address,
    admin: get(c, "admin"),
    paused: get(c, "paused"),
    tokenMint: get(c, "token_mint"),
    chipMint: get(c, "chip_mint"),
    minTokenBuyIn: big(get(c, "min_token_buy_in")),
    maxTokenBuyIn: big(get(c, "max_token_buy_in")),
    rakeBps: get(c, "rake_bps"),
    rakeCap: big(get(c, "rake_cap")),
    treasury: get(c, "treasury"),
    validator: get(c, "validator"),
  };
}

export interface TokenPayoutState {
  address: PublicKey;
  table: PublicKey;
  mint: PublicKey;
  chipMint: PublicKey;
  seats: PublicKey[];
  buyIn: bigint;
  unit: bigint;
  chipUnit: bigint;
  rakeBps: number;
  treasury: PublicKey;
  /** Bits 0–3 the stacks, bit 4 the pot, in eSPL on the validator. */
  chipsReady: number;
  settled: boolean;
  voided: boolean;
  pot: bigint;
  totalContrib: bigint[];
  winners: number;
  paid: boolean;
  /** CHIP each stack ended with. */
  chips: bigint[];
  /** USDC each seat may claim. */
  amounts: bigint[];
  rake: bigint;
  /** Bits 0–3 seats, bit 4 the treasury. */
  claimed: number;
}

export function decodeTokenPayout(coder: BorshCoder, address: PublicKey, data: Buffer): TokenPayoutState {
  const c: any = coder.accounts.decode("TokenPayout", data);
  return {
    address,
    table: get(c, "table"),
    mint: get(c, "mint"),
    chipMint: get(c, "chip_mint"),
    seats: get(c, "seats"),
    buyIn: big(get(c, "buy_in")),
    unit: big(get(c, "unit")),
    chipUnit: big(get(c, "chip_unit")),
    rakeBps: get(c, "rake_bps"),
    treasury: get(c, "treasury"),
    chipsReady: get(c, "chips_ready"),
    settled: get(c, "settled"),
    voided: get(c, "voided"),
    pot: big(get(c, "pot")),
    totalContrib: get(c, "total_contrib").map(big),
    winners: get(c, "winners"),
    paid: get(c, "paid"),
    chips: get(c, "chips").map(big),
    amounts: get(c, "amounts").map(big),
    rake: big(get(c, "rake")),
    claimed: get(c, "claimed"),
  };
}
