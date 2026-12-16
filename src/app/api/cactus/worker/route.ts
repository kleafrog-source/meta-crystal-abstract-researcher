export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SANDBOX_WORKER_URL = "http://127.0.0.1:8877/sandbox.worker.js";
const NEEDLE_MODEL_LINE = 'const modelUrl = `${data.base || NEEDLE_BASE}/${data.blob || "needle3.cact"}`;';
const SPEECH_MODEL_LINE = 'const modelUrl = data.mode === "whistle" ? `${WHISTLE_BASE}/whistle.cact` : `${data.base || NEEDLE_BASE}/${data.blob || "needle3.cact"}`;';
const PROVENANCE_LINE = "result = { provenance: artifactProvenance(modelUrl) };";
const SPEECH_PROVENANCE_LINE = "result = { provenance: artifactProvenance(modelUrl) }; speechLoaded = data.mode === \"whistle\";";
const INIT_SYSTEM_LINE = '["", data.tools || "[]", 0]';
const INIT_SYSTEM_REPLACEMENT = '[data.system || "", data.tools || "[]", 0]';
const COMPLETE_ARGS_LINE = '[data.text || "", 0, 0, 384, output, capacity]';
const COMPLETE_ARGS_REPLACEMENT = '[data.text || "", 0, 0, data.maxNewTokens || 2048, output, capacity]';

export async function GET() {
  try {
    const response = await fetch(SANDBOX_WORKER_URL, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return new Response("Local Cactus worker is unavailable.", { status: 503 });
    let source = await response.text();
    if (!source.includes(NEEDLE_MODEL_LINE) || !source.includes(PROVENANCE_LINE) || !source.includes(INIT_SYSTEM_LINE) || !source.includes(COMPLETE_ARGS_LINE)) {
      return new Response("Local Cactus worker version is incompatible.", { status: 502 });
    }
    source = source
      .replace(NEEDLE_MODEL_LINE, SPEECH_MODEL_LINE)
      .replace(PROVENANCE_LINE, SPEECH_PROVENANCE_LINE)
      .replace(INIT_SYSTEM_LINE, INIT_SYSTEM_REPLACEMENT)
      .replace(COMPLETE_ARGS_LINE, COMPLETE_ARGS_REPLACEMENT);
    return new Response(source, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Local Cactus worker is unavailable.", { status: 503 });
  }
}
