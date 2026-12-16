import type { ActiveParameter } from "@/lib/rag-v3/types";

export const PHANTOM_AUDIO_SETTINGS_SCHEMA = "mmss_phantom_audio_settings_v1" as const;
export const PHANTOM_AUDIO_TIMELINE_SCHEMA = "mmss_phantom_audio_parameter_timeline_v1" as const;
export const PHANTOM_WINDOW_TOP_K = 90;
export const PHANTOM_AUDIO_SETTINGS_DATASET = [
  { technical_name: "phantom_duration_seconds", ui_element: "Range", min_value: 1, max_value: 300, step: 0.01, default_value: 60, unit: "seconds", description: "Total synthetic listening duration. This creates a time grid only; it does not imply audio exists." },
  { technical_name: "phantom_window_count", ui_element: "Select", options: Array.from({ length: 30 }, (_, index) => index + 1), default_value: 4, unit: "windows", description: "Number of chronological phantom windows. Each option is a whole number from 1 through 30." },
  { technical_name: "phantom_max_window_seconds", ui_element: "Range", min_value: 1, max_value: 300, step: 0.01, default_value: 30, unit: "seconds", description: "Upper bound for the duration of every synthetic window. Values allow up to two decimal places." },
] as const;

export interface PhantomAudioSettings {
  durationSeconds: number;
  windowCount: number;
  maxWindowSeconds: number;
}

export interface PhantomAudioWindow {
  id: string;
  index: number;
  startSeconds: number;
  endSeconds: number;
  startNormalized: number;
  endNormalized: number;
}

export interface PhantomBankResult {
  model: "qwen3" | "embeddinggemma2";
  phaseA: ActiveParameter[];
  phaseB: ActiveParameter[];
  phaseAIdentities?: ActiveParameter[];
  phaseBIdentities?: ActiveParameter[];
  lockedIds: string[];
  excludedIds: string[];
}

export function validatePhantomAudioSettings(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Phantom audio settings are required."];
  const settings = value as Partial<PhantomAudioSettings>;
  const issues: string[] = [];
  if (!Number.isFinite(settings.durationSeconds) || Number(settings.durationSeconds) < 1 || Number(settings.durationSeconds) > 300) issues.push("Phantom duration must be from 1 to 300 seconds.");
  if (!Number.isInteger(settings.windowCount) || Number(settings.windowCount) < 1 || Number(settings.windowCount) > 30) issues.push("Phantom window count must be an integer from 1 to 30.");
  if (!Number.isFinite(settings.maxWindowSeconds) || Number(settings.maxWindowSeconds) < 1 || Number(settings.maxWindowSeconds) > 300 || Math.round(Number(settings.maxWindowSeconds) * 100) !== Number(settings.maxWindowSeconds) * 100) issues.push("Maximum phantom window length must be from 1 to 300 seconds with at most two decimal places.");
  if (!issues.length && Number(settings.durationSeconds) / Number(settings.windowCount) > Number(settings.maxWindowSeconds) + 1e-9) issues.push("The selected window count would exceed the maximum window length.");
  return issues;
}

export function makePhantomAudioWindows(settings: PhantomAudioSettings): PhantomAudioWindow[] {
  const issues = validatePhantomAudioSettings(settings);
  if (issues.length) throw new Error(`PHANTOM_SETTINGS_INVALID: ${issues.join(" ")}`);
  const duration = settings.durationSeconds;
  return Array.from({ length: settings.windowCount }, (_, index) => {
    const startSeconds = duration * index / settings.windowCount;
    const endSeconds = index === settings.windowCount - 1 ? duration : duration * (index + 1) / settings.windowCount;
    return {
      id: `phantom-window-${String(index + 1).padStart(2, "0")}`,
      index: index + 1,
      startSeconds,
      endSeconds,
      startNormalized: index / settings.windowCount,
      endNormalized: (index + 1) / settings.windowCount,
    };
  });
}

export function windowQuery(brief: string, window: PhantomAudioWindow): string {
  return [
    brief.trim(),
    `Phantom timeline window ${window.index}; normalized range ${window.startNormalized.toFixed(4)}–${window.endNormalized.toFixed(4)}; time ${window.startSeconds.toFixed(2)}–${window.endSeconds.toFixed(2)} seconds.`,
  ].filter(Boolean).join("\n\n");
}

