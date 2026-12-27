import { describe, expect, it } from "vitest";
import { applyValueSelection } from "./value-selection";
import { buildMacroExport } from "./macro-export";
import { validateSelectedParameterBankData } from "@/lib/am-stage-automation/merge-stage-apply";
import { cleanPublishedParameter } from "@/lib/combinatorial-genesis/parameter-schema";
import { validateParameter } from "@/lib/am-parameters-catalogue/catalogue";
import type { ActiveParameter } from "./types";

const parameter = (patch: Partial<ActiveParameter> = {}): ActiveParameter => ({
  technical_name: "array_parameter",
  category: "test",
  sub_category: "test",
  ui_element: "Array",
  default: undefined,
  catalogue_default: [1, 2, 3],
  suggested_value: undefined,
  current_value: undefined,
  source: "unselected",
  detail: "not selected",
  similarity: 0.8,
  lyria_prompt_tags: [],
  semantic_keywords: [],
  axes: [],
  retrieval_scope: "sound",
  ...patch,
});

describe("applyValueSelection", () => {
  it("keeps a zero-valued Toggle mapping distinct from its Select option through Apply and export", () => {
    const mapped = {
      ...parameter({ technical_name: "phase_inversion_toggle" }),
      ui_element: "Select" as const,
      default: "Disabled",
      catalogue_default: "Disabled",
      options: ["Disabled", "Enabled"],
      select_value_mapping: { Disabled: 0, Enabled: 1 },
    };
    const selected = applyValueSelection(mapped, "Disabled", {
      status: "selected", value: "Disabled", detail: "explicit zero fixture", source: "retrieval",
    });
    expect(selected.current_value).toBe("Disabled");
    expect(selected.selected_value).toBe(0);
    expect(selected.select_value_mapping?.[String(selected.current_value)]).toBe(0);
    const sourceToggle = { technical_name: "phase_inversion_toggle", ui_element: "Toggle", min_value: 0, max_value: 1, step: 1, default: 0, options: ["disabled", "enabled"], select_value_mapping: { Disabled: 0, Enabled: 1 } };
    const cleaned = cleanPublishedParameter({ ...sourceToggle, ui_element: "Select", default: "Disabled", options: ["Disabled", "Enabled"] });
    expect(cleaned.select_value_mapping).toEqual({ Disabled: 0, Enabled: 1 });
    expect(validateParameter(cleaned).ok).toBe(true);
    expect(validateParameter({ ...cleaned, default: "missing" }).ok).toBe(false);
    const applied = validateSelectedParameterBankData(
      { artifactId: "selected", actionId: "data.select", validity: "valid", inputRefs: ["source"], data: { schema: "am2_param_bank_v1", parameters: [selected] } },
      { artifactId: "source", actionId: "text.qwen.resolved", data: [selected] },
      { mode: "parameters_by_name", fields: ["phase_inversion_toggle"] },
    );
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.bank.parameters[0].selected_value).toBe(0);
    const reopened = JSON.parse(JSON.stringify(selected));
    expect(reopened.select_value_mapping[reopened.current_value]).toBe(0);
    expect(JSON.parse(buildMacroExport([reopened], "json", ["technical_name", "ui_element"]))[0].value).toBe(0);
    expect(JSON.parse(buildMacroExport([reopened], "json", ["technical_name", "ui_element"]))[0].ui_element.config.select_value_mapping.Disabled).toBe(0);
    expect(JSON.parse(buildMacroExport([reopened], "json", ["technical_name", "ui_element"]))[0].ui_element.config.select_value_mapping.Enabled).toBe(1);
  });

  it("preserves JSON arrays and separates default, input and selected value", () => {
    const input = [3, 2, 1];
    const selected = [5, 4, 3];
    const result = applyValueSelection(parameter(), input, {
      status: "selected", value: selected, detail: "candidate chosen", source: "embedding_candidate",
    });
    expect(result.catalogue_default).toEqual([1, 2, 3]);
    expect(result.input_value).toEqual(input);
    expect(result.selected_value).toEqual(selected);
    expect(result.value_status).toBe("selected");
  });

  it("does not turn an absent selection into current or catalogue default", () => {
    const input = "actual input";
    const result = applyValueSelection(parameter({ default: "catalogue default" }), input, {
      status: "domain_unavailable", detail: "No declared candidate domain.",
    });
    expect(result.default).toBe("catalogue default");
    expect(result.input_value).toBe(input);
    expect(result.before).toBe(input);
    expect(result.selected_value).toBeUndefined();
    expect(result.suggested_value).toBeUndefined();
    expect(result.current_value).toBeUndefined();
    expect(result.value_status).toBe("domain_unavailable");
  });

  it("marks a selected value equal to the typed catalogue default", () => {
    const result = applyValueSelection(parameter(), undefined, {
      status: "selected", value: [1, 2, 3], detail: "candidate chosen", source: "embedding_candidate",
    });
    expect(result.value_status).toBe("selected_matches_default");
    expect(result.selected_value).toEqual(result.catalogue_default);
  });

  it("rejects internally inconsistent selection statuses", () => {
    expect(() => applyValueSelection(parameter(), undefined, {
      status: "selected", detail: "missing payload",
    })).toThrow("requires a selected value");
    expect(() => applyValueSelection(parameter(), undefined, {
      status: "selection_uncertain", value: [1, 2, 3], detail: "uncertain",
    })).toThrow("cannot carry a selected value");
  });
});
