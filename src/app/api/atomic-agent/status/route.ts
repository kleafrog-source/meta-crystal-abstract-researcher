import { NextResponse } from "next/server";
import { getAtomicAgentRuntimeStatus } from "@/lib/atomic-agent/runtime-client";

export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(await getAtomicAgentRuntimeStatus(), { headers: { "Cache-Control": "no-store" } });
}
