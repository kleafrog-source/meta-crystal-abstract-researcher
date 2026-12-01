import { NextResponse } from "next/server";
import { cancelAtomicAgentTurn } from "@/lib/atomic-agent/turn-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  if (!/^[a-zA-Z0-9._:-]{8,120}$/u.test(turnId)) return NextResponse.json({ error: "Invalid turn ID." }, { status: 400 });
  try {
    const result = await cancelAtomicAgentTurn(turnId);
    if (!result.record) return NextResponse.json({ error: "Turn not found." }, { status: 404 });
    return NextResponse.json({ cancelled: result.record.status === "cancelled", active: result.record.status === "running", turn: result.record }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not cancel Atomic Agent turn." }, { status: 500 });
  }
}
