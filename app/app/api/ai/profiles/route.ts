// GET /api/ai/profiles — the AI opponents' public profiles with live on-chain balances and their
// latest transactions (no keys, nothing private).
import { profiles } from "@/lib/server/ai";

export async function GET() {
  try {
    return Response.json(await profiles(), { headers: { "cache-control": "public, max-age=10" } });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 503 });
  }
}
