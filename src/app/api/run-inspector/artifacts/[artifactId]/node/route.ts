import { findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, nodePage } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const url = new URL(request.url);
  const path = url.searchParams.get("path") ?? "";
  const offset = intParam(url.searchParams.get("offset"), 0, 0, 1_000_000);
  const limit = intParam(url.searchParams.get("limit"), 80, 1, 400);

  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);

  try {
    const doc = getDoc(meta);
    const page = nodePage(doc, path, offset, limit);
    if ("error" in page) return jsonError(page.error, 400);
    return jsonOk(page);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : String(error), 500);
  }
}
