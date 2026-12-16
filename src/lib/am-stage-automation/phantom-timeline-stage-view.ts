export interface PhantomTimelineStageWindow {
  id: string;
  index: number;
  startSeconds: number;
  endSeconds: number;
  startNormalized: number;
  endNormalized: number;
  brief: string;
  retrievalQuery: string;
  qwen: unknown[];
  gemmaText: unknown[];
}

export interface PhantomTimelineStageView {
  durationSeconds: number;
  brief: string;
  windows: PhantomTimelineStageWindow[];
}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function timelineData(value: unknown): Record<string, unknown> | null {
  const root = object(value);
  if (!root) return null;
  if (root.schema === "automation_export_file_v1" && root.format === "json" && typeof root.content === "string") {
    try { return object(JSON.parse(root.content)); } catch { return null; }
  }
  return root;
}

export function extractPhantomTimelineContract(value: unknown): Record<string, unknown> | null {
  const root = timelineData(value);
  return projectPhantomTimelineStageView(value) ? root : null;
}

export function projectPhantomTimelineStageView(value: unknown): PhantomTimelineStageView | null {
  const root = timelineData(value);
  if (root?.schema !== "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM" || !object(root.source) || (root.source as { type?: unknown }).type !== "phantom_audio" || !Array.isArray(root.windows)) return null;
  const durationSeconds = Number(root.duration_seconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const brief = typeof root.brief === "string" ? root.brief : "";
  const registries = object(root.registries);
  const windows: PhantomTimelineStageWindow[] = [];
  let previousEnd = 0;
  for (const [index, raw] of root.windows.entries()) {
    const window = object(raw);
    const banks = object(window?.parameter_banks);
    if (!window || !banks || typeof window.id !== "string") return null;
    const startSeconds = Number(window.startSeconds);
    const endSeconds = Number(window.endSeconds);
    const startNormalized = Number(window.start_normalized);
    const endNormalized = Number(window.end_normalized);
    const expand = (family: "qwen" | "gemma_text", value: unknown) => {
      if (!Array.isArray(value)) return null;
      if (Array.isArray(registries?.[family]) && value.every((row) => Array.isArray(row) && Number.isInteger(row[0]))) {
        const ids = registries?.[family];
        if (!Array.isArray(ids)) return null;
        return value.flatMap((pair) => {
          const parameterId = ids[Number(pair[0])];
          return typeof parameterId === "string" && pair.length === 2 ? [{ technical_name: parameterId, current_value: pair[1], value_status: "selected" }] : [];
        });
      }
      return value;
    };
    const qwen = expand("qwen", banks.qwen);
    const gemmaText = expand("gemma_text", banks.gemma_text);
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < previousEnd || endSeconds <= startSeconds || endSeconds > durationSeconds ||
      startNormalized !== startSeconds / durationSeconds || endNormalized !== endSeconds / durationSeconds || !qwen || !gemmaText) return null;
    windows.push({ id: window.id, index: Number.isInteger(window.index) ? Number(window.index) : index + 1, startSeconds, endSeconds, startNormalized, endNormalized,
      brief: typeof window.brief === "string" ? window.brief : brief,
      retrievalQuery: typeof window.retrieval_query === "string" ? window.retrieval_query : "",
      qwen, gemmaText });
    previousEnd = endSeconds;
  }
  return windows.length ? { durationSeconds, brief, windows } : null;
}
