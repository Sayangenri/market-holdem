// Fee sponsor, one per network (lib/server/netkeys.ts). The browser builds a game transaction with the sponsor as fee payer,
// the player's wallet signs it, and this co-signs it after checking that it is one of our game's
// actions and that it can only cost the sponsor a capped amount. The secret key lives in
// SPONSOR_<NETWORK>_KEYSTORE (AES-256-GCM, opened with its _KEY): server-side env vars only.
import "server-only";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemInstruction, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PROGRAM_ID, SESSION_PROGRAM_ID } from "@market-holdem/sdk";
import type { Net } from "../net";
import { assertNet, baseConn, keystoreFor } from "./netkeys";
import { IDL } from "@market-holdem/sdk/src/idl/idl";

// Instructions that put money into a table. On mainnet they are refused until the launch switch
// (NEXT_PUBLIC_USDC_LIVE=1) is on; claims, cancels and refunds are not deposits.
const DEPOSITS = new Set(
  (IDL as any).instructions
    .filter((i: any) => ["create_table", "create_token_table", "create_demo_table", "join_table", "join_token_table"].includes(i.name))
    .map((i: any) => Buffer.from(i.discriminator).toString("hex")),
);
export const realMoneyOpen = () => process.env.NEXT_PUBLIC_USDC_LIVE === "1";

/**
 * Most the sponsor may lose in one transaction. Practice: dealer 0.05 + 3 bots 0.036 + rent/session
 * ≈ 0.02 + fee. Real money has no bots (the AIs pay their own way): dealer 0.05 + session 0.013 + fee.
 */
export const maxSpend = (net: Net) => Math.round((net === "mainnet" ? 0.08 : 0.12) * LAMPORTS_PER_SOL);
/** Never sponsor below this balance; the app falls back to the player paying. */
export const FLOOR = Math.round(0.03 * LAMPORTS_PER_SOL);
/** Best-effort abuse limits (per server instance; devnet SOL only). */
const PER_IP_PER_HOUR = 40;
const PER_PLAYER_PER_DAY = 30;

/** Programs a sponsored transaction may call. Only System may touch the sponsor (as a transfer source). */
const ALLOWED = new Set(
  [PROGRAM_ID, SESSION_PROGRAM_ID, SystemProgram.programId, ComputeBudgetProgram.programId, ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID].map((p) => p.toBase58()),
);

const cached = new Map<Net, Keypair | null>();
function sponsorKey(net: Net): Keypair | null {
  if (!cached.has(net)) cached.set(net, keystoreFor("SPONSOR", net)?.sponsor ?? null);
  return cached.get(net)!;
}

const conn = (net: Net) => baseConn(net);

export async function sponsorStatus(net: Net) {
  const kp = sponsorKey(net);
  if (!kp) return { enabled: false as const };
  await assertNet(net);
  const balance = await conn(net).getBalance(kp.publicKey, "confirmed");
  return { enabled: balance > FLOOR + maxSpend(net), feePayer: kp.publicKey.toBase58(), balance: balance / LAMPORTS_PER_SOL };
}

const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const xs = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (xs.length >= max) return true;
  xs.push(now);
  hits.set(key, xs);
  return false;
}

/** expired: re-sign with a fresh blockhash · failed: the transaction itself fails · refused: policy said no. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly kind: "refused" | "expired" | "failed" = "refused",
    readonly logs: string[] = [],
  ) {
    super(message);
  }
}

/** Check, co-sign and return the transaction (base64). Throws `Refused` with a reason. */
export async function cosign(net: Net, b64: string, ip: string): Promise<string> {
  const kp = sponsorKey(net);
  if (!kp) throw new Refused("sponsorship is off");
  await assertNet(net);
  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(b64, "base64"));
  } catch {
    throw new Refused("not a transaction");
  }
  const me = kp.publicKey;
  if (!tx.feePayer?.equals(me)) throw new Refused("the sponsor must be the fee payer");
  if (!tx.instructions.length || tx.instructions.length > 12) throw new Refused("unexpected instruction count");

  let game = false;
  for (const ix of tx.instructions) {
    const pid = ix.programId.toBase58();
    if (!ALLOWED.has(pid)) throw new Refused(`program ${pid} is not sponsored`);
    if (ix.programId.equals(PROGRAM_ID) || ix.programId.equals(SESSION_PROGRAM_ID)) game = true;
    if (net === "mainnet" && !realMoneyOpen() && ix.programId.equals(PROGRAM_ID) && DEPOSITS.has(Buffer.from(ix.data.subarray(0, 8)).toString("hex")))
      throw new Refused("real-money play isn't open yet");
    const touches = ix.keys.some((k) => k.pubkey.equals(me));
    if (!touches) continue;
    // The sponsor's own lamports may only leave through a plain System transfer it signs.
    if (!ix.programId.equals(SystemProgram.programId) || SystemInstruction.decodeInstructionType(ix) !== "Transfer")
      throw new Refused("the sponsor may only appear as a transfer source");
    if (!SystemInstruction.decodeTransfer(ix).fromPubkey.equals(me)) throw new Refused("the sponsor may not receive in a sponsored transaction");
  }
  if (!game) throw new Refused("not a game transaction");

  // Everyone else must already have signed; the sponsor signs last.
  const others = tx.signatures.filter((s) => !s.publicKey.equals(me));
  if (others.some((s) => !s.signature)) throw new Refused("missing a player signature");

  const players = others.map((s) => s.publicKey.toBase58());
  if (limited(`${net}:ip:${ip}`, PER_IP_PER_HOUR, 3600_000)) throw new Refused("too many sponsored transactions from this network, try again later");
  for (const p of players) if (limited(`${net}:p:${p}`, PER_PLAYER_PER_DAY, 86_400_000)) throw new Refused("this wallet reached today's sponsored limit");

  const c = conn(net);
  const before = await c.getBalance(me, "confirmed");
  if (before - maxSpend(net) < FLOOR) throw new Refused("the sponsor wallet is low on SOL");

  tx.partialSign(kp);
  if (!tx.verifySignatures(true)) throw new Refused("bad signature");
  // Run it first: it must succeed, and the sponsor must lose at most maxSpend(net).
  const raw = tx.serialize();
  const sim = await c.simulateTransaction(VersionedTransaction.deserialize(raw), {
    sigVerify: true,
    commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [me.toBase58()] },
  });
  if (sim.value.err) {
    const err = JSON.stringify(sim.value.err);
    if (/BlockhashNotFound/.test(err)) throw new Refused("the approval expired before it reached the sponsor", "expired");
    throw new Refused(`Transaction simulation failed: ${err}`, "failed", (sim.value.logs ?? []).slice(-12));
  }
  const after = sim.value.accounts?.[0]?.lamports ?? 0;
  const spent = before - after;
  if (spent > maxSpend(net)) throw new Refused(`would cost the sponsor ${spent / LAMPORTS_PER_SOL} SOL (cap ${maxSpend(net) / LAMPORTS_PER_SOL})`);
  return raw.toString("base64");
}
