import { NextResponse } from "next/server";
import { getNeedleToolCatalog } from "@/lib/needle/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const tools = await getNeedleToolCatalog();
    return NextResponse.json({ status: "ok", source: "Needle allowlisted tools", count: tools.length, tools }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ status: "error", error: error instanceof Error ? error.message : String(error) }, { status: 503 });
  }
}
