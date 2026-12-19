// Quick devnet read-only smoke test of the SDK: TEE auth, live oracle prices.
import { fetchPrices, MarketHoldemClient } from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";
const c = MarketHoldemClient.fromKeypair(cliWallet());
const tee = await c.tee();
const prices = await fetchPrices(tee);
console.log(prices.map((p) => (p ? `${p.token.symbol}=${p.price.toPrecision(6)} age=${Math.round(Date.now() / 1000 - p.publishTime)}s` : "null")).join("\n"));
console.log("tee slot", await tee.getSlot(), "router blockhash", (await (c.router as any).getLatestBlockhash()).blockhash);
