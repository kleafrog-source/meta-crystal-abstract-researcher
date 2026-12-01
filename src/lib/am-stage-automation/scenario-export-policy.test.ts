import { describe, expect, it } from "vitest";
import { AUTOMATION_SCENARIOS } from "./catalog";
import { validateScenarioDefinition } from "./planning";
import { validateUserScenarioDefinition } from "./scenario-editor";
import { applyScenarioExportPolicy } from "./scenario-export-policy";
import type { AutomationScenarioDefinition, AutomationStageDefinition } from "./contracts";

function stage(id: string, actionId: AutomationStageDefinition["actionId"], outputs = ["parameter-bank"], inputBindings: AutomationStageDefinition["inputBindings"] = []): AutomationStageDefinition {
  return {
    stageId: id, actionId, title: actionId, role: "test", inputBindings,
    outputDefinitions: outputs.map((kind, index) => ({ port: index ? `port${index}` : "result", kind, required: true })),
    settings: { requested: {}, effective: {}, origin: "scenario_default" }, requiredForGoal: true, failurePolicy: "fail_run", allowedFallbacks: [], available: true,
  };
}

function definition(stages: AutomationStageDefinition[], id = "policy-test"): AutomationScenarioDefinition {
  return { id, version: 1, title: id, description: "test", goal: "user_chain", acceptedInputs: [], preparationPolicies: {}, stages, defaultSettings: {}, requiredResults: [], optionalResults: [], resultDestinations: [] };
}

describe("scenario export policy", () => {
  it("exports producer banks without treating a consumed Brief as a final Brief file", () => {
    const briefA = stage("brief-a", "brief.from_template", ["brief"]);
    const briefB = stage("brief-b", "brief.from_crystal", ["brief"]);
    const assemble = stage("assemble", "text.assemble", ["brief"], [
      { name: "parts", from: "stage:brief-a", port: "result" },
      { name: "parts", from: "stage:brief-b", port: "result" },
    ]);
    const qwen = stage("qwen", "text.qwen.resolved", ["parameter-bank"], [{ name: "brief", from: "stage:assemble", port: "result" }]);
    const result = applyScenarioExportPolicy(definition([briefA, briefB, assemble, qwen]));
    const exporter = result.stages.find((item) => item.actionId === "result.export_files")!;
    const sources = exporter.inputBindings.filter((binding) => binding.name === "sources");

    expect(sources).toEqual([{ name: "sources", from: "stage:qwen", port: "result" }]);
  });

  it("exports a terminal assembled Brief and an audio-combined Brief", () => {
    const terminalAssemble = stage("assemble", "text.assemble", ["brief"]);
    const textResult = applyScenarioExportPolicy(definition([terminalAssemble], "am2-text-limit-assemble-j"));
    expect(textResult.stages.find((item) => item.actionId === "result.export_files")?.inputBindings).toContainEqual({ name: "sources", from: "stage:assemble", port: "result" });

    const audioBrief = stage("audio-brief", "brief.combine_segment_texts", ["brief"]);
    const qwen = stage("qwen", "text.qwen.resolved", ["parameter-bank"], [{ name: "brief", from: "stage:audio-brief", port: "result" }]);
    const audioResult = applyScenarioExportPolicy(definition([audioBrief, qwen]));
    expect(audioResult.stages.find((item) => item.actionId === "result.export_files")?.inputBindings).toContainEqual({ name: "sources", from: "stage:audio-brief", port: "result" });
  });

  it("binds a SegmentPlan on its own port, not as an export source", () => {
    const segment = stage("segment", "audio.segment", ["segment-plan"]);
    const clap = stage("clap", "audio.clap.resolved", ["parameter-bank"], [{ name: "segmentPlan", from: "stage:segment", port: "result" }]);
    const result = applyScenarioExportPolicy(definition([segment, clap]));
    const exporter = result.stages.find((item) => item.actionId === "result.export_files")!;
    expect(exporter.inputBindings).toContainEqual({ name: "segmentPlan", from: "stage:segment", port: "result" });
    expect(exporter.inputBindings).not.toContainEqual({ name: "sources", from: "stage:segment", port: "result" });
  });

  it("retains banks used as explicit Stage-2 sources but does not export summary snapshots", () => {
    const qwen = stage("qwen", "text.qwen.resolved");
    const features = stage("features", "text_features.build", ["text-feature-snapshot"]);
    const gemma = stage("gemma", "text.gemma.awtd");
    const stage2 = stage("stage2", "stage2.server", ["parameter-bank"], [
      { name: "stage1", from: "stage:qwen", port: "result" },
      { name: "stage1", from: "stage:gemma", port: "result" },
    ]);
    const result = applyScenarioExportPolicy(definition([qwen, features, gemma, stage2]));
    const exporter = result.stages.find((item) => item.actionId === "result.export_files")!;

    expect(exporter.inputBindings.filter((binding) => binding.name === "sources").map((binding) => binding.from)).toEqual([
      "stage:qwen", "stage:gemma", "stage:stage2",
    ]);
  });

  it("preserves the existing bundle after export and removes Helm-only scenario steps", () => {
    const source = stage("source", "text.qwen.resolved");
    const helm = stage("helm", "audio.analyze_helm", ["helm-analysis"]);
    const afterHelm = stage("after", "stage2.server", ["parameter-bank"], [
      { name: "previousStage", from: "stage:helm", port: "order" },
      { name: "stage1", from: "stage:source", port: "result" },
    ]);
    const bundle = stage("bundle", "result.bundle", ["run-bundle"], [{ name: "source", from: "stage:source", port: "result" }]);
    const afterBundle = stage("after-bundle", "text_features.build", ["text-feature-snapshot"], [{ name: "previousStage", from: "stage:bundle", port: "order" }]);
    const result = applyScenarioExportPolicy(definition([source, helm, afterHelm, bundle, afterBundle]));
    const actions = result.stages.map((item) => item.actionId);

    expect(actions).not.toContain("audio.analyze_helm");
    expect(result.stages.at(-1)?.actionId).toBe("result.bundle");
    expect(result.stages.at(-1)?.inputBindings).toContainEqual({ name: "export", from: `stage:${result.stages.at(-2)!.stageId}`, port: "result" });
    expect(result.stages.find((item) => item.stageId === "after")?.inputBindings).toContainEqual({ name: "previousStage", from: "stage:source", port: "order" });
    expect(result.stages.find((item) => item.stageId === "after-bundle")?.inputBindings).toContainEqual({ name: "previousStage", from: "stage:after", port: "order" });
    expect(validateScenarioDefinition(result)).not.toContain("Scenario dependencies contain a cycle.");
  });

  it("adds applicable export steps to the current catalog with definitions that validate", () => {
    for (const scenario of AUTOMATION_SCENARIOS) {
      const issues = [...validateScenarioDefinition(scenario), ...validateUserScenarioDefinition(scenario)];
      expect(issues, scenario.id).toEqual([]);
    }
  });
});
