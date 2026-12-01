import { GEMMA_AUDIO_SAFE_CHUNK_SECONDS } from "./gemma-audio-contract";

/** Shared request defaults for the direct Stage search and Automation adapter. */
export const GEMMA_AUDIO_DEFAULT_SETTINGS = Object.freeze({
  topK: 50,
  chunkSeconds: GEMMA_AUDIO_SAFE_CHUNK_SECONDS,
  overlapSeconds: 0,
});

export interface GemmaAudioSettings {
  topK: number;
  chunkSeconds: number;
  overlapSeconds: number;
}

export type GemmaAudioSettingSource = "run_override" | "scenario" | "shared_default";

export function resolveGemmaAudioSettings(input: {
  runOverride?: Partial<GemmaAudioSettings>;
  scenarioRequested?: Partial<GemmaAudioSettings>;
  scenarioEffective?: Partial<GemmaAudioSettings>;
  scenarioDefaultTopK?: number;
}): { settings: GemmaAudioSettings; source: Record<keyof GemmaAudioSettings, GemmaAudioSettingSource> } {
  const resolve = (key: keyof GemmaAudioSettings, sharedDefault: number) => {
    const runValue = input.runOverride?.[key];
    if (typeof runValue === "number" && Number.isFinite(runValue)) return { value: runValue, source: "run_override" as const };
    const scenarioValue = input.scenarioRequested?.[key] ?? input.scenarioEffective?.[key];
    if (typeof scenarioValue === "number" && Number.isFinite(scenarioValue)) return { value: scenarioValue, source: "scenario" as const };
    if (key === "topK" && typeof input.scenarioDefaultTopK === "number" && Number.isFinite(input.scenarioDefaultTopK)) {
      return { value: input.scenarioDefaultTopK, source: "scenario" as const };
    }
    return { value: sharedDefault, source: "shared_default" as const };
  };
  const topK = resolve("topK", input.scenarioDefaultTopK ?? GEMMA_AUDIO_DEFAULT_SETTINGS.topK);
  const chunkSeconds = resolve("chunkSeconds", GEMMA_AUDIO_DEFAULT_SETTINGS.chunkSeconds);
  const overlapSeconds = resolve("overlapSeconds", GEMMA_AUDIO_DEFAULT_SETTINGS.overlapSeconds);
  return {
    settings: { topK: topK.value, chunkSeconds: chunkSeconds.value, overlapSeconds: overlapSeconds.value },
    source: { topK: topK.source, chunkSeconds: chunkSeconds.source, overlapSeconds: overlapSeconds.source },
  };
}

export function validateGemmaAudioSettings(settings: GemmaAudioSettings): string | null {
  if (!Number.isInteger(settings.topK) || settings.topK < 1 || settings.topK > 100) {
    return "Top-K must be an integer from 1 to 100.";
  }
  if (!Number.isFinite(settings.chunkSeconds) || settings.chunkSeconds < 1 || settings.chunkSeconds > GEMMA_AUDIO_SAFE_CHUNK_SECONDS) {
    return "chunk_seconds must be between 1 and 20 seconds.";
  }
  if (!Number.isFinite(settings.overlapSeconds) || settings.overlapSeconds < 0 || settings.overlapSeconds > 2 || settings.overlapSeconds >= settings.chunkSeconds) {
    return "overlap_seconds must be between 0 and 2 seconds and shorter than chunk_seconds.";
  }
  return null;
}
