// GET /api/room?network=devnet|mainnet → { tables, keeper }: the lobby's tables on that network
// (waiting and in play, with seat names). Each call may also let the AIs open or close one hosted
// USDC table (lib/server/room.ts `keep`), within their limits.
import { after } from "next/server";
import { keep, list } from "@/lib/server/room";
import { parseNetParam } from "@/lib/server/netkeys";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const net = parseNetParam(new URL(request.url).searchParams.get("network"));
  if (!net) return Response.json({ error: "unknown network" }, { status: 400 });
  after(() => keep(net).then((r) => console.info(`[room] keep ${net}`, JSON.stringify(r)), (e) => console.warn(`[room] keep ${net} failed`, String(e?.message ?? e))));
  try {
    return Response.json({ network: net, tables: await list(net) });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 503 });
  }
}
