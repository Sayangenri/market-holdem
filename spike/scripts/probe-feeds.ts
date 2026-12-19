// Probe MagicBlock Pricing Oracle feed accounts on several endpoints.
// Feed PDA: ["price_feed", "pyth-lazer", <lazer id as decimal string>] under PriCems…
// Layout (PriceUpdateV2-compatible, see skill pricing-oracle.md):
//   8 disc | 32 write_authority | 1 verification_level(Full) |
//   feed_id 32 @41 | price i64 @73 | conf u64 @81 | exponent i32 @89 |
//   publish_time i64 @93 | prev_publish_time i64 @101 | ema_price @109 | ema_conf @117 |
//   posted_slot u64 @125
import { Connection, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";

const ORACLE = new PublicKey("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
const LIST = JSON.parse(
  readFileSync(new URL("../../.refs/real-time-pricing-oracle/pyth_lazer_list.json", import.meta.url), "utf8"),
) as { pyth_lazer_id: number; name: string; exponent: number }[];

const WANT = [
  "SOL", "BTC", "ETH", "BONK", "WIF", "JUP", "JTO", "PYTH", "RAY", "POPCAT", "TRUMP", "HYPE",
  "SUI", "DOGE", "PENGU", "FARTCOIN", "RENDER", "MEW", "PEPE", "LINK", "AVAX", "XRP",
];

const endpoints = (process.argv[2] ?? "https://devnet-tee.magicblock.app,https://devnet-as.magicblock.app,https://api.devnet.solana.com")
  .split(",");

export function feedPda(id: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("price_feed"), Buffer.from("pyth-lazer"), Buffer.from(String(id))],
    ORACLE,
  )[0];
}

const rows = WANT.map((sym) => LIST.find((e) => e.name === `${sym}USD`)).filter(Boolean) as typeof LIST;
const now = Math.floor(Date.now() / 1000);
for (const ep of endpoints) {
  const conn = new Connection(ep, "confirmed");
  const keys = rows.map((r) => feedPda(r.pyth_lazer_id));
  const infos = await conn.getMultipleAccountsInfo(keys).catch((e) => {
    console.log(ep, "ERR", String(e).slice(0, 200));
    return null;
  });
  if (!infos) continue;
  console.log(`\n== ${ep}`);
  rows.forEach((r, i) => {
    const a = infos[i];
    if (!a) return console.log(`${r.name.padEnd(12)} ${keys[i].toBase58()} MISSING`);
    const d = a.data;
    const price = d.readBigInt64LE(73);
    const expStored = d.readInt32LE(89);
    const pub = Number(d.readBigInt64LE(93));
    const posted = d.readBigUInt64LE(125);
    const feedIdMatches = new PublicKey(d.subarray(41, 73)).equals(keys[i]);
    const human = Number(price) * 10 ** r.exponent;
    console.log(
      `${r.name.padEnd(12)} ${keys[i].toBase58()} owner=${a.owner.toBase58().slice(0, 7)} ` +
        `len=${d.length} price=${human.toPrecision(6)} listExp=${r.exponent} storedExp=${expStored} ` +
        `age=${now - pub}s posted_slot=${posted} feedIdOk=${feedIdMatches}`,
    );
  });
}
