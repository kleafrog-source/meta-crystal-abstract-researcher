import { findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, searchArtifact } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";
  const scope = url.searchParams.get("scope") ?? "";
  const limit = intParam(url.searchParams.get("limit"), 60, 1, 300);

  if (query.trim().length < 2) return jsonError("Слишком короткий запрос: нужно минимум 2 символа", 400);

  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);

  const doc = getDoc(meta);
  const hits = searchArtifact(doc, query, { limit, scope });
  return jsonOk({ query, scope, count: hits.length, hits });
}
