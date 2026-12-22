// POST /api/tables: the lobby's open-tables scan (JSON-RPC getProgramAccounts) for this game's
// program only, run from the server. Free mainnet RPCs refuse this call from browsers (403, or
// "indexed requests need a token"); the server can make it. Cached briefly per filter.
import { PROGRAM_ID } from "@market-holdem/sdk";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UPSTREAM = process.env.MAINNET_BASE_RPC ?? "https://api.mainnet-beta.solana.com";
const cache = new Map<string, { at: number; body: string }>();

export async function POST(request: Request) {
  let req: any;
  try {
    req = await request.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  if (req?.method !== "getProgramAccounts" || req?.params?.[0] !== PROGRAM_ID.toBase58()) {
    return Response.json({ jsonrpc: "2.0", id: req?.id ?? null, error: { code: -32601, message: "only the table scan is served here" } }, { status: 403 });
  }
  const key = JSON.stringify(req.params);
  const hit = cache.get(key);
  let body = hit && Date.now() - hit.at < 4000 ? hit.body : null;
  if (!body) {
    const r = await fetch(UPSTREAM, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: req.method, params: req.params }) });
    if (!r.ok) return Response.json({ jsonrpc: "2.0", id: req.id, error: { code: r.status, message: "upstream error" } }, { status: 502 });
    body = await r.text();
    cache.set(key, { at: Date.now(), body });
  }
  // echo the caller's id
  const out = JSON.parse(body);
  out.id = req.id;
  return Response.json(out);
}
