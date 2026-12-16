import { makePhantomAudioWindows, type PhantomAudioSettings } from "./phantom-audio";

export const FLOWMUSIC_PRIORITY_TIMELINE_V3 = "FLOWMUSIC_PRIORITY_TIMELINE_V3" as const;
export const FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM = "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM" as const;

export function buildFlowmusicPriorityTimelineV3(input: {
  durationSeconds: number;
  audioAssetId?: string | null;
  windows: Array<{ id: string; startSeconds: number; endSeconds: number; qwen: unknown[]; gemmaText: unknown[]; brief?: string; retrievalQuery?: string }>;
  brief: string;
  models: Record<string, string>;
}) {
  if (!Number.isFinite(input.durationSeconds) || input.durationSeconds <= 0) throw new Error("FLOWMUSIC_V3_DURATION_INVALID");
  if (!input.windows.length || input.windows.some((window) => !window.id || window.startSeconds < 0 || window.endSeconds <= window.startSeconds || window.endSeconds > input.durationSeconds)) throw new Error("FLOWMUSIC_V3_WINDOWS_INVALID");
  return {
    schema: FLOWMUSIC_PRIORITY_TIMELINE_V3,
    source: { type: "audio" as const, audioAsset: input.audioAssetId ?? null },
    brief: input.brief,
    duration_seconds: input.durationSeconds,
    models: input.models,
    windows: input.windows.map((window, index) => ({
      ...window,
      start_normalized: window.startSeconds / input.durationSeconds,
      end_normalized: window.endSeconds / input.durationSeconds,
      index: index + 1,
      parameter_banks: { qwen: window.qwen, gemma_text: window.gemmaText },
    })),
  };
}

export function buildFlowmusicPriorityTimelineV3Phantom(input: {
  brief: string;
  settings: PhantomAudioSettings;
  windows: Array<{ id: string; startSeconds: number; endSeconds: number; qwen: unknown[]; gemmaText: unknown[]; brief?: string; retrievalQuery?: string }>;
  models: Record<string, string>;
  finalBanks?: { qwen: unknown[]; gemmaText: unknown[] };
}) {
  const phantomWindows = makePhantomAudioWindows(input.settings);
  if (input.windows.length !== phantomWindows.length) throw new Error("FLOWMUSIC_V3_PHANTOM_WINDOW_COUNT_MISMATCH");
  const ordinaryShape = buildFlowmusicPriorityTimelineV3({
    durationSeconds: input.settings.durationSeconds,
    brief: input.brief,
    models: input.models,
    windows: input.windows.map((window, index) => ({ ...window, id: phantomWindows[index]!.id })),
  });
  return {
    ...ordinaryShape,
    schema: FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM,
    source: { type: "phantom_audio" as const },
    windows: ordinaryShape.windows.map((window, index) => {
      const sourceWindow = input.windows[index];
      const { retrievalQuery: _retrievalQuery, ...windowData } = window as typeof window & { retrievalQuery?: string };
      return {
        ...windowData,
        ...(sourceWindow?.brief !== undefined ? { brief: sourceWindow.brief } : {}),
        ...(sourceWindow?.retrievalQuery ? { retrieval_query: sourceWindow.retrievalQuery } : {}),
      };
    }),
    phantom: { ...input.settings, normalized_range: [0, 1], traversal: "chronological_sequential" as const },
    ...(input.finalBanks ? { final_parameter_banks: input.finalBanks } : {}),
  };
}

export function validateFlowmusicPriorityTimelineV3(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Timeline must be an object."];
  const data = value as Record<string, unknown>;
  const issues: string[] = [];
  if (data.schema !== FLOWMUSIC_PRIORITY_TIMELINE_V3 && data.schema !== FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM) issues.push("Unsupported V3 schema.");
  if (!Number.isFinite(data.duration_seconds) || Number(data.duration_seconds) <= 0) issues.push("duration_seconds must be positive.");
  if (!Array.isArray(data.windows) || data.windows.length === 0) issues.push("At least one window is required.");
  if (Array.isArray(data.windows)) {
    let previousEnd = 0;
    for (const [index, raw] of data.windows.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) { issues.push(`windows[${index}] must be an object.`); continue; }
      const window = raw as Record<string, unknown>;
      const start = Number(window.startSeconds); const end = Number(window.endSeconds);
      if (typeof window.id !== "string" || !window.id || !Number.isFinite(start) || !Number.isFinite(end) || start < previousEnd || end <= start || end > Number(data.duration_seconds)) issues.push(`windows[${index}] has invalid or non-chronological bounds.`);
      if (Number(window.start_normalized) !== start / Number(data.duration_seconds) || Number(window.end_normalized) !== end / Number(data.duration_seconds)) issues.push(`windows[${index}] normalized boundaries do not match absolute time.`);
      previousEnd = end;
    }
  }
  if (data.schema === FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM) {
    const source = data.source as Record<string, unknown> | undefined;
    if (source?.type !== "phantom_audio" || Object.hasOwn(source ?? {}, "audioAsset")) issues.push("Phantom V3 must be explicitly phantom and contain no audio asset.");
    const phantom = data.phantom as Partial<PhantomAudioSettings> | undefined;
    try {
      if (!phantom || makePhantomAudioWindows(phantom as PhantomAudioSettings).length !== (Array.isArray(data.windows) ? data.windows.length : -1)) issues.push("Phantom settings and window count do not match.");
    } catch { issues.push("Phantom settings are invalid."); }
    const forbiddenAudioFields = new Set(["audio", "audioasset", "audioassetpath", "audiopath", "audiofile", "waveform", "waveformdata", "waveformsamples", "waveformpath", "waveformurl"]);
    const containsAudioPayload = (value: unknown): boolean => {
      if (!value || typeof value !== "object") return false;
      if (Array.isArray(value)) return value.some(containsAudioPayload);
      return Object.entries(value as Record<string, unknown>).some(([key, child]) => forbiddenAudioFields.has(key.replace(/[_-]/gu, "").toLowerCase()) || containsAudioPayload(child));
    };
    if (containsAudioPayload(data)) issues.push("Phantom export must not contain audio asset paths or waveform data.");
  } else {
    const source = data.source as { type?: unknown } | undefined;
    if (source?.type !== "audio") issues.push("Standard V3 must retain real-audio source semantics.");
  }
  return issues;
}
