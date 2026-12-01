import type { AutomationScenarioDefinition, AutomationStageDefinition } from "./contracts";

const BANK_INPUTS_THAT_PRESERVE_SOURCE = new Set([
  "text.gemma.resolved", "audio.gemma.resolved", "stage2.client", "stage2.server",
  "data.merge", "data.intersection", "data.difference", "data.filter", "data.split", "flow.if", "flow.router", "flow.join",
]);
const BANK_OUTPUT_ACTIONS = new Set([
  "text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved",
  "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server", "vocal_allocation.search",
  "data.merge", "data.intersection", "data.difference", "data.filter", "data.split", "flow.if", "flow.router", "flow.join",
]);
const AUDIO_BRIEF_ACTIONS = new Set(["brief.combine_segment_texts"]);

function exportsBankOutput(stages: AutomationStageDefinition[], stageIndex: number, outputPort: string) {
  const source = stages[stageIndex]!;
  const consumers = stages.slice(stageIndex + 1).filter((stage) => stage.inputBindings.some((binding) => binding.from === `stage:${source.stageId}` && binding.port !== "order" && (binding.port ?? "result") === outputPort));
  // Preserve source banks passed into an explicit merge/resolution/Stage-2 operation.
  // Intermediate snapshots consumed only by summaries or counting are not exported.
  return consumers.length === 0 || consumers.some((consumer) => BANK_INPUTS_THAT_PRESERVE_SOURCE.has(consumer.actionId) || consumer.actionId === "result.bundle");
}

function removeHelm(definition: AutomationScenarioDefinition): AutomationScenarioDefinition {
  const removed = new Set(definition.stages.filter((stage) => stage.actionId === "audio.analyze_helm" || stage.actionId === "audio.assess_vocal_timbre").map((stage) => stage.stageId));
  if (!removed.size) return definition;
  const kept = definition.stages.filter((stage) => !removed.has(stage.stageId));
  const stages = kept.map((stage) => ({
    ...stage,
    inputBindings: stage.inputBindings.flatMap((binding) => {
      if (!removed.has(binding.from.slice("stage:".length))) return [binding];
      if (binding.port !== "order") return [];
      const oldIndex = definition.stages.findIndex((item) => item.stageId === stage.stageId);
      const previous = [...kept.slice(0, kept.findIndex((item) => item.stageId === stage.stageId))].at(-1);
      return previous && oldIndex >= 0 ? [{ ...binding, from: `stage:${previous.stageId}` }] : [];
    }),
  }));
  const layout = definition.editorLayout;
  return {
    ...definition,
    stages,
    requiredResults: definition.requiredResults.filter((kind) => !["helm-analysis", "voice-analysis"].includes(kind)),
    optionalResults: definition.optionalResults.filter((kind) => !["helm-analysis", "voice-analysis"].includes(kind)),
    description: definition.description.replace(/\s*Helm[^.]*\.?/giu, "").trim(),
    ...(layout ? { editorLayout: { ...layout, positions: Object.fromEntries(Object.entries(layout.positions).filter(([id]) => !removed.has(id))) } } : {}),
  };
}

function exportBindings(stages: AutomationStageDefinition[]) {
  const bindings: AutomationStageDefinition["inputBindings"] = [];
  const finalBrief = [...stages].reverse().find((stage) => AUDIO_BRIEF_ACTIONS.has(stage.actionId)
    || stage.actionId === "text.assemble" && !stages.slice(stages.indexOf(stage) + 1).some((consumer) => consumer.inputBindings.some((binding) => binding.from === `stage:${stage.stageId}` && binding.port !== "order")));
  for (const [stageIndex, stage] of stages.entries()) {
    if (stage.actionId === "flowmusic.export") continue;
    for (const output of stage.outputDefinitions.filter((item) => BANK_OUTPUT_ACTIONS.has(stage.actionId) && item.kind === "parameter-bank" && exportsBankOutput(stages, stageIndex, item.port))) {
      if (stage.actionId === "vocal_allocation.search") {
        if (output.port !== "parameters") continue;
      }
      // Windowed data is exported once through Priority Timeline; flat sources still
      // receive their own Short Text files, including a non-window Stage-2 result.
      bindings.push({ name: "sources", from: `stage:${stage.stageId}`, port: output.port });
    }
  }
  if (finalBrief) bindings.push({ name: "sources", from: `stage:${finalBrief.stageId}`, port: "result" });
  return bindings;
}

