const ASSET_BASE = "http://127.0.0.1:8877/assets/";
const ALLOWED_ASSETS = new Set([
  "wasm/cactus.js",
  "wasm/cactus.wasm",
  "models/needle3/needle3.cact",
  "models/whistle/whistle.cact",
]);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const relativePath = path.join("/");
  if (!ALLOWED_ASSETS.has(relativePath)) return new Response("Not found", { status: 404 });

  try {
    const response = await fetch(new URL(relativePath, ASSET_BASE), {
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok || !response.body) return new Response("Local Cactus asset is unavailable.", { status: 503 });
    const contentType = relativePath.endsWith(".wasm")
      ? "application/wasm"
      : relativePath.endsWith(".js")
        ? "text/javascript; charset=utf-8"
        : "application/octet-stream";
    return new Response(response.body, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Local Cactus asset is unavailable.", { status: 503 });
  }
}
