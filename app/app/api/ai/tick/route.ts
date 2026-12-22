// POST /api/ai/tick { tableId } — let the server-side AI players do whatever is due at a USDC
// table (fill empty seats, take their turn, claim their USDC). Idempotent; re-reads the chain.
import { tick } from "@/lib/server/ai";
import { parseNetParam } from "@/lib/server/netkeys";

export const maxDuration = 60;

export async function POST(request: Request) {
  // ?network=devnet|mainnet (default: the build's network); each has its own AI wallets
  const net = parseNetParam(new URL(request.url).searchParams.get("network"));
  if (!net) return Response.json({ error: "unknown network" }, { status: 400 });
  let tableId: bigint;
  try {
    const body = await request.json();
    const raw = String(body?.tableId ?? "");
    if (!/^\d{1,20}$/.test(raw)) throw new Error();
    tableId = BigInt(raw);
    if (tableId >= 1n << 64n) throw new Error();
  } catch {
    return Response.json({ error: "tableId must be a u64 decimal string" }, { status: 400 });
  }
  try {
    return Response.json(await tick(net, tableId));
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 503 });
  }
}
