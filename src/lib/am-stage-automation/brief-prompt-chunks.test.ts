import { describe, expect, it } from "vitest";
import { packBriefPromptChunks } from "./brief-prompt-chunks";
import type { SelectedSegmentBriefInput } from "./combine-segment-texts";

const row = (id: string, text: string): SelectedSegmentBriefInput => ({
  id, startSeconds: Number(id.slice(1)) * 10, endSeconds: Number(id.slice(1)) * 10 + 10,
  sources: { reverseQuery: text, reverseQueryLanguage: "en", status: { reverseQuery: "available", interpretation: "unavailable", textFeatures: "unavailable", gapDescriptions: "unavailable" } },
});

describe("brief prompt chunking", () => {
  it("packs ordered fragments without dropping content and includes a track draft once", () => {
    const segments = [row("s1", "a".repeat(250)), row("s2", "b".repeat(250)), row("s3", "c".repeat(250))];
    const chunks = packBriefPromptChunks({ segments, maximumPromptCharacters: 1_400, trackDraft: { sessionId: "session", language: "en", text: "draft", snapshotUpdatedAt: "2026-11-19" } });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.flatMap((chunk) => chunk.segments.map((segment) => segment.id))).toEqual(["s1", "s2", "s3"]);
    expect(chunks.every((chunk) => chunk.prompt.length <= 1_400)).toBe(true);
    expect(chunks.filter((chunk) => chunk.trackDraft)).toHaveLength(1);
    expect(chunks[0].prompt).toContain("draft");
    expect(chunks.slice(1).some((chunk) => chunk.prompt.includes("draft"))).toBe(false);
  });

  it("refuses one fragment that cannot fit rather than truncating it", () => {
    expect(() => packBriefPromptChunks({ segments: [row("s1", "x".repeat(2_000))], maximumPromptCharacters: 500 })).toThrow("source text was not truncated");
  });
});
