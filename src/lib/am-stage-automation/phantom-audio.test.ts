import { describe, expect, it } from "vitest";
import { buildPhantomAudioParameterTimeline, makePhantomAudioWindows, validatePhantomAudioSettings } from "./phantom-audio";
import { buildFlowmusicPriorityTimelineV3, buildFlowmusicPriorityTimelineV3Phantom, validateFlowmusicPriorityTimelineV3 } from "./flowmusic-timeline-v3";

describe("phantom audio time grid", () => {
  it("creates a normalized, chronological grid without an audio asset", () => {
    const settings = { durationSeconds: 60, windowCount: 4, maxWindowSeconds: 20 };
    const windows = makePhantomAudioWindows(settings);
    expect(windows.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds])).toEqual([[0, 15], [15, 30], [30, 45], [45, 60]]);
    expect(windows.map(({ startNormalized, endNormalized }) => [startNormalized, endNormalized])).toEqual([[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]]);
  });

  it("rejects invalid counts, durations, precision, and overlong windows", () => {
    expect(validatePhantomAudioSettings({ durationSeconds: 0, windowCount: 2, maxWindowSeconds: 10 })).not.toEqual([]);
    expect(validatePhantomAudioSettings({ durationSeconds: 60, windowCount: 31, maxWindowSeconds: 10 })).not.toEqual([]);
    expect(validatePhantomAudioSettings({ durationSeconds: 60, windowCount: 2, maxWindowSeconds: 12.345 })).not.toEqual([]);
    expect(validatePhantomAudioSettings({ durationSeconds: 60, windowCount: 2, maxWindowSeconds: 20 })).not.toEqual([]);
  });

  it("preserves separate text banks and emits a phantom V3 export", () => {
    const settings = { durationSeconds: 2, windowCount: 2, maxWindowSeconds: 1 };
    const windows = makePhantomAudioWindows(settings);
    const bank = { model: "qwen3" as const, phaseA: [], phaseB: [], lockedIds: [], excludedIds: [] };
    const result = buildPhantomAudioParameterTimeline({ brief: "soft piano", settings, seedParameterIds: { qwen: [], gemma: [] }, windows: windows.map((window) => ({ window, retrievalQuery: `soft piano · ${window.id}`, qwen: bank, gemma: { ...bank, model: "embeddinggemma2" as const } })), finalBanks: { qwen: [], gemma: [] }, models: { qwen: "qwen3-embedding:0.6b", gemma: "embeddinggemma-2:740m" } });
    expect(result.source).toEqual({ type: "brief_only" });
    const exportData = buildFlowmusicPriorityTimelineV3Phantom({ brief: "soft piano", settings, models: result.models, windows: result.windows.map((window) => ({ id: window.id, startSeconds: window.startSeconds, endSeconds: window.endSeconds, brief: String(window.brief), retrievalQuery: String(window.retrieval_query), qwen: [], gemmaText: [] })) });
    expect(exportData.schema).toBe("FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM");
    expect(exportData.source).toEqual({ type: "phantom_audio" });
    expect(exportData.windows).toMatchObject([{ brief: "soft piano", retrieval_query: "soft piano · phantom-window-01" }, { brief: "soft piano", retrieval_query: "soft piano · phantom-window-02" }]);
    expect(validateFlowmusicPriorityTimelineV3(exportData)).toEqual([]);
  });

  it("allows waveform-related parameter names and descriptions but rejects audio payload fields", () => {
    const settings = { durationSeconds: 2, windowCount: 2, maxWindowSeconds: 1 };
    const windows = makePhantomAudioWindows(settings);
    const phantom = buildFlowmusicPriorityTimelineV3Phantom({ brief: "ring modulation", settings, models: { qwen: "qwen3-embedding:0.6b", gemma_text: "embeddinggemma-2:740m" }, windows: windows.map((window) => ({ id: window.id, startSeconds: window.startSeconds, endSeconds: window.endSeconds, qwen: [{ technical_name: "carrier_waveform_select", description: "Choose a waveform shape." }], gemmaText: [] })) });
    expect(validateFlowmusicPriorityTimelineV3(phantom)).toEqual([]);
    expect(validateFlowmusicPriorityTimelineV3({ ...phantom, waveformData: [0, 1] })).toContain("Phantom export must not contain audio asset paths or waveform data.");
    expect(validateFlowmusicPriorityTimelineV3({ ...phantom, source: { type: "phantom_audio", audioAsset: null } })).toContain("Phantom V3 must be explicitly phantom and contain no audio asset.");
    const ordinary = buildFlowmusicPriorityTimelineV3({ durationSeconds: 2, brief: "real audio", models: {}, windows: [{ id: "audio-window-01", startSeconds: 0, endSeconds: 2, qwen: [], gemmaText: [] }] });
    expect(ordinary.source).toEqual({ type: "audio", audioAsset: null });
    expect(validateFlowmusicPriorityTimelineV3(ordinary)).toEqual([]);
  });
});
