// web3.js / Anchor / the MagicBlock SDK use Buffer in the browser.
//
// Turbopack rewrites a bare global `Buffer` in dependencies into an import of Next's compiled
// polyfill (buffer v5), which has no BigInt methods; @magicblock-labs/ephemeral-rollups-sdk calls
// `writeBigUInt64LE` (topUpEphemeralBalance). Add the four BigInt methods to every Buffer class
// we can reach, and install the full v6 implementation as the global.
import { Buffer } from "buffer";
// @ts-expect-error: untyped compiled module
import { Buffer as NextBuffer } from "next/dist/compiled/buffer";

function addBigInt(B: any) {
  const p = B?.prototype;
  if (!p || p.writeBigUInt64LE) return;
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  p.writeBigUInt64LE = function (v: bigint, o = 0) {
    view(this).setBigUint64(o, BigInt(v), true);
    return o + 8;
  };
  p.writeBigInt64LE = function (v: bigint, o = 0) {
    view(this).setBigInt64(o, BigInt(v), true);
    return o + 8;
  };
  p.readBigUInt64LE = function (o = 0) {
    return view(this).getBigUint64(o, true);
  };
  p.readBigInt64LE = function (o = 0) {
    return view(this).getBigInt64(o, true);
  };
}
addBigInt(Buffer);
addBigInt(NextBuffer);
if (typeof globalThis !== "undefined") {
  addBigInt((globalThis as any).Buffer);
  if (!(globalThis as any).Buffer) (globalThis as any).Buffer = Buffer;
}
