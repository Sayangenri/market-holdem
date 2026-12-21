// GET /api/analytics?network=devnet|mainnet → live on-chain game analytics (cached for a minute).
import { analytics, Network } from "@/lib/server/analytics";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const n = new URL(request.url).searchParams.get("network");
  const network: Network = n === "mainnet" ? "mainnet" : "devnet";
  try {
    return Response.json(await analytics(network));
  } catch (e: any) {
    return Response.json({ network, error: String(e?.message ?? e).slice(0, 300) }, { status: 503 });
  }
}
