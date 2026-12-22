// Player flows. Each one is a single wallet transaction (plus, once, a TEE sign-in message), so
// nothing pops up during play: actions are signed by a gum session key, and the bots and the
// "dealer" (who pays for the permissionless steps) are browser-held keys the player (or the fee sponsor) funds
// and gets swept back after the game.
"use client";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { MarketHoldemClient, Session, TableKind, tablePda } from "@market-holdem/sdk";
import { helpers, myTables, sessions } from "./storage";
import { CLOSED_MSG, depositsOpen, netOfClient } from "./net";
import { isAi } from "./ai";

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
  const existing = sessions.load(netOfClient(client), client.me);
  if (existing && (await client.sessionValid(existing))) return { ix: null, session: existing };
  const { ix, session } = await client.createSessionIx(SESSION_SECS, SESSION_TOP_UP);
  return { ix, session };
}

const fundIx = (from: PublicKey, to: PublicKey, lamports: number) => SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });

/** Every deposit (create or join) goes through here first: no real-money deposit before launch. */
function assertOpen(client: MarketHoldemClient) {
  if (!depositsOpen(netOfClient(client))) throw new Error(CLOSED_MSG);
}

async function send(client: MarketHoldemClient, ixs: (TransactionInstruction | null)[], s: Session) {
  const fresh = ixs.some((i) => i && i.programId.toBase58() === "KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
  // Save the key before sending: if the confirmation is lost the session still exists on chain,
  // and a stored key is only reused after sessionValid() checks it there.
  if (fresh) sessions.save(netOfClient(client), client.me, s);
  return client.sendBase(
    ixs.filter((i): i is TransactionInstruction => !!i),
    fresh ? [s.signer] : [],
  );
}

/** Sign in to the TEE now (one message signature) so reading the hand later needs no prompt. */
export async function teeSignIn(client: MarketHoldemClient) {
  await client.tee();
}

/** One transaction: create the table, open a session key, fund 3 bots + the dealer. */
export async function playVsBots(client: MarketHoldemClient, buyIn: bigint, marketSecs: number, kind: TableKind = "demo") {
  assertOpen(client);
  if (!botsAllowed(kind)) throw new Error("bots don't play USDC tables");
  const { ix: create, tableId } = await tableIx(client, buyIn, marketSecs, kind);
  const { ix: sess, session } = await sessionIx(client);
  const dealer = Keypair.generate();
  const bots = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  // Persist the keys before funding them so the SOL is always recoverable from this browser.
  const funder = client.funder;
  helpers.save(netOfClient(client), tableId, client.me, dealer, bots, funder);
  const sig = await send(
    client,
    [create, sess, fundIx(funder, dealer.publicKey, DEALER_FUND), ...bots.map((b) => fundIx(funder, b.publicKey, botFund(buyIn, kind)))],
    session,
  );
  if (!client.lastSponsored) helpers.setRefundTo(netOfClient(client), tableId, client.me);
  myTables.add(netOfClient(client), client.me, tableId);
  return { tableId, sig };
}

/** Create a table for humans; the host's browser runs the dealer. */
export async function createTable(client: MarketHoldemClient, buyIn: bigint, marketSecs: number, kind: TableKind = "usdc") {
  assertOpen(client);
  const { ix: create, tableId } = await tableIx(client, buyIn, marketSecs, kind);
  const { ix: sess, session } = await sessionIx(client);
  const dealer = Keypair.generate();
  const funder = client.funder;
  helpers.save(netOfClient(client), tableId, client.me, dealer, [], funder);
  const sig = await send(client, [create, sess, fundIx(funder, dealer.publicKey, DEALER_FUND)], session);
  if (!client.lastSponsored) helpers.setRefundTo(netOfClient(client), tableId, client.me);
  myTables.add(netOfClient(client), client.me, tableId);
  return { tableId, sig };
}

export async function joinTable(client: MarketHoldemClient, tableId: bigint) {
  assertOpen(client);
  const net = netOfClient(client);
  const { ix: sess, session } = await sessionIx(client);
  const t = await client.fetchTable(tablePda(tableId), "base");
  // AI-hosted tables have no host browser to run the dealer: the joining player's browser does,
  // with a dealer key funded in the same transaction and swept back after the game.
  const dealer = t && isAi(t.host) && !helpers.load(net, tableId) ? Keypair.generate() : null;
  const funder = client.funder;
  if (dealer) helpers.save(net, tableId, client.me, dealer, [], funder);
  const sig = await send(client, [await client.joinTableIx(tablePda(tableId), t ?? undefined), sess, dealer && fundIx(funder, dealer.publicKey, DEALER_FUND)], session);
  if (dealer && !client.lastSponsored) helpers.setRefundTo(net, tableId, client.me);
  myTables.add(net, client.me, tableId);
  return sig;
}

/** Host: fill the empty seats with bots (one transaction funding them). */
export async function fillWithBots(client: MarketHoldemClient, tableId: bigint, buyIn: bigint, n: number, kind: TableKind) {
  if (!botsAllowed(kind)) throw new Error("bots don't play USDC tables");
  const bots = Array.from({ length: n }, () => Keypair.generate());
  helpers.addBots(netOfClient(client), tableId, bots);
  return client.sendBase(bots.map((b) => fundIx(client.funder, b.publicKey, botFund(buyIn, kind))));
}

export const mySession = (client: MarketHoldemClient) => sessions.load(netOfClient(client), client.me);
/** The stored session key, only if it really exists on chain (it is saved before its transaction lands). */
export async function liveSession(client: MarketHoldemClient) {
  const s = mySession(client);
  return s && (await client.sessionValid(s).catch(() => false)) ? s : null;
}

/** Make sure a session key exists (one wallet signature) — for players who joined elsewhere. */
export async function ensureSession(client: MarketHoldemClient) {
  const { ix, session } = await sessionIx(client);
  if (ix) await send(client, [ix], session);
  return session;
}
