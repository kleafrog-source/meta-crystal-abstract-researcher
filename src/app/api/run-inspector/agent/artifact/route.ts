import { agentArtifactRecord, defaultBudget, projectWithinBudget } from "@/lib/run-inspector/agent";
import { enrichMeta, findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, normalizePaths } from "@/lib/run-inspector/doc";
import { intParam, jsonError, jsonOk } from "@/lib/run-inspector/http";
import { resolvePath } from "@/lib/run-inspector/path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return jsonError("Параметр id обязателен", 400);

  const meta = await findArtifact(id);
  if (!meta) return jsonError("Артефакт не найден", 404);

  const paths = normalizePaths(url.searchParams.get("paths")).slice(0, 40);
  const depth = intParam(url.searchParams.get("depth"), 3, 1, 8);
  const maxChars = intParam(url.searchParams.get("maxChars"), 12_000, 500, 200_000);
  const budget = defaultBudget({ depth, maxChars });

  let doc: unknown;
  try { doc = getDoc(meta); }
  catch (error) { return jsonError(error instanceof Error ? error.message : String(error), 500); }
  const detailedMeta = enrichMeta(meta, doc);
  const record = agentArtifactRecord(detailedMeta);
  if (paths.length === 0) {
    return jsonOk({
      contract: "run-inspector.agent/v1",
      artifact: record,
      hint: "Передайте paths, чтобы получить данные. Рекомендуемый первый запрос — самая крупная секция из sections.",
      budget: { maxChars, depth, used: 0, truncated: false, omitted: [], nextStep: null },
    });
  }

  const data: Record<string, unknown> = {};
  const missing: Array<{ path: string; error: string }> = [];
  const omitted: string[] = [];
  let truncated = false;

  /** Serialized weight of the `data` block, including path keys and separators. */
  const measureData = (): number => {
    try {
      return JSON.stringify(data).length;
    } catch {
      return maxChars + 1;
    }
  };

  for (const path of paths) {
    // A path key costs `"<path>":` plus a separator in the envelope.
    const overhead = path.length + 4;
    const used = measureData();
    const remaining = maxChars - used - overhead;
    if (remaining < 120) {
      truncated = true;
      missing.push({ path, error: "бюджет ответа исчерпан, путь не включён" });
      continue;
    }
    const resolved = resolvePath(doc, path);
    if (!resolved.ok) {
      missing.push({ path, error: resolved.error });
      continue;
    }
    const fitted = projectWithinBudget(resolved.value, { ...budget, maxChars: remaining });
    data[path] = fitted.value;
    omitted.push(...fitted.omitted);
    if (fitted.truncated) truncated = true;
  }

  const usedTotal = measureData();
  return jsonOk({
    contract: "run-inspector.agent/v1",
    artifact: record,
    data,
    missing,
    budget: {
      maxChars,
      depth,
      used: usedTotal,
      truncated: truncated || usedTotal >= maxChars,
      omitted: [...new Set(omitted)].slice(0, 20),
      nextStep: truncated || usedTotal >= maxChars
        ? "Ответ усечён: сузьте paths, уменьшите depth или увеличьте maxChars."
        : null,
    },
  });
}
