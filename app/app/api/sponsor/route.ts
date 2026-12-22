// ?network=devnet|mainnet picks the sponsor (default: the build's network).
// GET  /api/sponsor        → { enabled, feePayer, balance }: is fee sponsorship available?
// POST /api/sponsor { tx } → { tx }: the player-signed game transaction, co-signed by the sponsor.
import { cosign, Refused, sponsorStatus } from "@/lib/server/sponsor";
import { parseNetParam } from "@/lib/server/netkeys";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request) {
  const net = parseNetParam(new URL(request.url).searchParams.get("network"));
  if (!net) return Response.json({ enabled: false });
  try {
    return Response.json(await sponsorStatus(net));
  } catch {
    return Response.json({ enabled: false });
  }
}

export async function POST(request: Request) {
  const net = parseNetParam(new URL(request.url).searchParams.get("network"));
  if (!net) return Response.json({ error: "unknown network" }, { status: 400 });
  let b64: string;
  try {
    const body = await request.json();
    b64 = String(body?.tx ?? "");
    if (!b64 || b64.length > 3000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error();
  } catch {
    return Response.json({ error: "tx must be a base64 transaction" }, { status: 400 });
  }
  const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  try {
    return Response.json({ tx: await cosign(net, b64, ip) });
  } catch (e: any) {
    const refused = e instanceof Refused;
    return Response.json(
      { error: String(e?.message ?? e).slice(0, 400), kind: refused ? e.kind : "refused", logs: refused ? e.logs : [] },
      { status: refused ? 403 : 503 },
    );
  }
}
