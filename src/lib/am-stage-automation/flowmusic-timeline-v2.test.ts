import { describe, expect, it } from "vitest";
import {
  buildAutomationFlowmusicTimelineV2,
  countTimelineCodePoints,
  limitFlowmusicTimelineV2,
  removeFlowmusicParameterIds,
  validateFlowmusicTimelineV2,
  type FlowmusicV2SelectionParameter,
} from "./flowmusic-timeline-v2";

const parameter = (technical_name: string, current_value: unknown, similarity = 0.8) => ({ technical_name, current_value, similarity });
const plan = { artifactId: "plan-x", kind: "segment-plan", actionId: "audio.segment", validity: "valid", data: { windows: [
  { id: "w1", startSeconds: 0.001, endSeconds: 0.501 },
  { id: "w2", startSeconds: 0.506, endSeconds: 1.006 },
] } };
const segmentBank = (actionId: string, id: string, rows: Array<Array<Record<string, unknown>>>, validity = "valid") => ({
  artifactId: id, actionId, kind: "parameter-bank", validity,
  data: { schema: "am_stage_segment_bank_v1", segments: rows.map((parameters, index) => ({ id: `w${index + 1}`, parameters })) },
});
const flatBank = (actionId: string, id: string, rows: Array<Record<string, unknown>>) => ({ artifactId: id, actionId, kind: "parameter-bank", validity: "valid", data: rows });
const modelIds = { clap: "clap-from-config", siglip: "siglip-from-config", qwen: "qwen3-embedding:0.6b", gemma: "embeddinggemma-2:740m" };

function candidate() {
  return buildAutomationFlowmusicTimelineV2({
    plan,
    banks: [
      segmentBank("audio.clap.resolved", "clap-x", [[parameter("clap_id", 0.1, 0.3)], [parameter("clap_id", 0.2, 0.5)]]),
      segmentBank("spec.siglip.resolved", "siglip-x", [[parameter("siglip_id", 0.4, 0.2)], [parameter("siglip_id", 0.5, 0.4)]]),
      segmentBank("audio.gemma.awtd", "gemma-audio-awtd", [[parameter("audio_id", false, 0.9)], [parameter("audio_id", 0, 0.7)]]),
      segmentBank("audio.gemma.resolved", "gemma-audio-resolved", [[parameter("audio_id", true, 0.95)], [parameter("audio_id", 2, 0.8)]]),
      flatBank("text.qwen.resolved", "qwen-x", [parameter("qwen_id", "Q", 0.6)]),
      flatBank("text.gemma.awtd", "gemma-text-awtd", [parameter("text_id", "A", 0.7)]),
      flatBank("text.gemma.resolved", "gemma-text-resolved", [parameter("text_id", "R", 0.75)]),
    ],
    audioName: "fixture.wav", audioDurationSeconds: 2, modelIds, settings: {},
  });
}

