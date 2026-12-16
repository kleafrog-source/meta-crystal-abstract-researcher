import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || !("scenarioId" in body) || body.scenarioId !== "brief_to_stage2" || !("query" in body) || typeof body.query !== "string") {
      return NextResponse.json({ error: "Cactus is enabled only for the Brief → Stage-2 scenario and requires text." }, { status: 400 });
    }
    const query = body.query.trim();
    if (!query || query.length > 8000) return NextResponse.json({ error: "Brief must contain 1–8,000 characters." }, { status: 400 });

    const response = await fetch("http://127.0.0.1:8877/api/needle/prepare-brief", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: `Call prepare_brief_stage2 now. Set brief to exactly: ${query}` }),
      signal: AbortSignal.timeout(105_000),
      cache: "no-store",
    });
    const result: unknown = await response.json();
    if (!response.ok) return NextResponse.json({ error: "Local Cactus Needle service is unavailable.", details: result }, { status: 503 });
    if (!result || typeof result !== "object") return NextResponse.json({ error: "Cactus returned an invalid response." }, { status: 502 });

    const inference = result as { function_calls?: Array<{ name?: string; arguments?: unknown }>; suppressed_calls?: Array<{ name?: string }>; confidence?: number; decode_tps?: number; error?: string };
    const call = inference.function_calls?.length === 1 ? inference.function_calls[0] : null;
    if (call?.name === "prepare_brief_stage2") {
      return NextResponse.json({ status: "ready", brief: query, confidence: inference.confidence ?? null, decodeTps: inference.decode_tps ?? null });
    }
    const withheld = inference.suppressed_calls?.some((item) => item.name === "prepare_brief_stage2");
    if (withheld) return NextResponse.json({ status: "needs_clarification", confidence: inference.confidence ?? null }, { status: 422 });
    return NextResponse.json({ error: inference.error ?? "Cactus did not produce a valid Brief proposal." }, { status: 422 });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError" ? "Cactus inference timed out." : "Could not prepare the Brief with local Cactus.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
