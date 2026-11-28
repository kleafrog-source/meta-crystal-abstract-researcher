import { NextResponse } from "next/server";
import { AtomicChatClient, isAllowedLocalBaseUrl } from "@/lib/atomic-chat/client";
import { loadLLMSettings } from "@/lib/llm/factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json() as { text?: unknown; model?: unknown };
    if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 32000) return NextResponse.json({ ok: false, error: "text must be a non-empty string up to 32000 characters" }, { status: 400 });
    const settings = await loadLLMSettings();
    const model = typeof body.model === "string" ? body.model.trim() : settings.atomicEmbeddingModel;
    if (!model || model.length > 256) return NextResponse.json({ ok: false, error: "Atomic embedding model is not selected" }, { status: 409 });
    if (!isAllowedLocalBaseUrl(settings.atomicBaseUrl)) return NextResponse.json({ ok: false, error: "Atomic endpoint must be a local HTTP(S) address" }, { status: 400 });
    const embedding = await new AtomicChatClient(settings.atomicBaseUrl, process.env.ATOMIC_CHAT_API_KEY).embed(body.text, model);
    return NextResponse.json({ ok: true, model, dimensions: embedding.length, embedding });
  } catch (error) {
    const message = (error as Error)?.message ?? "Embedding request failed";
    const status = /HTTP 401|HTTP 403/.test(message) ? 502 : 502;
    return NextResponse.json({ ok: false, error: status === 502 && /HTTP 401|HTTP 403/.test(message) ? "Atomic Chat authorization failed; check ATOMIC_CHAT_API_KEY in the server environment." : "Atomic embedding request failed; check the local Atomic API." }, { status });
  }
}
