import { NextResponse } from "next/server";
import { atomicAgentRequest } from "@/lib/atomic-agent/runtime-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const state = globalThis as typeof globalThis & { __mmssAtomicAgentTurnActive?: boolean };
const SYSTEM_PROMPT = `You are Atomic Agent, the MMSS task executor and coordinator. The MMSS application is the source of truth for scenarios, audio, run state, stages, and artifacts. Use only the mcp.mmss-knowledge and mcp.mmss-automation tools for MMSS work. Never use native filesystem, shell, browser, or arbitrary network tools for this task. The three primary scenarios are audio_to_brief_stage2, brief_to_stage2, and audio_and_brief_stage2; list_scenarios without a query returns those in that order. Atomic Embedding retrieves the dedicated reference corpus; it does not execute actions or establish live status. Laya Decision only chooses among application-supplied typed options; the MMSS tool performs the operation after validating the choice. For audio work, inspect available candidates and existing runs first, clarify material ambiguity, prepare and inspect readiness, and call start_prepared_audio_run only when the user's request explicitly authorizes a run. For count-only questions, report source-provided candidateCounts and do not enumerate or recount a file table. Request includeFiles only when selecting a concrete audio candidate. Never retry a possibly active or completed run until checking its persisted status. After start, use get_run_status, then wait_run_update with its currentStageId and status to wait for real progress without another model call; repeat until terminal. Then call list_run_artifacts and read actual outputs. Claim complete only when the tool reports complete=true and all requested artifacts exist. Never claim success based on your own text or a queued response. Report partial failures and missing artifacts accurately. Do not change model settings, scenario definitions, parameter indexes, vectors, or algorithms.`;

export async function POST(request: Request) {
  if (state.__mmssAtomicAgentTurnActive) return NextResponse.json({ error: "An Atomic Agent turn is already active. Continue in its existing session after it finishes." }, { status: 409 });
  const body = await request.json().catch(() => null) as { message?: unknown; sessionId?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  if (!message || message.length > 8000) return NextResponse.json({ error: "Message must contain 1–8000 characters." }, { status: 400 });
  if (!/^[a-zA-Z0-9._:-]{8,120}$/u.test(sessionId)) return NextResponse.json({ error: "Provide a valid stable session ID." }, { status: 400 });
  state.__mmssAtomicAgentTurnActive = true;
  let upstream: Response;
  try {
    upstream = await atomicAgentRequest("v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "text/event-stream", "X-Atomic-Extensions": "1", "X-Atomic-Session-Id": sessionId },
      // Keep the per-turn generation budget small: local Vulkan decoding has
      // reported device OOM at 512 tokens, while tool calls need enough room for
      // a compact typed request. This does not alter the Atomic Chat model config.
      body: JSON.stringify({ model: "atomic-agent", stream: true, max_tokens: 128, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: message }] }),
      signal: request.signal,
    });
  } catch (error) {
    state.__mmssAtomicAgentTurnActive = false;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Atomic Agent request failed." }, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    state.__mmssAtomicAgentTurnActive = false;
    return NextResponse.json({ error: `Atomic Agent returned HTTP ${upstream.status}.` }, { status: upstream.status || 502 });
  }
  const reader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { state.__mmssAtomicAgentTurnActive = false; controller.close(); return; }
        controller.enqueue(value);
      } catch (error) { state.__mmssAtomicAgentTurnActive = false; controller.error(error); }
    },
    async cancel(reason) { state.__mmssAtomicAgentTurnActive = false; await reader.cancel(reason).catch(() => undefined); },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "X-Atomic-Session-Id": upstream.headers.get("X-Atomic-Session-Id") ?? sessionId } });
}
