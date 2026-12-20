// SOAR leaderboard (MagicBlock's SOAR program, Anchor 0.29). Its TS SDK pins @coral-xyz/anchor
// 0.27, so the few instructions we need are encoded by hand. Layouts follow the program deployed
// on devnet (checked against the dumped binary in tests-magicsvm-rs/tests/leaderboard.rs).
import { Buffer } from "buffer";
import { Connection, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { PROGRAM_ID } from "./constants";

export const SOAR_PROGRAM_ID = new PublicKey("SoarNNzwQHMwcfdkdLc6kvbkoMSxcHy89gTHrjhJYkk");
/** Market Hold'em's SOAR game and its leaderboard #1 (pinned in the program: leaderboard.rs). */
export const SOAR_GAME = new PublicKey("FXA2JiRszNQL3QuS86LH5hmaCQAnnoCxhvQrjtBp4xao");
export const SOAR_LEADERBOARD = new PublicKey("DFwvCmjhWsD5LDGnsynnTpqYsp2TSrU6SQGUNtsn1d98");
export const SOAR_TOP_ENTRIES = new PublicKey("A9k4s21TAneZhmYjCmisaLwPyhNUWtEbFZopXAq8m1DB");
/** Scores are net profit in lamports. */
export const LEADERBOARD_DECIMALS = 9;

// Anchor discriminators: sha256("global:<ix>" | "account:<Name>")[..8].
const INITIALIZE_PLAYER = Buffer.from([79, 249, 88, 177, 220, 62, 56, 128]);
const REGISTER_PLAYER = Buffer.from([242, 146, 194, 234, 234, 145, 228, 42]);
const TOP_ENTRIES_DISC = Buffer.from([89, 224, 101, 46, 205, 108, 107, 0]);
const PLAYER_DISC = Buffer.from([205, 222, 112, 7, 165, 155, 206, 218]);

export const soarAuthPda = () => PublicKey.findProgramAddressSync([Buffer.from("soar-auth")], PROGRAM_ID)[0];

export const soarPlayerPda = (user: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("player"), user.toBuffer()], SOAR_PROGRAM_ID)[0];

export const soarPlayerScoresPda = (player: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("player-scores-list"), player.toBuffer(), SOAR_LEADERBOARD.toBuffer()],
    SOAR_PROGRAM_ID,
  )[0];

export const scoreReceiptPda = (table: PublicKey, seat: number) =>
  PublicKey.findProgramAddressSync([Buffer.from("score"), table.toBuffer(), Buffer.from([seat])], PROGRAM_ID)[0];

const borshString = (s: string) => {
  const bytes = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  return Buffer.concat([len, bytes]);
};

/** SOAR player names are capped well under SOAR's 100-byte limit. */
export const MAX_USERNAME = 24;

/**
 * `initialize_player` (skipped if the profile exists) + `register_player` for our leaderboard.
 * `user` must sign; it also pays (~0.003 SOL of rent).
 */
export function registerPlayerIxs(user: PublicKey, username: string, hasProfile: boolean): TransactionInstruction[] {
  const name = username.trim().slice(0, MAX_USERNAME);
  if (!name) throw new Error("username required");
  const player = soarPlayerPda(user);
  const ixs: TransactionInstruction[] = [];
  if (!hasProfile) {
    ixs.push(
      new TransactionInstruction({
        programId: SOAR_PROGRAM_ID,
        keys: [
          { pubkey: user, isSigner: true, isWritable: true },
          { pubkey: user, isSigner: true, isWritable: false },
          { pubkey: player, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([INITIALIZE_PLAYER, borshString(name), PublicKey.default.toBuffer()]),
      }),
    );
  }
  ixs.push(
    new TransactionInstruction({
      programId: SOAR_PROGRAM_ID,
      keys: [
        { pubkey: user, isSigner: true, isWritable: true },
        { pubkey: user, isSigner: true, isWritable: false },
        { pubkey: player, isSigner: false, isWritable: false },
        { pubkey: SOAR_GAME, isSigner: false, isWritable: false },
        { pubkey: SOAR_LEADERBOARD, isSigner: false, isWritable: false },
        { pubkey: soarPlayerScoresPda(player), isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: REGISTER_PLAYER,
    }),
  );
  return ixs;
}

export interface LeaderboardEntry {
  rank: number;
  /** SOAR player profile. */
  player: PublicKey;
  /** Wallet behind the profile (null if the profile could not be read). */
  user: PublicKey | null;
  username: string | null;
  /** Net profit in lamports. */
  score: bigint;
  timestamp: number;
}

/** Decode SOAR `LeaderTopEntries`: disc ‖ is_ascending ‖ vec<(player, score u64, timestamp i64)>. */
export function decodeTopEntries(data: Buffer): { player: PublicKey; score: bigint; timestamp: number }[] {
  if (!data.subarray(0, 8).equals(TOP_ENTRIES_DISC)) throw new Error("not a SOAR LeaderTopEntries account");
  const n = data.readUInt32LE(9);
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = 13 + i * 48;
    out.push({
      player: new PublicKey(data.subarray(o, o + 32)),
      score: data.readBigUInt64LE(o + 32),
      timestamp: Number(data.readBigInt64LE(o + 40)),
    });
  }
  return out;
}

/** Decode SOAR `Player`: disc ‖ user ‖ username (string) ‖ nft_meta. */
export function decodePlayer(data: Buffer): { user: PublicKey; username: string } | null {
  if (!data.subarray(0, 8).equals(PLAYER_DISC)) return null;
  const user = new PublicKey(data.subarray(8, 40));
  const len = data.readUInt32LE(40);
  return { user, username: data.subarray(44, 44 + len).toString("utf8") };
}

/** Top entries with usernames, best first; empty slots are dropped. */
export async function fetchLeaderboard(conn: Connection): Promise<LeaderboardEntry[]> {
  const acc = await conn.getAccountInfo(SOAR_TOP_ENTRIES, "confirmed");
  if (!acc) return [];
  const top = decodeTopEntries(Buffer.from(acc.data)).filter((e) => e.score > 0n && !e.player.equals(PublicKey.default));
  const players = top.length ? await conn.getMultipleAccountsInfo(top.map((e) => e.player), "confirmed") : [];
  return top.map((e, i) => {
    const p = players[i] ? decodePlayer(Buffer.from(players[i]!.data)) : null;
    return { rank: i + 1, player: e.player, user: p?.user ?? null, username: p?.username ?? null, score: e.score, timestamp: e.timestamp };
  });
}

/** Whether `user` has a SOAR profile, and whether it is registered for our leaderboard. */
export async function soarStatus(conn: Connection, user: PublicKey): Promise<{ profile: boolean; registered: boolean; username: string | null }> {
  const player = soarPlayerPda(user);
  const [p, list] = await conn.getMultipleAccountsInfo([player, soarPlayerScoresPda(player)], "confirmed");
  const decoded = p ? decodePlayer(Buffer.from(p.data)) : null;
  return { profile: !!p, registered: !!list, username: decoded?.username ?? null };
}