describe("FLOWMUSIC_PRIORITY_TIMELINE_V2", () => {
  it("builds a schema-valid compact V2 while retaining source provenance outside timeline data", () => {
    const result = candidate();
    expect(validateFlowmusicTimelineV2(result.data)).toEqual([]);
    expect(result.data.schema).toBe("FLOWMUSIC_PRIORITY_TIMELINE_V2");
    expect(result.data.sampling).toMatchObject({ interval_seconds: 0.51, node_interval_seconds: 0.51 });
    expect((result.data.timeline as Array<Record<string, unknown>>).map((point) => point.t)).toEqual([0, 0.51]);
    expect(result.data).not.toHaveProperty("modality_trust");
    expect(result.data).not.toHaveProperty("validation");
    expect(result.data).not.toHaveProperty("sourcePlan");
    expect(result.data).not.toHaveProperty("sourceBanks");
    expect(result.data.models).toEqual(modelIds);
    expect(result.data.gemma_audio_registry).toEqual(["audio_id"]);
    expect((result.data.timeline as Array<Record<string, unknown>>)[0]?.gemma_audio).toEqual([[0, true]]);
    expect(result.data.qwen_registry).toEqual(["qwen_id"]);
    expect(result.data.gemma_text_registry).toEqual(["text_id"]);
    expect(result.data.global).toEqual({ qwen: [[0, "Q"]], gemma_text: [[0, "R"]] });
    expect(JSON.stringify(result.data)).not.toContain("similarity");
    expect(result.description.sourcePlanArtifactId).toBe("plan-x");
    expect(result.description.sourceBankArtifactIds).toHaveLength(7);
    expect(result.description.schemaValidation).toMatchObject({ ok: true, schema: "FLOWMUSIC_PRIORITY_TIMELINE_V2" });
  });

  it("rejects time points that collide after rounding instead of merging windows", () => {
    const badPlan = { ...plan, data: { windows: [
      { id: "w1", startSeconds: 0.001, endSeconds: 0.2 },
      { id: "w2", startSeconds: 0.004, endSeconds: 0.2 },
    ] } };
    expect(() => buildAutomationFlowmusicTimelineV2({ plan: badPlan, banks: [
      segmentBank("audio.clap.resolved", "clap-x", [[parameter("a", 1)], [parameter("a", 2)]]),
    ], audioDurationSeconds: 1, modelIds, settings: {} })).toThrow("FLOWMUSIC_TIME_ROUNDING_COLLISION");
  });

  it("uses explicit same-family duplicate selection and keeps false/zero global values", () => {
    const result = buildAutomationFlowmusicTimelineV2({
      plan,
      banks: [
        segmentBank("audio.clap.resolved", "clap-x", [[parameter("clap_id", 1)], [parameter("clap_id", 1)]]),
        flatBank("text.gemma.awtd", "ga", [parameter("false_id", false, 0.2), parameter("zero_id", 0, 0.3), parameter("dup", "awtd", 0.4)]),
        flatBank("text.gemma.resolved", "gr", [parameter("dup", "resolved", 0.9)]),
      ], audioDurationSeconds: 2, modelIds, settings: {},
    });
    expect(result.data.gemma_text_registry).toEqual(["dup", "false_id", "zero_id"]);
    expect((result.data.global as Record<string, unknown>).gemma_text).toEqual([[0, "resolved"], [1, false], [2, 0]]);
    expect(result.description.duplicatePolicy).toContain("highest finite similarity");
  });

  it("prefers resolved over AWTD for equal-similarity Gemma duplicates", () => {
    const result = buildAutomationFlowmusicTimelineV2({
      plan,
      banks: [
        segmentBank("audio.gemma.awtd", "audio-awtd", [[parameter("audio_tie", "awtd", 0.7)], [parameter("audio_tie", "awtd", 0.7)]]),
        segmentBank("audio.gemma.resolved", "audio-resolved", [[parameter("audio_tie", "resolved", 0.7)], [parameter("audio_tie", "resolved", 0.7)]]),
        flatBank("text.gemma.awtd", "text-awtd", [parameter("text_tie", "awtd", 0.7)]),
        flatBank("text.gemma.resolved", "text-resolved", [parameter("text_tie", "resolved", 0.7)]),
      ], audioDurationSeconds: 2, modelIds, settings: {},
    });
    expect((result.data.timeline as Array<Record<string, unknown>>)[0]?.gemma_audio).toEqual([[0, "resolved"]]);
    expect((result.data.global as Record<string, unknown>).gemma_text).toEqual([[0, "resolved"]]);
  });

  it("omits no-value rows from timeline maps and records per-family diagnostics", () => {
    const result = buildAutomationFlowmusicTimelineV2({
      plan,
      banks: [segmentBank("audio.clap.resolved", "clap-x", [
        [{ technical_name: "selected", current_value: 0.2 }, { technical_name: "array_unavailable", ui_element: "Array", value_status: "domain_unavailable", default: ["never"] }],
        [{ technical_name: "selected", current_value: 0.3 }, { technical_name: "range_uncertain", ui_element: "Range", value_status: "selection_uncertain", default: 0.4 }],
      ])], audioDurationSeconds: 2, modelIds, settings: {},
    });
    expect(result.description.omittedValueDiagnostics).toMatchObject({ total: 2, byFamily: { clap: { count: 2, byReason: { domain_unavailable: 1, selection_uncertain: 1 }, parameterIds: ["array_unavailable", "range_uncertain"] } } });
    expect(JSON.stringify(result.data)).not.toContain("array_unavailable");
    expect(JSON.stringify(result.data)).not.toContain("range_uncertain");
    expect(result.data.clap_registry).toEqual(["selected"]);
  });

  it("counts Unicode code points in the exact minified JSON string", () => {
    expect(countTimelineCodePoints({ message: "🎵" })).toBe(Array.from('{"message":"🎵"}').length);
  });

  it("does not export local filesystem paths as model identifiers", () => {
    const result = buildAutomationFlowmusicTimelineV2({
      plan,
      banks: [segmentBank("spec.siglip.resolved", "siglip-x", [[parameter("siglip_id", 1)], [parameter("siglip_id", 2)]])],
      audioDurationSeconds: 2, modelIds: { ...modelIds, siglip: "D:/hfmodels/siglip2-base-patch16-224" }, settings: {},
    });
    expect(result.data.models ?? {}).not.toHaveProperty("siglip");
    expect(JSON.stringify(result.data)).not.toContain("D:/hfmodels");
  });

  it("prunes in the prescribed source order, preserves the original and proves k minimal", () => {
    const full = buildAutomationFlowmusicTimelineV2({ plan, banks: [
      segmentBank("audio.clap.resolved", "clap-x", [[parameter("clap_id", "C".repeat(1000), 0.3)], [parameter("clap_id", "C".repeat(1000), 0.5)]]),
      segmentBank("spec.siglip.resolved", "siglip-x", [[parameter("siglip_id", "S".repeat(1000), 0.2)], [parameter("siglip_id", "S".repeat(1000), 0.4)]]),
      segmentBank("audio.gemma.resolved", "audio-x", [[parameter("audio_id", "A".repeat(1000), 0.9)], [parameter("audio_id", "A".repeat(1000), 0.8)]]),
      flatBank("text.qwen.resolved", "qwen-x", [parameter("qwen_id", "Q".repeat(1000), 0.6)]),
      flatBank("text.gemma.resolved", "gemma-x", [parameter("text_id", "G".repeat(1000), 0.7)]),
    ], audioDurationSeconds: 2, modelIds, settings: {} });
    const fitLimit = countTimelineCodePoints(JSON.stringify({ ...full.data, siglip_registry: [], clap_registry: [], qwen_registry: [], gemma_text_registry: [], gemma_audio_registry: [], timeline: [], global: {} }));
    const limit = fitLimit + 100;
    const result = limitFlowmusicTimelineV2({ data: full.data, description: full.description, limit });
    expect(result.originalData).toEqual(full.data);
    expect(result.finalLength).toBeLessThanOrEqual(limit);
    expect(result.kMinusOneLength).toBeGreaterThan(limit);
    expect(result.diagnostics.minimalityVerified).toBe(true);
    expect(result.removedParameters.map((item) => item.parameterId)).toEqual(expect.arrayContaining(["siglip_id", "clap_id", "qwen_id", "text_id", "audio_id"]));
    expect(result.removedParameters.map((item) => item.sourceFamily)).toEqual(["siglip", "clap", "qwen", "gemma_text", "gemma_audio"]);
    expect(validateFlowmusicTimelineV2(result.data)).toEqual([]);
  });

  it("fails with a concrete diagnostic when trimming is required but similarity is absent", () => {
    const full = buildAutomationFlowmusicTimelineV2({ plan, banks: [segmentBank("audio.clap.resolved", "clap-x", [[{ technical_name: "no_score", current_value: "x" }], [{ technical_name: "no_score", current_value: "y" }]])], audioDurationSeconds: 2, modelIds, settings: {} });
    expect(() => limitFlowmusicTimelineV2({ data: full.data, description: full.description, limit: 10 })).toThrow("FLOWMUSIC_SIMILARITY_MISSING");
  });

  it("removes parameter references from every family, window, registry, graph and event", () => {
    const full = candidate();
    const removedAll = removeFlowmusicParameterIds(full.data, new Set(["audio_id"]));
    expect(validateFlowmusicTimelineV2(removedAll)).toEqual([]);
    expect(Object.values(removedAll).flatMap((value) => Array.isArray(value) ? value : [])).not.toContain("audio_id");
    expect(removedAll.dsp_graph).not.toHaveProperty("audio_id");
    expect((removedAll.events as Array<Record<string, unknown>> | undefined ?? []).every((event) => event.parameter !== "audio_id")).toBe(true);
  });
});
