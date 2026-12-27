import { describe, expect, it } from "vitest";
import { buildAutomationResultExports, type ExportSource } from "./result-export";
import { buildMacroExport } from "@/lib/rag-v3/macro-export";
import type { ActiveParameter } from "@/lib/rag-v3/types";

const parameter = (technical_name: string, current_value: unknown): ActiveParameter => ({
  technical_name, current_value: current_value as ActiveParameter["current_value"], default: "catalog-default",
  category: "fixture", sub_category: "fixture", ui_element: "Text", suggested_value: undefined, source: "manual",
  detail: "fixture", lyria_prompt_tags: [], semantic_keywords: [], similarity: 0.5, axes: [], retrieval_scope: "sound",
});
const fileData = (value: unknown) => {
  expect(value).toMatchObject({ schema: "automation_export_file_v1" });
  return value as { schema: "automation_export_file_v1"; fileName: string; mediaType: string; format: "txt" | "json"; content: string; sourceArtifactIds: string[] };
};
const warningData = (value: unknown) => {
  expect(value).toMatchObject({ schema: "automation_export_warning_v1" });
  return value as { schema: "automation_export_warning_v1"; message: string; sourceArtifactId: string | null; sourceActionId: string | null };
};

describe("Automation result exports", () => {
  it("writes one Short Text file per explicit flat bank and preserves false and zero", () => {
    const sources: ExportSource[] = [
      { artifactId: "artifact-q", actionId: "text.qwen.resolved", outputPort: "result", kind: "parameter-bank", bankId: "qwen", data: { parameters: [parameter("zero_value", 0), parameter("false_value", false), { technical_name: "unselected" }] } },
      { artifactId: "artifact-g", actionId: "text.gemma.awtd", outputPort: "result", kind: "parameter-bank", bankId: "gemma", data: [parameter("choice", "soft")] },
    ];

    const result = buildAutomationResultExports({ sources });
    const files = result.artifacts.filter((artifact) => artifact.data.schema === "automation_export_file_v1");

    expect(files).toHaveLength(2);
    expect(files.map((artifact) => fileData(artifact.data).fileName)).toEqual(expect.arrayContaining([
      "text-qwen-resolved-result-qwen-artifact-q.txt",
      "text-gemma-awtd-result-gemma-artifact-g.txt",
    ]));
    expect(fileData(files.find((artifact) => fileData(artifact.data).fileName.includes("artifact-q"))?.data).content).toBe("zero_value: 0\nfalse_value: false\n");
    expect(result.warningCount).toBe(1);
    expect(result.artifacts.some((artifact) => artifact.data.schema === "automation_export_warning_v1" && warningData(artifact.data).message.includes("unselected"))).toBe(true);
  });

  it("exports the final Brief as plain UTF-8 text without a wrapper", () => {
    const result = buildAutomationResultExports({ sources: [{ artifactId: "brief-1", kind: "brief", data: { text: "A quiet, spacious cue." } }] });
    expect(fileData(result.artifacts[0]?.data)).toMatchObject({ format: "txt", mediaType: "text/plain;charset=utf-8", content: "A quiet, spacious cue." });
  });

  it("uses the exact Short Text formatter output and keeps origin/step provenance in metadata", () => {
    const rows = [parameter("choice", false), parameter("level", 0)];
    const result = buildAutomationResultExports({ exactShortText: true, sources: [{
      artifactId: "artifact-user-qwen", actionId: "text.qwen.resolved", outputPort: "result", kind: "parameter-bank",
      description: { sourceStageId: "IQW-01", origin: "user-brief" }, data: rows,
    }] });
    const file = result.artifacts.find((artifact) => artifact.data.schema === "automation_export_file_v1")!;
    expect(file.data.schema).toBe("automation_export_file_v1");
    expect(file.data).toMatchObject({ fileName: "IQW-01-user-text-qwen-resolved-source-artifact-user-qwen.txt", format: "txt" });
    expect((file.data as { content: string }).content).toBe(buildMacroExport(rows, "short", []));
    expect((file as { description?: Record<string, unknown> }).description).toMatchObject({ sourceStageId: "IQW-01", origin: "user-brief" });
  });

  it("serializes the V2 Timeline minified and preserves its source artifact reference", () => {
    const timeline = {
      schema: "FLOWMUSIC_PRIORITY_TIMELINE_V2", audio: { name: "voice.wav", duration_seconds: 1 },
      sampling: { interval_seconds: 1, node_interval_seconds: 1, smoothing: "weighted_median" },
      models: { gemma: "embeddinggemma-2:740m" }, gemma_audio_registry: ["delivery"],
      timeline: [{ t: 0, gemma_audio: [[0, false]] }], dsp_graph: {},
    };
    const result = buildAutomationResultExports({ sources: [{ artifactId: "timeline-v2-id", kind: "flowmusic-timeline", data: timeline }] });
    const artifact = result.artifacts.find((item) => item.data.schema === "automation_export_file_v1")!;
    expect(artifact.data.schema).toBe("automation_export_file_v1");
    const file = fileData(artifact.data);
    expect(file.fileName).toBe("priority-timeline-v2.json");
    expect(file.content).toBe(JSON.stringify(timeline));
    expect(file.content).not.toContain("modality_trust");
    expect(file.sourceArtifactIds).toEqual(["timeline-v2-id"]);
    expect((artifact as { description?: Record<string, unknown> }).description?.serializedCodePointLength).toBe(Array.from(file.content).length);
  });

  it("exports Phantom Timeline V3 as its own automation-export JSON file", () => {
    const timeline = {
      schema: "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM", source: { type: "phantom_audio" }, brief: "Soft, distant piano",
      duration_seconds: 4, windows: [{ id: "phantom-window-01", brief: "Soft, distant piano", startSeconds: 0, endSeconds: 4, parameter_banks: { qwen: [], gemma_text: [] } }],
    };
    const result = buildAutomationResultExports({ sources: [{ artifactId: "phantom-v3-id", actionId: "flowmusic.phantom.export", kind: "flowmusic-timeline-phantom", data: timeline }] });
    expect(result.fileCount).toBe(1);
    const file = fileData(result.artifacts[0]?.data);
    expect(file.fileName).toBe("priority-timeline-v3-phantom.json");
    expect(JSON.parse(file.content)).toEqual(timeline);
    expect(file.sourceArtifactIds).toEqual(["phantom-v3-id"]);
  });

  it("rejects a Phantom JSON file above the saved copied limit while preserving full originals separately", () => {
    const longTimeline = { schema: "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM", source: { type: "phantom_audio" }, brief: "😀漢字".repeat(7_000), duration_seconds: 4, windows: [] };
    expect(() => buildAutomationResultExports({ sources: [{ kind: "flowmusic-timeline-phantom", data: longTimeline, description: { characterLimit: 18_000 } }] })).toThrow("FLOWMUSIC_PHANTOM_EXPORT_LIMIT_EXCEEDED");
    const limited = { ...longTimeline, brief: "😀漢字".repeat(5_000) };
    const result = buildAutomationResultExports({ sources: [{ kind: "flowmusic-timeline-phantom", data: limited, description: { characterLimit: 18_000, artifactRole: "immutable-full-original" } }] });
    const file = fileData(result.artifacts[0]?.data);
    expect(Array.from(file.content).length).toBeLessThanOrEqual(18_000);
    expect(JSON.parse(file.content)).toEqual(limited);
    expect((result.artifacts[0]?.description as Record<string, unknown> | undefined)?.characterLimit).toBe(18_000);
  });

  it("keeps window timing, source values, and the exact SegmentPlan artifact in Priority Timeline", () => {
    const source: ExportSource = {
      artifactId: "gemma-audio-1", actionId: "audio.gemma.awtd", kind: "parameter-bank", bankId: "gemma-audio",
      segmentRefs: [{ id: "w1", startSeconds: 1, endSeconds: 3 }],
      data: { schema: "am_stage_segment_bank_v1", segments: [{ id: "w1", parameters: [parameter("attack", 0.7)] }] },
    };
    const result = buildAutomationResultExports({
      sources: [source], segmentPlan: { artifactId: "plan-1", kind: "segment-plan", data: { windows: [{ id: "w1", startSeconds: 1, endSeconds: 3 }] } },
      audioName: "sample.wav", audioDurationSeconds: 5,
    });
    const file = fileData(result.artifacts.find((artifact) => artifact.data.schema === "automation_export_file_v1")?.data);
    const timeline = JSON.parse(file.content) as Record<string, unknown>;
    expect(file.fileName).toBe("priority-timeline.json");
    expect(file.sourceArtifactIds).toEqual(["gemma-audio-1", "plan-1"]);
    expect(timeline).toMatchObject({ schema: "FLOWMUSIC_PRIORITY_TIMELINE_V1", segmentPlanArtifactId: "plan-1", audio: { name: "sample.wav", duration_seconds: 5 } });
    expect(timeline.automation_sources).toMatchObject([{ actionId: "audio.gemma.awtd", segments: [{ id: "w1", startSeconds: 1, endSeconds: 3, parameters: [{ technical_name: "attack", current_value: 0.7, default: "catalog-default" }] }] }]);
  });

  it("does not create a fake timeline when explicit banks have no timing evidence", () => {
    expect(() => buildAutomationResultExports({
      forceTimeline: true,
      sources: [{ kind: "parameter-bank", actionId: "spec.siglip.resolved", data: { schema: "am_stage_segment_bank_v1", segments: [] } }],
    })).toThrow("PRIORITY_TIMELINE_MISSING_SEGMENT_BOUNDS");
  });

  it("reports missing values and an empty source set separately without making an empty file", () => {
    const emptyValues = buildAutomationResultExports({ sources: [{ actionId: "text.qwen.resolved", kind: "parameter-bank", data: [parameter("not_selected", null)] }] });
    expect(emptyValues.fileCount).toBe(0);
    expect(warningData(emptyValues.artifacts[0]?.data).message).toContain("SHORT_TEXT_NO_SELECTED_VALUES");
    const noSources = buildAutomationResultExports({ sources: [] });
    expect(noSources.fileCount).toBe(0);
    expect(warningData(noSources.artifacts[0]?.data).message).toContain("EXPORT_NO_BOUND_RESULTS");
  });

  it("extracts explicit Stage-2 server stage2_hits into clean Short Text with diagnostics outside the file", () => {
    const result = buildAutomationResultExports({ sources: [{
      artifactId: "server-stage2-artifact", actionId: "stage2.server", kind: "parameter-bank", bankId: "server-stage2",
      data: { stage2_hits: [{ ...parameter("vibrato_rate_hz", 10.5), ui_element: "Range" }, { ...parameter("phase_mode", "free"), ui_element: "Select" }], stage2_meta: { count: 2 } },
    }] });
    const fileArtifact = result.artifacts.find((artifact) => artifact.data.schema === "automation_export_file_v1")!;
    expect(fileData(fileArtifact.data).content).toContain("vibrato_rate_hz: 10.5");
    expect(fileData(fileArtifact.data).content).toContain("phase_mode: free");
    expect(fileData(fileArtifact.data).content).not.toContain("stage2_meta");
    expect(fileData(fileArtifact.data).content).not.toContain("SHORT_TEXT");
    expect(fileArtifact.description).toMatchObject({ parameterValueDiagnostics: { family: "stage2.server", totalParameters: 2, withExplicitCurrentValue: 2 } });
    expect(result.warningCount).toBe(0);
  });

  it("omits domain_unavailable rows without a default or diagnostics embedded in clean text", () => {
    const row = { technical_name: "array_tags", ui_element: "Array", value_status: "domain_unavailable", default: ["catalogue"] } as unknown as ActiveParameter;
    const result = buildAutomationResultExports({ sources: [{ actionId: "text.qwen.resolved", kind: "parameter-bank", bankId: "qwen", data: [row] }] });
    expect(result.fileCount).toBe(0);
    expect(result.artifacts[0]?.validity).toBe("valid");
    expect(result.artifacts[0]?.description).toMatchObject({ parameterValueDiagnostics: { withoutValueByReason: { domain_unavailable: { count: 1, parameterIds: ["array_tags"] } }, missingRequiredValueCount: 0 } });
    expect(JSON.stringify(result.artifacts)).not.toContain("catalogue");
  });
});
