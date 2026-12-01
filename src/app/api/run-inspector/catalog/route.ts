import { NextResponse } from "next/server";
import { getCatalog, publicArtifact } from "@/lib/run-inspector/catalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const refresh = new URL(request.url).searchParams.get("refresh") === "1";
    const catalog = await getCatalog({ refresh });
    return NextResponse.json({
      root: catalog.root,
      rootSource: "Основное хранилище приложения",
      builtAt: catalog.builtAt,
      buildMs: catalog.buildMs,
      runs: catalog.runs,
      artifacts: catalog.artifacts.map(publicArtifact),
      totals: catalog.totals,
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