export function phantomTextCorpus(brief: string, windows: Array<{ window: PhantomAudioWindow; brief?: string; qwen: PhantomBankResult; gemma: PhantomBankResult }>): string {
  const rows = windows.map(({ window, brief, qwen, gemma }) => {
    const render = (bank: PhantomBankResult) => [...bank.phaseA, ...bank.phaseB]
      .map((parameter) => `${parameter.technical_name}: ${String(parameter.current_value ?? parameter.suggested_value ?? "")}`)
      .filter((line) => !line.endsWith(": "))
      .join("; ");
    return `[${window.startSeconds.toFixed(2)}-${window.endSeconds.toFixed(2)}s / ${window.startNormalized.toFixed(3)}-${window.endNormalized.toFixed(3)}] Brief: ${brief ?? ""}\nQwen: ${render(qwen)}\nGemma text: ${render(gemma)}`;
  });
  return [brief.trim(), ...rows].filter(Boolean).join("\n\n");
}

export function buildPhantomAudioParameterTimeline(input: {
  brief: string;
  settings: PhantomAudioSettings;
  seedParameterIds: { qwen: string[]; gemma: string[] };
  windows: Array<{ window: PhantomAudioWindow; brief?: string; retrievalQuery?: string; qwen: PhantomBankResult; gemma: PhantomBankResult }>;
  finalBanks: { qwen: ActiveParameter[]; gemma: ActiveParameter[] };
  models: { qwen: string; gemma: string };
}) {
  const issues = validatePhantomAudioSettings(input.settings);
  if (issues.length) throw new Error(`PHANTOM_SETTINGS_INVALID: ${issues.join(" ")}`);
  if (input.windows.length !== input.settings.windowCount) throw new Error("PHANTOM_WINDOW_COUNT_MISMATCH");
  const windows = makePhantomAudioWindows(input.settings);
  for (let index = 0; index < windows.length; index += 1) {
    const actual = input.windows[index];
    if (!actual || actual.window.id !== windows[index]?.id || actual.window.startSeconds !== windows[index]?.startSeconds || actual.window.endSeconds !== windows[index]?.endSeconds) throw new Error("PHANTOM_WINDOW_SEQUENCE_INVALID");
  }
  return {
    schema: PHANTOM_AUDIO_TIMELINE_SCHEMA,
    mode: "phantom_text_only",
    source: { type: "brief_only" },
    brief: input.brief,
    duration_seconds: input.settings.durationSeconds,
    settings: { ...input.settings, windowCount: input.windows.length, maxWindowSeconds: input.settings.maxWindowSeconds },
    settings_dataset: PHANTOM_AUDIO_SETTINGS_DATASET,
    seed_parameter_ids: { qwen: input.seedParameterIds.qwen, gemma_text: input.seedParameterIds.gemma },
    models: { qwen: input.models.qwen, gemma_text: input.models.gemma },
    top_k: { qwen: PHANTOM_WINDOW_TOP_K, gemma_text: PHANTOM_WINDOW_TOP_K },
    windows: input.windows.map(({ window, brief, retrievalQuery, qwen, gemma }) => ({
      ...window,
      brief: brief?.trim() || input.brief,
      ...(retrievalQuery ? { retrieval_query: retrievalQuery } : {}),
      phase_b_temporal_selector: {
        technical_name: "phantom_time_range",
        ui_element: "Range",
        normalized_range: [window.startNormalized, window.endNormalized],
        absolute_seconds: [window.startSeconds, window.endSeconds],
        selected_before_phase_b_parameters: true,
        production_catalog_entry: false,
        description: "Phantom-only temporal selector. The chronological window is selected from the configured phantom grid before Phase B parameter retrieval.",
      },
      parameter_banks: {
        qwen: { phase_a: qwen.phaseA, phase_b: qwen.phaseB, locked_ids: qwen.lockedIds, excluded_ids: qwen.excludedIds },
        gemma_text: { phase_a_awtd: gemma.phaseAIdentities ?? gemma.phaseA, phase_a_resolved: gemma.phaseA, phase_b_awtd: gemma.phaseBIdentities ?? gemma.phaseB, phase_b_resolved: gemma.phaseB, locked_ids: gemma.lockedIds, excluded_ids: gemma.excludedIds },
      },
    })),
    final_parameter_banks: { qwen: input.finalBanks.qwen, gemma_text: input.finalBanks.gemma },
    phase_order: ["seed", "A", "B", "final"],
    traversal: "chronological_sequential",
    rules: { qwen_gemma_banks_separate: true, no_audio_model_calls: true, phase_b_excludes_phase_a_ids: true },
  };
}
