// One-time devnet setup of Market Hold'em's SOAR game and leaderboard. Idempotent.
//   npx tsx scripts/soar-setup.ts
// The game account's address is pinned in the program (leaderboard.rs), so its keypair is read
// from bots/keys/soar-game.json (gitignored; it has no authority once the account exists).
// Game auth = [dev wallet, market_holdem `soar-auth` PDA]: the wallet adds leaderboards, the PDA
// submits scores from `submit_leaderboard`.
import { readFileSync } from "node:fs";
import { Buffer } from "buffer";
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  LEADERBOARD_DECIMALS,
  MarketHoldemClient,
  SOAR_GAME,
  SOAR_LEADERBOARD,
  SOAR_PROGRAM_ID,
  SOAR_TOP_ENTRIES,
  soarAuthPda,
} from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";

const INITIALIZE_GAME = Buffer.from([0x2c, 0x3e, 0x66, 0xf7, 0x7e, 0xd0, 0x82, 0xd7]);
const ADD_LEADERBOARD = Buffer.from([144, 52, 184, 146, 225, 137, 102, 49]);
const GENRE_CASUAL = 5;
const GAME_TYPE_WEB = 2;
const SCORES_TO_RETAIN = 10;

const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(b.length);
  return Buffer.concat([len, b]);
};

const admin = cliWallet();
const c = MarketHoldemClient.fromKeypair(admin);
const gameKp = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(new URL("../bots/keys/soar-game.json", import.meta.url), "utf8"))),
);
if (!gameKp.publicKey.equals(SOAR_GAME)) throw new Error(`keypair is ${gameKp.publicKey}, expected ${SOAR_GAME}`);

const [game, lb] = await c.base.getMultipleAccountsInfo([SOAR_GAME, SOAR_LEADERBOARD], "confirmed");

if (!game) {
  const auth = [admin.publicKey, soarAuthPda()];
  const authVec = Buffer.alloc(4);
  authVec.writeUInt32LE(auth.length);
  const ix = new TransactionInstruction({
    programId: SOAR_PROGRAM_ID,
    keys: [
      { pubkey: admin.publicKey, isSigner: true, isWritable: true },
      { pubkey: SOAR_GAME, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      INITIALIZE_GAME,
      str("Market Hold'em"),
      str("Poker where the cards are tokens and the market is the dealer"),
      Buffer.from([GENRE_CASUAL, GAME_TYPE_WEB]),
      PublicKey.default.toBuffer(),
      authVec,
      ...auth.map((k) => k.toBuffer()),
    ]),
  });
  console.log("initialize_game", await c.sendBase([ix], [gameKp]));
} else {
  console.log("game exists", SOAR_GAME.toBase58());
}

if (!lb) {
  const ix = new TransactionInstruction({
    programId: SOAR_PROGRAM_ID,
    keys: [
      { pubkey: admin.publicKey, isSigner: true, isWritable: false },
      { pubkey: admin.publicKey, isSigner: true, isWritable: true },
      { pubkey: SOAR_GAME, isSigner: false, isWritable: true },
      { pubkey: SOAR_LEADERBOARD, isSigner: false, isWritable: true },
      { pubkey: SOAR_TOP_ENTRIES, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ADD_LEADERBOARD,
      str("Biggest wins: net profit in one hand"),
      PublicKey.default.toBuffer(),
      Buffer.from([1, LEADERBOARD_DECIMALS]), // decimals: Some(9)
      Buffer.from([0, 0]), // min_score, max_score: None
      Buffer.from([SCORES_TO_RETAIN, 0, 0]), // scores_to_retain, is_ascending = false, allow_multiple_scores = false
    ]),
  });
  console.log("add_leaderboard", await c.sendBase([ix]));
} else {
  console.log("leaderboard exists", SOAR_LEADERBOARD.toBase58());
}

console.log("top entries:", (await c.leaderboard()).length, "scored players");
