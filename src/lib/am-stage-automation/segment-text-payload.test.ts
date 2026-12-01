import { describe, expect, it } from "vitest";
import type { ParamToTextSnapshot } from "@/lib/param-to-text";
import { compactSegmentTextSnapshot, splitSegmentTextSnapshot } from "./segment-text-payload";

function snapshot(text: string): ParamToTextSnapshot {
  return {
    schema: "param_to_text_snapshot_v1", generated_at: "2026-11-19T00:00:00.000Z", audio_name: "private-audio-name", audio_duration_seconds: 90,
    sampled_points: 1, analysis_coverage_seconds: 15, analysis_coverage_ratio: 1, analysis_range_seconds: { start: 0, duration: 15 },
    options: { parameter_limit: 40, modalities: ["clap"], excluded_text: [], domain_layers: ["private"] },
    tags_only: ["dark"], parameters: [{ technical_name: "range_gain", prevalence: 1, sample_prevalence: 1, occurrence_seconds: 15,
      mean_similarity: 0.8, similarity_min: 0.8, similarity_max: 0.8, contribution_score: 0.8, intensity: "at default", normalized_position: 0.5,
      value_min: 5.2, value_max: 5.2, value_mean: 5.2, value_last: 5.2, default_value: 5.2, unit: "dB", lower_value_behavior: "lower text", higher_value_behavior: "higher text",
      value_distribution: [{ value: 5.2, share: 1 }], tags: ["dark"], keywords: ["soft"], description_fragments: [text],
      evidence: [{ time_seconds: 2, support_seconds: 15, modality: "clap", similarity: 0.8, value: 5.2 }] }],
    ranked_fragments: [], pinned_fragment_ids: [], excluded_fragment_ids: [],
  };
}

describe("compact per-segment LLM evidence", () => {
  it("keeps segment timing, typed retrieval evidence, and content while omitting technical metadata and catalog defaults", () => {
    const compact = compactSegmentTextSnapshot(snapshot("Soft attack"), { id: "segment-1", startSeconds: 3, endSeconds: 18 });
    expect(compact).toMatchObject({ schema: "am_stage_segment_llm_evidence_v1", segment: { id: "segment-1", startSeconds: 3, endSeconds: 18 }, text_only_tags: ["dark"], parameters: [{ technical_name: "range_gain", unit: "dB", recorded_values: [{ value: 5.2, modality: "clap" }], descriptions: ["Soft attack"] }] });
    const serialized = JSON.stringify(compact);
    expect(serialized).not.toContain("default_value");
    expect(serialized).not.toContain("audio_name");
    expect(serialized).not.toContain("domain_layers");
    expect(serialized).not.toContain("at default");
  });

  it("splits oversized evidence without dropping typed values or text", () => {
    const longText = Array.from({ length: 18 }, (_, index) => `Fragment ${index + 1}: resonant texture and changing dynamics.`).join(" ");
    const compact = compactSegmentTextSnapshot(snapshot(longText), { id: "segment-2", startSeconds: 20, endSeconds: 35 });
    const parts = splitSegmentTextSnapshot(compact, 1_000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((part) => part.parameters.map((parameter) => parameter.recorded_values)).flat(2)).toEqual([{ value: 5.2, modality: "clap", time_seconds: 2, support_seconds: 15, similarity: 0.8 }]);
    expect(parts.map((part) => part.parameters.flatMap((parameter) => parameter.descriptions).join("")).join("")).toBe(longText);
    expect(parts.flatMap((part) => part.text_only_tags ?? [])).toEqual(["dark"]);
    expect(parts.map((part) => part.contentPart)).toEqual(parts.map((_, index) => ({ index: index + 1, total: parts.length })));
  });

  it("reserves space for the content-part envelope when packing tags", () => {
    const compact = compactSegmentTextSnapshot(snapshot("short"), { id: "segment-3", startSeconds: 0, endSeconds: 15 });
    const tags = Array.from({ length: 100 }, (_, index) => `tag-${String(index).padStart(3, "0")}-${"x".repeat(30)}`);
    compact.parameters = [];
    compact.text_only_tags = tags;

    const parts = splitSegmentTextSnapshot(compact, 1_000);

    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => JSON.stringify(part).length <= 1_000)).toBe(true);
    expect(parts.flatMap((part) => part.text_only_tags ?? [])).toEqual(tags);
  });

  it("budgets JSON-escaped parameter text instead of raw characters", () => {
    const compact = compactSegmentTextSnapshot(snapshot("short"), { id: "segment-4", startSeconds: 0, endSeconds: 15 });
    const escapedText = "\u0001".repeat(240);
    compact.parameters[0].descriptions = [escapedText];

    const parts = splitSegmentTextSnapshot(compact, 1_000);

    expect(parts.every((part) => JSON.stringify(part).length <= 1_000)).toBe(true);
    expect(parts.map((part) => part.parameters.flatMap((parameter) => parameter.descriptions).join("")).join("")).toBe(escapedText);
  });

  it("budgets JSON-escaped segment tags instead of raw characters", () => {
    const compact = compactSegmentTextSnapshot(snapshot("short"), { id: "segment-5", startSeconds: 0, endSeconds: 15 });
    const escapedTag = "\u0001".repeat(240);
    compact.parameters = [];
    compact.text_only_tags = [escapedTag];

    const parts = splitSegmentTextSnapshot(compact, 1_000);

    expect(parts.every((part) => JSON.stringify(part).length <= 1_000)).toBe(true);
    expect(parts.flatMap((part) => part.text_only_tags ?? []).join("")).toBe(escapedTag);
  });
});
