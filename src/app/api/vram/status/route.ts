import { NextResponse } from "next/server";

import { getVramStatus } from "@/lib/vram";

export const dynamic = "force-dynamic";

/** Read-only VRAM status for the operator UI. Never unloads or starts a model. */
export async function GET() {
  const status = await getVramStatus();
  return NextResponse.json({ ok: true, ...status });
}
