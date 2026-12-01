import { NextResponse } from "next/server";
import { listAtomicAgentTurns, serializeTurnSummary } from "@/lib/atomic-agent/turn-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const records = await listAtomicAgentTurns();
    return NextResponse.json({ turns: records.map(serializeTurnSummary) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read Atomic Agent history." }, { status: 500 });
  }
}
