import { findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, nodeAt } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk, textResponse } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Full value of a single node. `maxChars` guards the browser and the agent:
 * when the value is larger, the response is truncated and flagged.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const url = new URL(request.url);
  const path = url.searchParams.get("path") ?? "";
  const maxChars = intParam(url.searchParams.get("maxChars"), 200_000, 200, 5_000_000);
  const asFile = url.searchParams.get("download") === "1";

  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);

  const doc = getDoc(meta);
  const resolved = nodeAt(doc, path);
  if (!resolved.ok) return jsonError(resolved.error, 400);

  const serialized = typeof resolved.value === "string"
    ? resolved.value
    : JSON.stringify(resolved.value, null, 2);
  const truncated = serialized.length > maxChars;
  const body = truncated ? serialized.slice(0, maxChars) : serialized;

  if (asFile) {
    return textResponse(body, {
      contentType: "application/json; charset=utf-8",
      fileName: `${artifactId}-${path.replace(/[^\w.-]+/g, "_") || "root"}.json`,
      download: true,
    });
  }

  return jsonOk({
    path,
    type: Array.isArray(resolved.value) ? "array" : resolved.value === null ? "null" : typeof resolved.value,
    chars: serialized.length,
    truncated,
    value: truncated ? body : resolved.value,
    text: typeof resolved.value === "string" ? resolved.value : undefined,
  });
}
