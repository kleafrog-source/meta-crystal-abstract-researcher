import { validateFlowmusicPriorityTimelineV3, FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM } from "./flowmusic-timeline-v3";

export const FLOWMUSIC_PHANTOM_CHARACTER_LIMIT = 32_000;
type Family = "qwen" | "gemma_text";
type Selection = { parameterId: string; family: Family; similarity: number | null };
type IndexedPair = [number, unknown];
const FAMILIES: Family[] = ["qwen", "gemma_text"];
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const has = (value: unknown) => value !== undefined && value !== null;
const safeJson = (value: unknown): boolean => value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (Array.isArray(value) && value.every(safeJson)) || (!!value && typeof value === "object" && Object.values(value).every(safeJson));
export function countPhantomTimelineCodePoints(value: string) { return Array.from(value).length; }
function valueRows(value: unknown) { return Array.isArray(value) ? value.flatMap((item) => object(item) ? [item] : []) : []; }
function rowValue(row: Record<string, unknown>): unknown { return has(row.current_value) ? row.current_value : undefined; }
function eligibleId(row: Record<string, unknown>): row is Record<string, unknown> & { technical_name: string } { return typeof row.technical_name === "string" && rowValue(row) !== undefined && safeJson(rowValue(row)); }
function familyRows(banks: Record<string, unknown> | null, family: Family) { return valueRows(banks?.[family] ?? (family === "gemma_text" ? banks?.gemmaText : undefined)); }
function normalizedSelection(data: Record<string, unknown>) {
  const grouped = new Map<string, Selection>();
  const finalBanks = object(data.final_parameter_banks);
  const groups = [...(data.windows as Array<Record<string, unknown>>).map((window) => object(window.parameter_banks)), finalBanks];
  for (const banks of groups) {
    for (const family of FAMILIES) for (const row of familyRows(banks, family)) {
      if (!eligibleId(row)) continue;
      const score = typeof row.similarity === "number" && Number.isFinite(row.similarity) ? Math.max(0, Math.min(1, row.similarity)) : null;
      const key = `${family}:${row.technical_name}`;
      const prior = grouped.get(key);
      if (!prior || (score !== null && (prior.similarity === null || score > prior.similarity))) grouped.set(key, { parameterId: row.technical_name, family, similarity: score ?? prior?.similarity ?? null });
    }
  }
  return [...grouped.values()];
}
function compact(data: Record<string, unknown>, removed: Set<string> = new Set()) {
  const finalRows = object(data.final_parameter_banks);
  const idsByFamily = Object.fromEntries(FAMILIES.map((family) => [family, [...new Set([
    ...(data.windows as Array<Record<string, unknown>>).flatMap((window) => valueRows(object(window.parameter_banks)?.[family]).filter(eligibleId).map((row) => row.technical_name)),
    ...familyRows(finalRows, family).filter(eligibleId).map((row) => row.technical_name),
  ].filter((id): id is string => typeof id === "string" && !removed.has(`${family}:${id}`)))].sort()])) as Record<Family, string[]>;
  const indexByFamily = Object.fromEntries(FAMILIES.map((family) => [family, new Map(idsByFamily[family].map((id, index) => [id, index]))])) as Record<Family, Map<string, number>>;
  const omitted: Array<{ windowId?: string; family: Family; parameterId: string; reason: string }> = [];
  const pairs = (family: Family, rows: unknown, windowId?: string): IndexedPair[] => valueRows(rows).flatMap((row) => {
    if (typeof row.technical_name !== "string" || removed.has(`${family}:${row.technical_name}`)) return [];
    const value = rowValue(row);
    if (value === undefined || !safeJson(value)) {
      omitted.push({ ...(windowId ? { windowId } : {}), family, parameterId: row.technical_name, reason: value === undefined ? String(row.value_status ?? "missing_current_value") : "non_json_value" });
      return [];
    }
    const index = indexByFamily[family].get(row.technical_name);
    return index === undefined ? [] : [[index, value] as IndexedPair];
  });
  const output: Record<string, unknown> = {
    schema: FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM,
    source: { type: "phantom_audio" }, brief: data.brief, duration_seconds: data.duration_seconds, models: data.models,
    registries: { qwen: idsByFamily.qwen, gemma_text: idsByFamily.gemma_text },
    windows: (data.windows as Array<Record<string, unknown>>).map((window) => {
      const banks = object(window.parameter_banks);
      return {
        id: window.id, index: window.index, startSeconds: window.startSeconds, endSeconds: window.endSeconds,
        start_normalized: window.start_normalized, end_normalized: window.end_normalized,
        ...(typeof window.brief === "string" ? { brief: window.brief } : {}),
        ...(typeof window.retrieval_query === "string" ? { retrieval_query: window.retrieval_query } : {}),
        parameter_banks: { qwen: pairs("qwen", banks?.qwen, String(window.id)), gemma_text: pairs("gemma_text", banks?.gemma_text, String(window.id)) },
      };
    }),
    phantom: data.phantom,
  };
  const finalBanks = object(data.final_parameter_banks);
  if (finalBanks) output.final_parameter_banks = { qwen: pairs("qwen", finalBanks.qwen), gemma_text: pairs("gemma_text", finalBanks.gemma_text ?? finalBanks.gemmaText) };
  return { data: output, omitted };
}
function serialized(data: Record<string, unknown>) { return JSON.stringify(data); }
export interface PhantomTimelineLimitDiagnostics {
  originalLength: number; finalLength: number; limit: number; removedCount: number;
  removedParameters: Array<{ parameterId: string; family: Family; similarity: number }>;
  omittedValueCount: number; omittedValueExamples: Array<{ windowId?: string; family: Family; parameterId: string; reason: string }>;
  iterations: number; kMinusOneLength: number | null; minimalityVerified: boolean;
}
export function limitFlowmusicPhantomTimelineV3(input: { data: Record<string, unknown>; limit?: number }) {
  const limit = input.limit ?? FLOWMUSIC_PHANTOM_CHARACTER_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_INVALID");
  const issues = validateFlowmusicPriorityTimelineV3(input.data);
  if (issues.length) throw new Error(`FLOWMUSIC_PHANTOM_V3_INVALID: ${issues.join("; ")}`);
  const original = compact(input.data);
  const originalText = serialized(original.data);
  const originalLength = countPhantomTimelineCodePoints(originalText);
  if (originalLength <= limit) return { data: original.data, originalLength, finalLength: originalLength, diagnostics: { originalLength, finalLength: originalLength, limit, removedCount: 0, removedParameters: [], omittedValueCount: original.omitted.length, omittedValueExamples: original.omitted.slice(0, 100), iterations: 0, kMinusOneLength: null, minimalityVerified: true } satisfies PhantomTimelineLimitDiagnostics };
  const candidates = normalizedSelection(input.data);
  // Keep the Gemma text family ahead of Qwen, matching V2 source-retention priority.
  const ordered = FAMILIES.flatMap((family) => candidates.filter((row) => row.family === family).map((row) => row.parameterId).filter((id, index, list) => list.indexOf(id) === index).map((parameterId) => {
    const scores = candidates.filter((row) => row.family === family && row.parameterId === parameterId).map((row) => row.similarity).filter((score): score is number => score !== null);
    if (!scores.length) throw new Error(`FLOWMUSIC_PHANTOM_SIMILARITY_MISSING: ${family}:${parameterId}`);
    return { parameterId, family, similarity: Math.max(...scores) };
  }).sort((a, b) => a.similarity - b.similarity || a.parameterId.localeCompare(b.parameterId)));
  const attempts = (count: number) => {
    const removedParameters = ordered.slice(0, count);
    const removed = new Set(removedParameters.map((item) => `${item.family}:${item.parameterId}`));
    const result = compact(input.data, removed);
    return { ...result, removedParameters, length: countPhantomTimelineCodePoints(serialized(result.data)) };
  };
  if (!ordered.length) throw new Error(`FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_EXCEEDED: ${originalLength} code points exceed ${limit}; no parameter values can be removed.`);
  let chosen = attempts(0); let iterations = 1;
  while (chosen.length > limit && chosen.removedParameters.length < ordered.length) { chosen = attempts(chosen.removedParameters.length + 1); iterations += 1; }
  if (chosen.length > limit) throw new Error(`FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_EXCEEDED: ${chosen.length} code points remain after removing every eligible parameter; static Brief/metadata cannot fit ${limit}.`);
  let kMinusOneLength: number | null = null;
  if (chosen.removedParameters.length > 0) { kMinusOneLength = attempts(chosen.removedParameters.length - 1).length; iterations += 1; }
  const minimalityVerified = chosen.removedParameters.length === 0 || (kMinusOneLength !== null && kMinusOneLength > limit);
  if (!minimalityVerified) throw new Error("FLOWMUSIC_PHANTOM_MINIMALITY_CHECK_FAILED");
  const final = compact(input.data, new Set(chosen.removedParameters.map((item) => `${item.family}:${item.parameterId}`)));
  const diagnostics: PhantomTimelineLimitDiagnostics = {
    originalLength, finalLength: chosen.length, limit, removedCount: chosen.removedParameters.length,
    removedParameters: chosen.removedParameters, omittedValueCount: final.omitted.length,
    omittedValueExamples: final.omitted.slice(0, 100), iterations, kMinusOneLength, minimalityVerified,
  };
  return { data: final.data, originalLength, finalLength: chosen.length, diagnostics };
}
