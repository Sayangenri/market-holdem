// GET /api/ai/profiles — the AI opponents' public profiles with live on-chain balances and their
// latest transactions (no keys, nothing private).
import { profiles } from "@/lib/server/ai";
import { parseNetParam } from "@/lib/server/netkeys";

export async function GET(request: Request) {
  const net = parseNetParam(new URL(request.url).searchParams.get("network"));
  if (!net) return Response.json({ error: "unknown network" }, { status: 400 });
  try {
    return Response.json(await profiles(net), { headers: { "cache-control": "public, max-age=10" } });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 503 });
  }
}
