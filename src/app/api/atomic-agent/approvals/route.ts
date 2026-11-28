import { NextResponse } from "next/server";
import { atomicAgentRequest } from "@/lib/atomic-agent/runtime-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const upstream = await atomicAgentRequest("api/events", { headers: { Accept: "text/event-stream" }, signal: undefined });
    if (!upstream.ok || !upstream.body) return NextResponse.json({ error: `Atomic Agent events returned HTTP ${upstream.status}.` }, { status: upstream.status || 502 });
    return new Response(upstream.body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Atomic Agent events unavailable." }, { status: 502 }); }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { approvalId?: unknown; decision?: unknown; reason?: unknown; questionId?: unknown; answer?: unknown } | null;
  if (typeof body?.approvalId === "string" && typeof body.decision === "string") {
    if (!["allow-once", "allow-in-chat", "allow-always", "deny"].includes(body.decision)) return NextResponse.json({ error: "Unsupported approval decision." }, { status: 400 });
    const upstream = await atomicAgentRequest("api/approval/resolve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvalId: body.approvalId, decision: body.decision, ...(typeof body.reason === "string" ? { reason: body.reason.slice(0, 500) } : {}) }) });
    return new Response(await upstream.text(), { status: upstream.status, headers: { "Content-Type": "application/json" } });
  }
  if (typeof body?.questionId === "string" && typeof body.answer === "string") {
    const upstream = await atomicAgentRequest("api/question/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questionId: body.questionId, answer: body.answer.slice(0, 2000) }) });
    return new Response(await upstream.text(), { status: upstream.status, headers: { "Content-Type": "application/json" } });
  }
  return NextResponse.json({ error: "Provide an approval decision or a question answer." }, { status: 400 });
}
