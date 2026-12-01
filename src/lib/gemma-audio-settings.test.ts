import { describe, expect, it } from "vitest";
import { GEMMA_AUDIO_DEFAULT_SETTINGS, validateGemmaAudioSettings } from "./gemma-audio-settings";

describe("shared Gemma audio settings", () => {
  it("uses the established Automation Top-K and safe Stage window defaults", () => {
    expect(GEMMA_AUDIO_DEFAULT_SETTINGS).toEqual({ topK: 50, chunkSeconds: 20, overlapSeconds: 0 });
  });

  it("accepts a valid non-overlapping or overlapping window configuration", () => {
    expect(validateGemmaAudioSettings({ topK: 50, chunkSeconds: 20, overlapSeconds: 0 })).toBeNull();
    expect(validateGemmaAudioSettings({ topK: 8, chunkSeconds: 4, overlapSeconds: 1.5 })).toBeNull();
  });

  it("rejects overlap that consumes the whole chunk", () => {
    expect(validateGemmaAudioSettings({ topK: 50, chunkSeconds: 2, overlapSeconds: 2 })).toContain("shorter than");
  });

  it("rejects out-of-contract Top-K and chunk values before a provider request", () => {
    expect(validateGemmaAudioSettings({ topK: 101, chunkSeconds: 20, overlapSeconds: 0 })).toContain("Top-K");
    expect(validateGemmaAudioSettings({ topK: 50, chunkSeconds: 21, overlapSeconds: 0 })).toContain("chunk_seconds");
  });
});
