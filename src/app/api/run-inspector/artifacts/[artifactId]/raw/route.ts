import { findArtifact } from "@/lib/run-inspector/catalog";
import { readRaw } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk, textResponse } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const url = new URL(request.url);
  const maxBytes = intParam(url.searchParams.get("maxBytes"), 262_144, 4096, 8_000_000);
  const asFile = url.searchParams.get("download") === "1";

  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);

  const { text, truncated } = readRaw(meta, maxBytes);
  if (asFile) {
    return textResponse(text, {
      contentType: "application/json; charset=utf-8",
      fileName: meta.fileName,
      download: true,
    });
  }
  return jsonOk({ fileName: meta.fileName, bytes: meta.sizeBytes, truncated, text });
}
