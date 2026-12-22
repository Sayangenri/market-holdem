// AI wallet keystore: the AI players' secret keys, AES-256-GCM encrypted. The ciphertext
// (`AI_<NETWORK>_KEYSTORE`) and the 32-byte key that opens it (`…_KEY`) live in two separate
// server-side environment variables (Vercel: "sensitive" env vars; locally: app/.env.local,
// git-ignored, mode 600). Nothing here is ever sent to the browser: only server code imports it.
// Devnet only. Mainnet must replace this with a KMS / remote signer (see NOTES.md).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Keypair } from "@solana/web3.js";

export interface Keystore {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  data: string;
}

/** Encrypt `{ id: secretKey }` with a 32-byte key. */
export function seal(keys: Record<string, Keypair>, key: Buffer): Keystore {
  if (key.length !== 32) throw new Error("keystore key must be 32 bytes");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(keys).map(([id, kp]) => [id, Buffer.from(kp.secretKey).toString("base64")]))));
  const data = Buffer.concat([c.update(plain), c.final()]);
  plain.fill(0);
  return { v: 1, alg: "aes-256-gcm", iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

/** Decrypt; throws if the key is wrong or the ciphertext was changed (GCM tag). */
export function open(ks: Keystore, key: Buffer): Record<string, Keypair> {
  if (ks.v !== 1 || ks.alg !== "aes-256-gcm") throw new Error("unknown keystore format");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(ks.iv, "base64"));
  d.setAuthTag(Buffer.from(ks.tag, "base64"));
  const plain = Buffer.concat([d.update(Buffer.from(ks.data, "base64")), d.final()]);
  const parsed: Record<string, string> = JSON.parse(plain.toString("utf8"));
  plain.fill(0);
  return Object.fromEntries(Object.entries(parsed).map(([id, b64]) => [id, Keypair.fromSecretKey(Buffer.from(b64, "base64"))]));
}

export const encodeKeystore = (ks: Keystore) => Buffer.from(JSON.stringify(ks)).toString("base64");
export const decodeKeystore = (b64: string): Keystore => JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
