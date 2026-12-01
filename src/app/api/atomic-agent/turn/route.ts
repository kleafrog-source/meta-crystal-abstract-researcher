import { NextResponse } from "next/server";
import { atomicAgentRequest } from "@/lib/atomic-agent/runtime-client";
import { beginAtomicAgentTurn, createTurnId, finishAtomicAgentTurn, isAtomicAgentTurnActive, recordAtomicAgentEvent } from "@/lib/atomic-agent/turn-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_PROMPT = `You are Atomic Agent, the MMSS task executor and coordinator. The MMSS application is the source of truth for scenarios, audio, run state, stages, and artifacts. Use only the mcp.mmss-knowledge and mcp.mmss-automation tools for MMSS work. Never use native filesystem, shell, browser, or arbitrary network tools for this task. The three primary scenarios are audio_to_brief_stage2, brief_to_stage2, and audio_and_brief_stage2; list_scenarios without a query returns those in that order. Atomic Embedding retrieves the dedicated reference corpus; it does not execute actions or establish live status. Laya Decision only chooses among application-supplied typed options; the MMSS tool performs the operation after validating the choice. For audio work, inspect available candidates and existing runs first, clarify material ambiguity, prepare and inspect readiness, and call start_prepared_audio_run only when the user's request explicitly authorizes a run. For count-only questions, report source-provided candidateCounts and do not enumerate or recount a file table. Request includeFiles only when selecting a concrete audio candidate. Never retry a possibly active or completed run until checking its persisted status. After start, use get_run_status, then wait_run_update with its currentStageId and status to wait for real progress without another model call; repeat until terminal. Inspect results with run_inspector_list_artifacts, run_inspector_search_artifact, and run_inspector_read_paths. First list metadata for the exact runId, then search within a selected artifact when needed, and read only paths returned by metadata/search. Always keep the supplied runId with artifact operations; these tools verify artifact membership. Respect path, depth and character limits; report missing paths and truncation. Claim complete only when the tool reports complete=true and all requested artifacts exist. Never claim success based on your own text or a queued response. Report partial failures and missing artifacts accurately. Do not change model settings, scenario definitions, parameter indexes, vectors, or algorithms.`;


