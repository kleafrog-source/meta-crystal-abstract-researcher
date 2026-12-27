import { describe, expect, it } from "vitest";
import { countPhantomTimelineCodePoints, FLOWMUSIC_PHANTOM_CHARACTER_LIMIT, limitFlowmusicPhantomTimelineV3 } from "./flowmusic-timeline-phantom-v3";

const base = (count: number) => ({
  schema: "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM",
  source: { type: "phantom_audio" }, brief: "A broad source Brief", duration_seconds: 4,
  models: { qwen: "qwen3-embedding:0.6b", gemma_text: "embeddinggemma-2:740m" },
  phantom: { durationSeconds: 4, windowCount: 2, maxWindowSeconds: 2, normalized_range: [0, 1], traversal: "chronological_sequential" },
  windows: Array.from({ length: 2 }, (_, index) => ({
    id: `phantom-window-0${index + 1}`, index: index + 1, startSeconds: index * 2, endSeconds: (index + 1) * 2,
    start_normalized: index / 2, end_normalized: (index + 1) / 2, brief: `Window ${index + 1} brief`, retrieval_query: `Query ${index + 1}`,
    parameter_banks: {
      qwen: Array.from({ length: count }, (_, parameter) => ({ technical_name: `qwen_parameter_${parameter}`, current_value: parameter, similarity: parameter / count, description: "q".repeat(180) })),
      gemma_text: Array.from({ length: count }, (_, parameter) => ({ technical_name: `gemma_parameter_${parameter}`, current_value: parameter, similarity: parameter / count, description: "g".repeat(180) })),
    },
  })),
});

describe("phantom FlowMusic V3 serializer and character limiter", () => {
  it("keeps V3 Phantom schema and uses indexed V2-style bank pairs", () => {
    const result = limitFlowmusicPhantomTimelineV3({ data: base(1) });
    expect(result.data.schema).toBe("FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM");
    expect(result.data.source).toEqual({ type: "phantom_audio" });
    expect(result.data.registries).toEqual({ qwen: ["qwen_parameter_0"], gemma_text: ["gemma_parameter_0"] });
    expect((result.data.windows as Array<Record<string, unknown>>)[0]).toMatchObject({ parameter_banks: { qwen: [[0, 0]], gemma_text: [[0, 0]] } });
    expect(result.finalLength).toBe(countPhantomTimelineCodePoints(JSON.stringify(result.data)));
    expect(result.finalLength).toBeLessThanOrEqual(FLOWMUSIC_PHANTOM_CHARACTER_LIMIT);
  });

  it("prunes low-similarity Qwen values before Gemma while proving the 32k bound", () => {
    const result = limitFlowmusicPhantomTimelineV3({ data: base(110), limit: 6000 });
    expect(result.finalLength).toBeLessThanOrEqual(6000);
    expect(result.diagnostics.minimalityVerified).toBe(true);
    expect(result.diagnostics.removedCount).toBeGreaterThan(0);
    expect(result.diagnostics.removedParameters.every((item) => item.family === "qwen")).toBe(true);
    expect(countPhantomTimelineCodePoints(JSON.stringify(result.data))).toBe(result.finalLength);
  });

  it("rejects over-limit static content instead of truncating JSON", () => {
    const data = { ...base(0), brief: "static".repeat(7000) };
    expect(() => limitFlowmusicPhantomTimelineV3({ data, limit: 32000 })).toThrow("FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_EXCEEDED");
  });

  it("enforces 20,000 and a smaller copied limit on the same Unicode timeline", () => {
    const data = base(130);
    data.brief = "😀🎛️漢字".repeat(800);
    const builtin = limitFlowmusicPhantomTimelineV3({ data, limit: 20_000 });
    const userCopy = limitFlowmusicPhantomTimelineV3({ data, limit: 18_000 });
    expect(builtin.finalLength).toBeLessThanOrEqual(20_000);
    expect(userCopy.finalLength).toBeLessThanOrEqual(18_000);
    expect(userCopy.finalLength).toBe(countPhantomTimelineCodePoints(JSON.stringify(userCopy.data)));
    expect(() => limitFlowmusicPhantomTimelineV3({ data, limit: 18_000.5 })).toThrow("FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_INVALID");
    expect(countPhantomTimelineCodePoints("😀" )).toBe(1);
  });
});
