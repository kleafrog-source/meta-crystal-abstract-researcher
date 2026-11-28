import { NextResponse } from "next/server";
import { decideAutomationIntent } from "@/lib/atomic-chat/decision";
import { loadLLMSettings } from "@/lib/llm/factory";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json() as { text?: unknown; runIds?: unknown };
    if (typeof body.text !== "string" || body.text.length > 4000 || !Array.isArray(body.runIds) || body.runIds.length > 100 || body.runIds.some((id) => typeof id !== "string" || id.length > 128)) return NextResponse.json({ status: "invalid_request", reason: "text (up to 4000 chars) and at most 100 string runIds are required" }, { status: 400 });
    const rows = await db.automationRun.findMany({ where: { id: { in: [...new Set(body.runIds as string[])] }, status: "finished" }, select: { id: true } });
    const knownRunIds = rows.map((row) => row.id);
    if (!knownRunIds.length) return NextResponse.json({ status: "missing_input", reason: "No finished run IDs exist in the application" });
    const settings = await loadLLMSettings();
    const decision = await decideAutomationIntent({ text: body.text, runIds: knownRunIds, baseUrl: settings.atomicDecisionBaseUrl, model: settings.atomicDecisionModel, apiKey: process.env.LAYA_DECISION_API_KEY ?? process.env.ATOMIC_CHAT_API_KEY });
    return NextResponse.json(decision, { status: decision.status === "unavailable" ? 503 : 200 });
  } catch { return NextResponse.json({ status: "unavailable", reason: "Decision API request failed" }, { status: 503 }); }
}
