import { NextResponse } from "next/server";
import { getAtomicAgentTurn } from "@/lib/atomic-agent/turn-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  if (!/^[a-zA-Z0-9._:-]{8,120}$/u.test(turnId)) return NextResponse.json({ error: "Invalid turn ID." }, { status: 400 });
  try {
    const turn = await getAtomicAgentTurn(turnId);
    return turn ? NextResponse.json({ turn }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Turn not found." }, { status: 404 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read Atomic Agent turn." }, { status: 500 });
  }
}
