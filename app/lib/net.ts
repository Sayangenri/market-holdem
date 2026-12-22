// Which network each game mode runs on. There is no site-wide network: every client, balance,
// sponsor, AI wallet and table link is made for one mode's network, and the two never mix.
//   Practice (demo credits, bots)  → always devnet
//   Play for USDC                  → always mainnet
// The only exception is a test build: NEXT_PUBLIC_USDC_ON_DEVNET=1 runs the USDC mode on devnet
// with test USDC (local end-to-end testing). Production never sets it.
import { endpointsFor, MAINNET, MarketHoldemClient, TableKind, type Cluster } from "@market-holdem/sdk";

export type Net = Cluster;
export const PRACTICE_NET: Net = "devnet";
const usdcOnDevnet = (() => {
  try {
    return process.env.NEXT_PUBLIC_USDC_ON_DEVNET === "1";
  } catch {
    return false;
  }
})();
export const USDC_NET: Net = usdcOnDevnet ? "devnet" : "mainnet";
/** Real money is on: the USDC mode runs on mainnet. */
export const REAL_MONEY = USDC_NET === "mainnet";
/**
 * Launch switch for real-money play (NEXT_PUBLIC_USDC_LIVE=1, set only once the owner approves the
 * launch). While it is off the USDC mode shows mainnet balances and tables but takes no deposits:
 * the browser won't build one, the fee sponsor won't sign one and the AIs won't join. Claims and
 * refunds of existing tables keep working. Devnet is never locked.
 */
export const USDC_LIVE = (() => {
  try {
    return process.env.NEXT_PUBLIC_USDC_LIVE === "1";
  } catch {
    return false;
  }
})();
export const depositsOpen = (net: Net) => net === "devnet" || USDC_LIVE;
export const CLOSED_MSG = "Real-money play isn't open yet. Practice is open on devnet.";

export const netOfKind = (kind: TableKind): Net => (kind === "demo" ? PRACTICE_NET : USDC_NET);
export const netOfClient = (c: MarketHoldemClient): Net => (c.ep.teeRpc === MAINNET.teeRpc ? "mainnet" : "devnet");
export const endpointsOf = (net: Net) => endpointsFor(net);

/** `?network=` value for links: only the non-default network is spelled out. */
export const netQuery = (net: Net) => (net === USDC_NET ? "" : `?network=${net}`);
export const parseNet = (v: string | null | undefined): Net => (v === "devnet" || v === "mainnet" ? v : USDC_NET);
/** The network the page being opened is on, read from its address, so nothing starts on the wrong one. */
export function netOfLocation(): Net {
  if (typeof window === "undefined") return USDC_NET;
  const q = new URLSearchParams(window.location.search);
  if (q.get("network")) return parseNet(q.get("network"));
  if (window.location.pathname === "/" && q.get("mode") === "practice") return PRACTICE_NET;
  return USDC_NET;
}
export const tableHref = (tableId: bigint | string, net: Net) => `/table/${tableId}${netQuery(net)}`;
