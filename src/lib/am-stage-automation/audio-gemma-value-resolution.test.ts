import { describe, expect, it } from "vitest";
import { resolveAudioGemmaValues } from "./audio-gemma-value-resolution";

const bank = (artifactId: string, data: unknown) => ({ artifactId, data });

describe("Audio Gemma deterministic value resolution", () => {
  it("uses CLAP before Qwen and records the winning artifact provenance", () => {
    const result = resolveAudioGemmaValues(
      bank("identity", [{ technical_name: "a", ui_element: "Range", default: 1 }]),
      bank("clap", [{ technical_name: "a", current_value: 2 }]),
      bank("qwen", [{ technical_name: "a", current_value: 3 }]),
    );
    expect(result.data).toEqual([expect.objectContaining({ current_value: 2, suggested_value: 2, source: "audio_similarity", valueProvenance: { sourceArtifactId: "clap", sourceTechnicalName: "a", sourceAction: "audio.clap.resolved" } })]);
  });

  it("falls through invalid CLAP values to Qwen and never substitutes catalogue defaults", () => {
    const result = resolveAudioGemmaValues(
      bank("identity", [{ technical_name: "a", ui_element: "Range", default: 7 }, { technical_name: "b", ui_element: "Range" }]),
      bank("clap", [{ technical_name: "a", current_value: null }, { technical_name: "b", current_value: Number.NaN }]),
      bank("qwen", [{ technical_name: "a", current_value: "warm" }]),
    );
    expect(result.data).toEqual([
      expect.objectContaining({ current_value: "warm", source: "text_anchor", valueProvenance: expect.objectContaining({ sourceArtifactId: "qwen" }) }),
      expect.objectContaining({ current_value: undefined, suggested_value: undefined, selected_value: undefined, value_status: "not_attempted", source: "unselected" }),
    ]);
  });

  it("matches segmented banks by exact window and preserves input immutability", () => {
    const identity = bank("identity", { schema: "am_stage_segment_bank_v1", segments: [
      { id: "w1", startSeconds: 0, endSeconds: 4, parameters: [{ technical_name: "a", ui_element: "Range", default: 1 }] },
      { id: "w2", startSeconds: 4, endSeconds: 8, parameters: [{ technical_name: "a", ui_element: "Range", default: 1 }] },
    ] });
    const clap = bank("clap", { schema: "am_stage_segment_bank_v1", segments: [{ id: "w2", parameters: [{ technical_name: "a", current_value: 9 }] }] });
    const before = structuredClone(identity);
    const result = resolveAudioGemmaValues(identity, clap);
    expect(result.data).toMatchObject({ segments: [
      { id: "w1", parameters: [{ current_value: undefined, value_status: "not_attempted", source: "unselected" }] },
      { id: "w2", parameters: [{ current_value: 9, source: "audio_similarity", valueProvenance: { sourceArtifactId: "clap" } }] },
    ] });
    expect(identity).toEqual(before);
  });

  it("does not mix a segmented anchor bank or catalogue defaults into an unsegmented identity bank", () => {
    const result = resolveAudioGemmaValues(bank("id", [{ technical_name: "a", ui_element: "Range", default: 1 }]), undefined,
      bank("q", { schema: "am_stage_segment_bank_v1", segments: [{ id: "w1", parameters: [{ technical_name: "a", current_value: 8 }] }] }));
    expect(result.data).toEqual([expect.objectContaining({ current_value: undefined, value_status: "not_attempted", source: "unselected" })]);
  });

  it("marks Array, String and Text as domain_unavailable without default or selected values", () => {
    const result = resolveAudioGemmaValues(bank("identity", [
      { technical_name: "array_param", ui_element: "Array", default: ["x"] },
      { technical_name: "string_param", ui_element: "String", default: "x" },
      { technical_name: "text_param", ui_element: "Text", default: "x" },
    ]));
    expect(result.data).toEqual(["array_param", "string_param", "text_param"].map((technical_name) => expect.objectContaining({ technical_name, value_status: "domain_unavailable", current_value: undefined, suggested_value: undefined, selected_value: undefined, default: undefined, catalogue_default: undefined })));
  });
});