/** Adds one explicit, post-producer export block without changing producer bindings or IDs. */
export function applyScenarioExportPolicy(source: AutomationScenarioDefinition): AutomationScenarioDefinition {
  const definition = removeHelm(source);
  if (definition.stages.some((stage) => stage.actionId === "result.export_files")) return definition;
  // FLOWMUSIC already is the Priority Timeline serializer and should remain the one final export.
  if (definition.stages.some((stage) => stage.actionId === "flowmusic.export")) return definition;
  const bindings = exportBindings(definition.stages);
  const externalSelectedBanks = definition.id === "parameters-to-text" || definition.id === "priority-timeline-export";
  if (externalSelectedBanks) bindings.push({ name: "sources", from: "external:selectedArtifactIds" });
  const timelineOnly = definition.id === "priority-timeline-export";
  if (!bindings.length && !timelineOnly) return definition;

  const exporterId = `${definition.id}:final:result-export-files`;
  const existingBundles = timelineOnly ? [] : definition.stages.filter((stage) => stage.actionId === "result.bundle");
  const bundleIds = new Set(existingBundles.map((stage) => stage.stageId));
  if (definition.stages.some((stage) => !bundleIds.has(stage.stageId) && stage.inputBindings.some((binding) => binding.port !== "order" && bundleIds.has(binding.from.slice("stage:".length))))) {
    // Moving a bundle past a data consumer would reverse a real data dependency.
    // Keep this definition untouched until it has an explicit, cycle-free export point.
    return definition;
  }
  const originalIndex = new Map(definition.stages.map((stage, index) => [stage.stageId, index]));
  const producers = definition.stages.filter((stage) => stage.actionId !== "result.bundle");
  const rewiredProducers = producers.map((stage) => {
    const index = originalIndex.get(stage.stageId) ?? 0;
    const previous = [...definition.stages.slice(0, index)].filter((candidate) => candidate.actionId !== "result.bundle").at(-1);
    return {
      ...stage,
      inputBindings: stage.inputBindings.flatMap((binding) => {
        if (binding.port !== "order" || !bundleIds.has(binding.from.slice("stage:".length))) return [binding];
        return previous ? [{ ...binding, from: `stage:${previous.stageId}` }] : [];
      }),
    };
  });
  const lastProducer = rewiredProducers.at(-1);
  const exporter: AutomationStageDefinition = {
    stageId: exporterId,
    actionId: "result.export_files",
    title: "Save run results as files",
    role: "export",
    inputBindings: [
      ...(lastProducer ? [{ name: "afterProducers", from: `stage:${lastProducer.stageId}`, port: "order" }] : []),
      ...(definition.stages.some((stage) => stage.actionId === "audio.segment") && (bindings.length > 0 || timelineOnly)
        ? [{ name: "segmentPlan", from: `stage:${definition.stages.find((stage) => stage.actionId === "audio.segment")!.stageId}`, port: "result" }]
        : []),
      ...bindings,
    ],
    outputDefinitions: [{ port: "result", kind: "automation-export", required: false }],
    settings: { requested: { ...(timelineOnly ? { forceTimeline: true } : {}) }, effective: { ...(timelineOnly ? { forceTimeline: true } : {}) }, origin: "scenario_default" },
    requiredForGoal: false,
    failurePolicy: "continue",
    allowedFallbacks: [],
    available: true,
  };
  const bundles = existingBundles.map((bundle) => ({
    ...bundle,
    inputBindings: [
      ...bundle.inputBindings.filter((binding) => binding.port !== "order" && binding.name !== "export"),
      { name: "export", from: `stage:${exporterId}`, port: "result" },
      { name: "afterExports", from: `stage:${exporterId}`, port: "order" },
    ],
  }));
  return {
    ...definition,
    stages: [...rewiredProducers, exporter, ...bundles],
    optionalResults: definition.optionalResults.includes("automation-export") ? definition.optionalResults : [...definition.optionalResults, "automation-export"],
  };
}
