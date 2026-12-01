import { enrichMeta, findArtifact, overviewMeta } from "@/lib/run-inspector/catalog";
import { getDoc } from "@/lib/run-inspector/doc";
import { jsonError, jsonOk } from "@/lib/run-inspector/http";
import { buildOverview } from "@/lib/run-inspector/overview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);
  if (meta.parseError) {
    return jsonOk({ meta: overviewMeta(meta), parseError: meta.parseError });
  }
  try {
    const doc = getDoc(meta);
    return jsonOk(buildOverview(overviewMeta(enrichMeta(meta, doc)), doc));
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : String(error), 500);
  }
}
