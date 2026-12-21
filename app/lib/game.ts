// Player flows. Each one is a single wallet transaction (plus, once, a TEE sign-in message), so
// nothing pops up during play: actions are signed by a gum session key, and the bots and the
// "dealer" (who pays for the permissionless steps) are browser-held devnet keys the player funds
// and gets swept back after the game.
"use client";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { MarketHoldemClient, Session, TableKind, tablePda } from "@market-holdem/sdk";
import { helpers, myTables, sessions } from "./storage";

/** Covers delegating table + 4 hands, the payout escrow top-up and a claim if needed. */
export const DEALER_FUND = Math.round(0.05 * LAMPORTS_PER_SOL);
/** On top of the buy-in: hand rent, its permission rent, fees. */
export const BOT_EXTRA = Math.round(0.012 * LAMPORTS_PER_SOL);
/** SOL a bot needs: its buy-in on SOL tables plus fees and rent; on demo tables only the latter. */
export const botFund = (buyIn: bigint, kind: TableKind) => (kind === "sol" ? Number(buyIn) + BOT_EXTRA : BOT_EXTRA);
/** Bots only sit at SOL and demo tables: they have no USDC, and demo credits are never USDC. */
export const botsAllowed = (kind: TableKind) => kind !== "usdc";
const tableIx = (client: MarketHoldemClient, buyIn: bigint, marketSecs: number, kind: TableKind) =>
  kind === "usdc"
    ? client.createTokenTableIx(buyIn, marketSecs)
    : kind === "demo"
      ? client.createDemoTableIx(marketSecs)
      : client.createTableIx(buyIn, marketSecs);
const SESSION_SECS = 4 * 3600;
const SESSION_TOP_UP = 5_000_000;

async function sessionIx(client: MarketHoldemClient): Promise<{ ix: TransactionInstruction | null; session: Session }> {
  const existing = sessions.load(client.me);
  if (existing && (await client.sessionValid(existing))) return { ix: null, session: existing };
  const { ix, session } = await client.createSessionIx(SESSION_SECS, SESSION_TOP_UP);
  return { ix, session };
}

const fundIx = (from: PublicKey, to: PublicKey, lamports: number) => SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });

async function send(client: MarketHoldemClient, ixs: (TransactionInstruction | null)[], s: Session) {
  const fresh = ixs.some((i) => i && i.programId.toBase58() === "KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
  const sig = await client.sendBase(
    ixs.filter((i): i is TransactionInstruction => !!i),
    fresh ? [s.signer] : [],
  );
  if (fresh) sessions.save(client.me, s);
  return sig;
}

/** Sign in to the TEE now (one message signature) so reading the hand later needs no prompt. */
export async function teeSignIn(client: MarketHoldemClient) {
  await client.tee();
}

/** One transaction: create the table, open a session key, fund 3 bots + the dealer. */
export async function playVsBots(client: MarketHoldemClient, buyIn: bigint, marketSecs: number, kind: TableKind = "demo") {
  if (!botsAllowed(kind)) throw new Error("bots don't play USDC tables");
  const { ix: create, tableId } = await tableIx(client, buyIn, marketSecs, kind);
  const { ix: sess, session } = await sessionIx(client);
  const dealer = Keypair.generate();
  const bots = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  // Persist the keys before funding them so the SOL is always recoverable from this browser.
  const funder = client.funder;
  helpers.save(tableId, client.me, dealer, bots, funder);
  const sig = await send(
    client,
    [create, sess, fundIx(funder, dealer.publicKey, DEALER_FUND), ...bots.map((b) => fundIx(funder, b.publicKey, botFund(buyIn, kind)))],
    session,
  );
  if (!client.lastSponsored) helpers.setRefundTo(tableId, client.me);
  myTables.add(client.me, tableId);
  return { tableId, sig };
}

/** Create a table for humans; the host's browser runs the dealer. */
export async function createTable(client: MarketHoldemClient, buyIn: bigint, marketSecs: number, kind: TableKind = "usdc") {
  const { ix: create, tableId } = await tableIx(client, buyIn, marketSecs, kind);
  const { ix: sess, session } = await sessionIx(client);
  const dealer = Keypair.generate();
  const funder = client.funder;
  helpers.save(tableId, client.me, dealer, [], funder);
  const sig = await send(client, [create, sess, fundIx(funder, dealer.publicKey, DEALER_FUND)], session);
  if (!client.lastSponsored) helpers.setRefundTo(tableId, client.me);
  myTables.add(client.me, tableId);
  return { tableId, sig };
}

export async function joinTable(client: MarketHoldemClient, tableId: bigint) {
  const { ix: sess, session } = await sessionIx(client);
  const sig = await send(client, [await client.joinTableIx(tablePda(tableId)), sess], session);
  myTables.add(client.me, tableId);
  return sig;
}

/** Host: fill the empty seats with bots (one transaction funding them). */
export async function fillWithBots(client: MarketHoldemClient, tableId: bigint, buyIn: bigint, n: number, kind: TableKind) {
  if (!botsAllowed(kind)) throw new Error("bots don't play USDC tables");
  const bots = Array.from({ length: n }, () => Keypair.generate());
  helpers.addBots(tableId, bots);
  return client.sendBase(bots.map((b) => fundIx(client.funder, b.publicKey, botFund(buyIn, kind))));
}

export const mySession = (client: MarketHoldemClient) => sessions.load(client.me);

/** Make sure a session key exists (one wallet signature) — for players who joined elsewhere. */
export async function ensureSession(client: MarketHoldemClient) {
  const { ix, session } = await sessionIx(client);
  if (ix) await send(client, [ix], session);
  return session;
}
