// Which playing style each AI wallet uses. Server-only: never part of the public roster, the API
// responses or the browser bundle. Keyed by wallet address; the keystore holds the matching keys.
import "server-only";
import type { Style } from "@market-holdem/bots/browser";

export const AI_STRATEGY: Record<string, Style> = {
  "3DwGMhBiG92tEBK41rJR8reExxvinbZjB4RAbqyWUrFF": "conservative",
  "6tf8MbFM92TqEP3mfKVsx5tCfJJPX3BohDmJCc9AnXdM": "aggressive",
  "EQrS9s9KXgjdNxmAonngYePzvGKx5DKodbWNsvfa6wVC": "bluffing",
  // mainnet (Marcus, Priya, Leo)
  "2aMkRXn9zPtEcNkvUZDY6TS8AmX5oRtSoL18oJu9BjHC": "conservative",
  EPEDEWJQcpMvMpPPdgP5ApxH2oS6ydqwDSh7pB2uye1f: "aggressive",
  "3Dz3B3Vc6ySUY98bBPZW32JCYfwRKFddKB3RrZvxGQQi": "bluffing",
};
