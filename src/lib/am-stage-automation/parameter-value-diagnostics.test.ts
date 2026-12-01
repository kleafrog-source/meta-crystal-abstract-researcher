import { describe, expect, it } from "vitest";
import { extractParameterValueRows, parameterValueArtifactValidity, stripUnavailableParameterDefaults, summarizeParameterValues } from "./parameter-value-diagnostics";

describe("parameter value diagnostics", () => {
  it("treats domain_unavailable as an allowed omission while retaining identity", () => {
    const rows = [
      { technical_name: "array_tags", ui_element: "Array", value_status: "domain_unavailable", default: ["catalogue"] },
      { technical_name: "string_label", ui_element: "String", value_status: "domain_unavailable", default: "catalogue" },
      { technical_name: "text_note", ui_element: "Text", value_status: "domain_unavailable" },
    ];
    expect(parameterValueArtifactValidity(rows)).toBe("valid");
    expect(summarizeParameterValues(rows, "fixture")).toMatchObject({ totalParameters: 3, withExplicitCurrentValue: 0, missingRequiredValueCount: 0, withoutValueByReason: { domain_unavailable: { count: 3, parameterIds: ["array_tags", "string_label", "text_note"] } } });
  });

  it("marks selectable values missing for uncertain, error, not_attempted and unknown statuses", () => {
    const rows = ["selection_uncertain", "error", "not_attempted", "unsupported_type", undefined].map((value_status, index) => ({ technical_name: `range_${index}`, ui_element: "Range", value_status }));
    const summary = summarizeParameterValues(rows, "fixture");
    expect(summary.missingRequiredValueCount).toBe(5);
    expect(summary.withoutValueByReason.uncertain.count).toBe(1);
    expect(summary.withoutValueByReason.error.count).toBe(1);
    expect(summary.withoutValueByReason.not_attempted.count).toBe(1);
    expect(summary.withoutValueByReason.unsupported_type.count).toBe(1);
    expect(summary.withoutValueByReason.missing_status.count).toBe(1);
    expect(parameterValueArtifactValidity(rows)).toBe("partial");
  });

  it("counts false and zero as explicit values and extracts stage2_hits", () => {
    const rows = extractParameterValueRows({ stage2_hits: [
      { technical_name: "zero", ui_element: "Range", current_value: 0 },
      { technical_name: "false", ui_element: "Toggle", current_value: false },
    ], stage2_meta: { count: 2 } });
    expect(rows).toHaveLength(2);
    expect(summarizeParameterValues(rows, "server-stage2")).toMatchObject({ totalParameters: 2, withExplicitCurrentValue: 2, missingRequiredValueCount: 0 });
  });

  it("removes defaults and any accidentally attached values from unavailable-domain rows", () => {
    const sanitized = stripUnavailableParameterDefaults({ parameters: [{ technical_name: "tags", value_status: "domain_unavailable", default: ["catalogue"], catalogue_default: ["catalogue"], current_value: ["invented"], suggested_value: ["invented"] }] }) as { parameters: Array<Record<string, unknown>> };
    expect(sanitized.parameters[0]).toEqual({ technical_name: "tags", value_status: "domain_unavailable" });
  });
});
