// Client-side reader for MagicBlock Pricing Oracle feeds (PriceUpdateV3, 144 bytes).
// Layout (NOTES.md): disc 0..8 | write_authority | verification_level(1, Full) | feed_id @41 |
// price i64 @73 | conf u64 @81 | exponent i32 @89 (stored as +decimals) | publish_time i64 @93 |
// ... | posted_slot u64 @125 | publish_time_ms i64 @133.
import { Buffer } from "buffer";
import { AccountInfo, Connection, PublicKey } from "@solana/web3.js";
import { TOKENS, TokenInfo } from "./tokens";

export const FEED_DISCRIMINATOR = Buffer.from([234, 161, 14, 36, 172, 239, 15, 232]);

export interface FeedPrice {
  token: TokenInfo;
  /** Raw integer price (same units as `start_prices` on the table). */
  raw: bigint;
  /** Human price: raw × 10^exponent. */
  price: number;
  publishTime: number;
  publishTimeMs: number;
  postedSlot: bigint;
}

export function decodeFeed(token: TokenInfo, info: AccountInfo<Buffer> | null): FeedPrice | null {
  if (!info || info.data.length < 141) return null;
  const d = info.data;
  if (!d.subarray(0, 8).equals(FEED_DISCRIMINATOR)) return null;
  // Full verification level is one byte, so the message starts at 41.
  if (d[40] !== 1) return null;
  const raw = d.readBigInt64LE(73);
  const storedDecimals = d.readInt32LE(89);
  if (storedDecimals !== -token.exponent) return null;
  return {
    token,
    raw,
    price: Number(raw) * 10 ** token.exponent,
    publishTime: Number(d.readBigInt64LE(93)),
    publishTimeMs: Number(d.readBigInt64LE(133)),
    postedSlot: d.readBigUInt64LE(125),
  };
}

/** Read every deck token's live price (feeds are fresh only on the ER — pass the TEE connection). */
export async function fetchPrices(conn: Connection, tokens: TokenInfo[] = TOKENS): Promise<(FeedPrice | null)[]> {
  const infos = await conn.getMultipleAccountsInfo(tokens.map((t) => t.feed));
  return infos.map((info, i) => decodeFeed(tokens[i], info as AccountInfo<Buffer> | null));
}

/** Subscribe to one feed (ER websocket). Returns the subscription id. */
export function onPrice(conn: Connection, token: TokenInfo, cb: (p: FeedPrice) => void): number {
  return conn.onAccountChange(token.feed, (info) => {
    const p = decodeFeed(token, info as AccountInfo<Buffer>);
    if (p) cb(p);
  });
}

export const feedsForMask = (mask: number): PublicKey[] =>
  TOKENS.filter((t) => (mask & (1 << t.index)) !== 0).map((t) => t.feed);