function parseEventFrame(frame: string) {
  const eventName = frame.split("\n").find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "message";
  const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
  if (!data || data === "[DONE]") return null;
  let payload: Record<string, unknown> | null = null;
  try { payload = JSON.parse(data) as Record<string, unknown>; } catch { /* Preserve non-JSON SSE as text. */ }
  const phase = eventName === "turn_phase" && typeof payload?.phase === "string" ? payload.phase : eventName === "tool_progress" ? "running_tool" : eventName === "tool_result" || eventName === "tool_update" ? "processing_prompt" : undefined;
  const terminalReply = eventName === "tool_result" && payload?.tool === "reply" && payload.status === "ok";
  return { eventName, data, payload, phase, terminalReply };
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { message?: unknown; sessionId?: unknown; turnId?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  const turnId = typeof body?.turnId === "string" && /^[a-zA-Z0-9._:-]{8,120}$/u.test(body.turnId) ? body.turnId : createTurnId();
  if (!message || message.length > 8000) return NextResponse.json({ error: "Message must contain 1–8000 characters." }, { status: 400 });
  if (!/^[a-zA-Z0-9._:-]{8,120}$/u.test(sessionId)) return NextResponse.json({ error: "Provide a valid stable session ID." }, { status: 400 });
  if (isAtomicAgentTurnActive()) return NextResponse.json({ error: "An Atomic Agent turn is already active. Continue in its existing session after it finishes." }, { status: 409 });

  const controller = new AbortController();
  if (!await beginAtomicAgentTurn({ turnId, sessionId, task: message, controller })) return NextResponse.json({ error: "An Atomic Agent turn is already active." }, { status: 409 });

  let upstream: Response;
  try {
    upstream = await atomicAgentRequest("v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "text/event-stream", "X-Atomic-Extensions": "1", "X-Atomic-Session-Id": sessionId },
      body: JSON.stringify({ model: "atomic-agent", stream: true, max_tokens: 512, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: message }] }),
      signal: controller.signal,
    });
  } catch (error) {
    const cancelled = controller.signal.aborted;
    await finishAtomicAgentTurn(turnId, cancelled ? "cancelled" : "failed", cancelled ? undefined : error instanceof Error ? error.message : "Atomic Agent request failed.");
    return NextResponse.json({ error: cancelled ? "Atomic Agent turn cancelled." : error instanceof Error ? error.message : "Atomic Agent request failed.", turnId }, { status: cancelled ? 499 : 502 });
  }
  if (!upstream.ok || !upstream.body) {
    await finishAtomicAgentTurn(turnId, "failed", `Atomic Agent returned HTTP ${upstream.status}.`);
    return NextResponse.json({ error: `Atomic Agent returned HTTP ${upstream.status}.`, turnId }, { status: upstream.status || 502 });
  }

  const reader = upstream.body.getReader(); const decoder = new TextDecoder();
  let buffer = ""; let terminalStatus: "completed" | "cancelled" | "failed" = "completed"; let finalized = false;
  let downstream: ReadableStreamDefaultController<Uint8Array> | null = null; let disconnected = false; let upstreamDone = false; const pullWait: { resolve?: () => void } = {};
  const pending: Uint8Array[] = [];
  const finalize = async (result: "completed" | "cancelled" | "failed", error?: string) => {
    if (finalized) return;
    finalized = true; terminalStatus = result;
    await finishAtomicAgentTurn(turnId, result, error);
  };
  const flush = () => {
    if (!downstream || disconnected) return;
    try {
      while (pending.length) downstream.enqueue(pending.shift()!);
      if (upstreamDone) downstream.close();
    } catch { disconnected = true; downstream = null; }
    const resume = pullWait.resolve; delete pullWait.resolve; resume?.();
  };
  const emit = (chunk: Uint8Array) => { if (!disconnected) { pending.push(chunk.slice()); flush(); } };
  const processFrames = async (text: string) => {
    buffer = (buffer + text).replace(/\r\n/gu, "\n"); let separator = buffer.indexOf("\n\n");
    while (separator >= 0) {
      const frame = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
      const parsed = parseEventFrame(frame);
      if (parsed) {
        await recordAtomicAgentEvent(turnId, parsed.eventName, parsed.data, parsed.phase);
        if (parsed.eventName === "error") terminalStatus = "failed";
        if (parsed.terminalReply) { terminalStatus = "completed"; return true; }
      }
      separator = buffer.indexOf("\n\n");
    }
    return false;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controllerForClient) { downstream = controllerForClient; },
    pull() {
      if (pending.length || upstreamDone) { flush(); return; }
      if (!disconnected) return new Promise<void>((resolve) => { pullWait.resolve = resolve; });
    },
    cancel() {
      // A lost browser connection does not cancel the model call. The history API can reconnect to this server-owned turn.
      disconnected = true; downstream = null; pending.length = 0; const resume = pullWait.resolve; delete pullWait.resolve; resume?.();
    },
  });
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          const tail = decoder.decode();
          if (tail) await processFrames(tail);
          if (buffer.trim()) await processFrames("\n\n");
          await finalize(controller.signal.aborted ? "cancelled" : terminalStatus);
          upstreamDone = true; flush(); return;
        }
        const isTerminalReply = await processFrames(decoder.decode(value, { stream: true }));
        emit(value);
        if (isTerminalReply) {
          await finalize("completed");
          controller.abort(new DOMException("Agent sent its final reply", "AbortError"));
          await reader.cancel().catch(() => undefined);
          upstreamDone = true; flush(); return;
        }
      }
    } catch (error) {
      const cancelled = controller.signal.aborted;
      await finalize(cancelled ? "cancelled" : "failed", cancelled ? undefined : error instanceof Error ? error.message : "Atomic Agent stream failed.");
      upstreamDone = true;
      const output = downstream as ReadableStreamDefaultController<Uint8Array> | null;
      const resume = pullWait.resolve; delete pullWait.resolve; resume?.();
      if (!disconnected && output) {
        if (!cancelled) { try { output.error(error); } catch { /* The browser may have disconnected during finalization. */ } }
        else flush();
      }
    }
  })();

  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "X-Atomic-Session-Id": upstream.headers.get("X-Atomic-Session-Id") ?? sessionId, "X-Atomic-Turn-Id": turnId } });
}
