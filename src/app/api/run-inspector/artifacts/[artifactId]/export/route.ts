import { findArtifact } from "@/lib/run-inspector/catalog";
import { collectSelection, getDoc, normalizePaths } from "@/lib/run-inspector/doc";
import { formatBytes } from "@/lib/run-inspector/format";
import { intParam, jsonError, jsonOk, textResponse } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  const { artifactId } = await context.params;
  const url = new URL(request.url);
  const paths = normalizePaths(url.searchParams.get("paths"));
  const format = (url.searchParams.get("format") ?? "json").toLowerCase();
  const maxChars = intParam(url.searchParams.get("maxChars"), 2_000_000, 1000, 20_000_000);
  const download = url.searchParams.get("download") === "1";

  const meta = await findArtifact(artifactId);
  if (!meta) return jsonError("Артефакт не найден", 404);
  if (paths.length === 0) return jsonError("Не переданы пути (paths)", 400);

  const doc = getDoc(meta);
  const { value, missing } = collectSelection(doc, paths);

  let body: string;
  let contentType = "text/plain; charset=utf-8";
  let fileName = `${artifactId}-selection.txt`;

  if (format === "md") {
    body = toMarkdown(meta, paths, value, missing);
    contentType = "text/markdown; charset=utf-8";
    fileName = `${artifactId}-selection.md`;
  } else if (format === "json") {
    body = JSON.stringify(value, null, 2);
    contentType = "application/json; charset=utf-8";
    fileName = `${artifactId}-selection.json`;
  } else {
    body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    fileName = `${artifactId}-selection.txt`;
  }

  const truncated = body.length > maxChars;
  if (truncated) body = body.slice(0, maxChars);

  if (download) {
    return textResponse(body, { contentType, fileName, download: true });
  }

  return jsonOk({
    format,
    chars: body.length,
    truncated,
    missing,
    paths,
    text: body,
  });
}

function toMarkdown(
  meta: { id: string; runId: string; kind: string | null; actionId: string | null; validity: string | null; sizeBytes: number; warningsCount: number; segmentCount: number | null },
  paths: string[],
  value: unknown,
  missing: Array<{ path: string; error: string }>,
): string {
  const lines: string[] = [];
  lines.push(`# ${meta.kind ?? "artifact"} · ${meta.actionId ?? "—"}`);
  lines.push("");
  lines.push(`- id: \`${meta.id}\``);
  lines.push(`- запуск: \`${meta.runId}\``);
  lines.push(`- размер: ${formatBytes(meta.sizeBytes)}`);
  lines.push(`- валидность: ${meta.validity ?? "—"}`);
  if (meta.segmentCount !== null) lines.push(`- сегментов: ${meta.segmentCount}`);
  if (meta.warningsCount > 0) lines.push(`- предупреждений: ${meta.warningsCount}`);
  lines.push("");
  lines.push("## Выбранные пути");
  lines.push("");
  for (const item of paths) lines.push(`- \`${item}\``);
  if (missing.length > 0) {
    lines.push("");
    lines.push("## Не найдено");
    lines.push("");
    for (const item of missing) lines.push(`- \`${item.path}\` — ${item.error}`);
  }
  lines.push("");
  lines.push("## Данные");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(value, null, 2));
  lines.push("```");
  return lines.join("\n");
}
