import { findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, searchArtifact } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const query = url.searchParams.get("q") ?? "";
  if (!id) return jsonError("Параметр id обязателен", 400);
  if (query.trim().length < 2) return jsonError("Слишком короткий запрос: нужно минимум 2 символа", 400);

  const meta = await findArtifact(id);
  if (!meta) return jsonError("Артефакт не найден", 404);

  const scope = url.searchParams.get("scope") ?? "";
  const limit = intParam(url.searchParams.get("limit"), 20, 1, 100);
  const doc = getDoc(meta);
  const hits = searchArtifact(doc, query, { limit, scope });

  return jsonOk({
    contract: "run-inspector.agent/v1",
    id,
    query,
    scope,
    returned: hits.length,
    hits: hits.map((hit) => ({
      path: hit.path,
      match: hit.match,
      preview: hit.preview.slice(0, 240),
    })),
    hint: "Чтобы получить значение, вызовите /api/run-inspector/agent/artifact?id=…&paths=<path>.",
  });
}
