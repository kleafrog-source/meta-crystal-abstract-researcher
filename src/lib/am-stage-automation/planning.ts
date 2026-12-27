import { createHash, randomUUID } from "node:crypto";
import { getArtifactStatuses } from "@/lib/rag-v3/managed-rebuild";
import { loadLLMSettings } from "@/lib/llm/factory";
import { capabilityIsEnabled } from "@/lib/capability-registry";
import { ACTION_CAPABILITY, ACTION_INDEXES, ACTION_SUPPORTED, AUTOMATION_SCENARIOS } from "./catalog";
import { getConfiguredTextIndexModel } from "@/lib/rag-v3/composite-index";
import { db } from "@/lib/db";
import type { AutomationExternalInputs, AutomationPlanDocument, AutomationScenarioDefinition, AutomationStageDefinition } from "./contracts";
import { AUTOMATION_POLICY, resolveAutomationTemplateSettings, resolveAutomationTopK, resolveBriefTemplate } from "./policies";
import { validateUserScenarioDefinition } from "./scenario-editor";
import { GEMMA_AUDIO_DEFAULT_SETTINGS, resolveGemmaAudioSettings, validateGemmaAudioSettings } from "@/lib/gemma-audio-settings";

const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value) ?? "null";
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
};
const sha = (value: unknown) => createHash("sha256").update(stable(value)).digest("hex");
const needsAudio = (id: string) => id.startsWith("audio.") || id.startsWith("spec.");
const needsBrief = (id: string) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.gemma.resolved", "stage2.server", "vocal_allocation.search"].includes(id);
const INDEX_READY = new Set(["ready", "built"]);

export interface PlanPreview {
  scenario: { id: string; version: number; title: string; description: string; goal: string };
  plan: AutomationPlanDocument;
  route: Array<AutomationStageDefinition & { readiness: "ready" | "blocked" | "unavailable"; readinessReason?: string }>;
  blockers: Array<{ code: string; message: string; stageId?: string; action?: string }>;
  warnings: string[];
  estimates: { stageCount: number; segmentCount: number | null; durationSeconds: number | null; eta: number | null; confidence: "unknown" | "low" | "medium" | "high"; unknownStageCount: number; forecasts: Array<{ stageId: string; seconds: number | null; lowSeconds: number | null; highSeconds: number | null; sampleCount: number; workUnits: number; basis: "history" | "unknown" }> };
  readiness: { capabilities: Record<string, boolean>; indexes: Record<string, string> };
}

export async function buildAutomationPreview(input: {
  scenarioId: string;
  inputs: AutomationExternalInputs;
  overrides?: Record<string, unknown>;
  draftDefinition?: AutomationScenarioDefinition;
}): Promise<PlanPreview> {
  const base = input.draftDefinition ?? AUTOMATION_SCENARIOS.find((item) => item.id === input.scenarioId);
  if (!base) throw new Error("The requested automation scenario does not exist.");
  const inputs = input.inputs;
  const overrides = input.overrides ?? {};
  if (inputs.audioRange) {
    const { startSeconds, endSeconds, durationSeconds } = inputs.audioRange;
    if (!inputs.assetId || inputs.audioRange.assetId !== inputs.assetId) throw new Error("The selected audio range is not bound to the current audio asset.");
    if (![startSeconds, endSeconds, durationSeconds].every(Number.isFinite) || startSeconds < 0 || endSeconds <= startSeconds || Math.abs((endSeconds - startSeconds) - durationSeconds) > 0.05) throw new Error("The audio range is invalid.");
    if (inputs.audioDurationSeconds && endSeconds > inputs.audioDurationSeconds + 0.05) throw new Error("The audio range exceeds the confirmed asset duration.");
  }
  const selectedBrief = typeof inputs.brief === "string" ? inputs.brief.trim() : "";
  const acceptsExternalBrief = base.acceptedInputs.some((accepted) => ["brief", "brief_only", "audio_and_brief"].includes(accepted));
  const audit = await getArtifactStatuses();
  const indexStatuses = Object.fromEntries(audit.artifacts.map((artifact) => [artifact.kind, artifact.status]));
  const settings = await loadLLMSettings();
  const textIndex = inputs.workspaceSnapshot?.textIndex === "embeddinggemma2" ? "embeddinggemma2" : "qwen3";
  const embeddingModel = await getConfiguredTextIndexModel(textIndex);
  const allStages = base.stages.map((stage) => ({ ...stage, inputBindings: [...stage.inputBindings], outputDefinitions: [...stage.outputDefinitions], settings: { ...stage.settings, requested: { ...stage.settings.requested }, effective: { ...stage.settings.effective }, ...(stage.settings.resolvedFrom ? { resolvedFrom: { ...stage.settings.resolvedFrom } } : {}) } }));
  const snapshot = inputs.workspaceSnapshot;

  const textSampleLimit = Math.max(1, Math.min(500, Math.trunc(Number(overrides.textLlmSampleLimit ?? 5) || 5)));
  for (const stage of allStages) {
    if (stage.actionId === "text_features.reverse_query" || stage.actionId === "text_features.describe_llm") {
      stage.settings = { ...stage.settings, requested: { ...stage.settings.requested, textLlmSampleLimit: textSampleLimit }, effective: { ...stage.settings.effective, textLlmSampleLimit: textSampleLimit } };
    }
    if (stage.actionId === "result.export_files" && base.id === "phantom-audio-text-timeline-v3") {
      const limiter = allStages.find((candidate) => candidate.actionId === "flowmusic.phantom.limit");
      const inheritedLimit = limiter?.settings.effective.maxCodePoints ?? limiter?.settings.requested.maxCodePoints ?? 32_000;
      stage.settings = { ...stage.settings, requested: { ...stage.settings.requested, characterLimit: inheritedLimit }, effective: { ...stage.settings.effective, characterLimit: inheritedLimit } };
    }
  }

  const consumesSegmentPlan = (stage: AutomationStageDefinition) => ["audio.clap.resolved", "spec.siglip.resolved", "audio.extract_acoustics", "audio.analyze", "audio.describe_segments.lfm3", "audio.describe_gaps.lfm3"].includes(stage.actionId)
    || (["audio.gemma.awtd", "audio.gemma.resolved", "text_features.build"].includes(stage.actionId) && stage.settings.effective.perSegmentResults === true);
  const usesNodes = allStages.some(consumesSegmentPlan);
  const hasSegmentProducer = allStages.some((stage) => stage.actionId === "audio.segment");
  if (usesNodes && !hasSegmentProducer) {
    const insertionIndex = allStages.findIndex(consumesSegmentPlan);
    if (insertionIndex >= 0) {
      const scenarioId = base.id;
      const stageId = `${scenarioId}:auto:audio-segment`;
      const requested = (overrides.segment as Record<string, unknown> | undefined) ?? { boundaryMode: "uniform", countMode: "at_most", maximumCount: AUTOMATION_POLICY.defaultSegmentMaximum, requestedCount: AUTOMATION_POLICY.defaultSegmentMaximum, intervalSeconds: AUTOMATION_POLICY.defaultSegmentIntervalSeconds };
      const maxCount = Number(requested.maximumCount ?? AUTOMATION_POLICY.defaultSegmentMaximum);
      const segmentStage: AutomationStageDefinition = {
        stageId, actionId: "audio.segment", title: "audio.segment", role: "audio", inputBindings: [{ name: "audioRange", from: "external:audioRange" }],
        outputDefinitions: [{ port: "result", kind: "segment-plan", required: true }],
        settings: { requested, effective: { ...requested, maximumCount: Math.max(1, Math.min(AUTOMATION_POLICY.maximumSegmentCount, Math.trunc(maxCount || AUTOMATION_POLICY.defaultSegmentMaximum))) }, origin: "manual" },
        requiredForGoal: true, failurePolicy: "fail_run", allowedFallbacks: [], available: true,
      };
      allStages.splice(insertionIndex, 0, segmentStage);
    }
  }
  const segmentProducer = allStages.find((stage) => stage.actionId === "audio.segment");
  if (segmentProducer) {
    // Locked scenario settings protect the saved definition; explicit planner
    // overrides remain scoped to this run and do not mutate the stored scenario.
    const requested = (overrides.segment as Record<string, unknown> | undefined) ?? segmentProducer.settings.requested;
    segmentProducer.settings = { requested, effective: { ...requested, maximumCount: Math.max(1, Math.min(AUTOMATION_POLICY.maximumSegmentCount, Math.trunc(Number(requested.maximumCount ?? AUTOMATION_POLICY.defaultSegmentMaximum)))) }, origin: Object.keys(overrides).includes("segment") ? "manual" : segmentProducer.settings.origin };
    for (const stage of allStages) {
      if (!consumesSegmentPlan(stage)) continue;
      if (stage.inputBindings.some((binding) => binding.name === "segmentPlan")) {
        stage.inputBindings = stage.inputBindings.map((binding) => binding.name === "segmentPlan" ? { ...binding, from: `stage:${segmentProducer.stageId}` } : binding);
      } else {
        stage.inputBindings.push({ name: "segmentPlan", from: `stage:${segmentProducer.stageId}`, port: "result" });
      }
    }
  }

  const blockers: PlanPreview["blockers"] = [];
  if (base.preparationPolicies.searchMode === "single" && snapshot?.searchMode === "transition") {
    blockers.push({ code: "SCENARIO_SEARCH_MODE_UNSUPPORTED", message: "This scenario requires single-query bank artifacts; switch the search mode to Single before previewing it." });
  }
  const warnings: string[] = [];
  const briefAssemblyStage = allStages.find((stage) => stage.actionId === "brief.combine_segment_texts");
  if (briefAssemblyStage) {
    const assembly = inputs.briefAssembly ?? { sources: { reverseQuery: true, interpretations: true, textFeatures: false, trackDraft: false }, executor: "freellmapi" as const };
    const segmentSourcesSelected = assembly.sources.reverseQuery || assembly.sources.interpretations || assembly.sources.textFeatures || assembly.sources.gapDescriptions === true;
    if (!segmentSourcesSelected && !assembly.sources.trackDraft) blockers.push({ code: "BRIEF_SOURCE_REQUIRED", message: "Select at least one segment evidence source or a saved track-description draft.", stageId: briefAssemblyStage.stageId });
    if (assembly.sources.trackDraft && (!assembly.trackDraft?.sessionId || !assembly.trackDraft.text.trim() || !["en", "ru"].includes(assembly.trackDraft.language))) blockers.push({ code: "TRACK_DRAFT_SOURCE_MISSING", message: "The selected track-description source needs a saved EN/RU description from an AM-Stage snapshot.", stageId: briefAssemblyStage.stageId });
    const boundActions = briefAssemblyStage.inputBindings.filter((binding) => binding.port !== "order").map((binding) => allStages.find((stage) => stage.stageId === binding.from.slice(6))?.actionId);
    for (const [enabled, actionId, label] of [[assembly.sources.reverseQuery, "text_features.reverse_query", "Reverse Query"], [assembly.sources.interpretations, "text_features.describe_llm", "interpretations"], [assembly.sources.textFeatures, "text_features.build", "text features"], [assembly.sources.gapDescriptions === true, "audio.describe_gaps.lfm3", "center gap descriptions"]] as const) {
      if (enabled && !boundActions.includes(actionId)) blockers.push({ code: "BRIEF_SOURCE_BINDING_MISSING", message: `Selected ${label} has no explicit bound producer stage. Add that stage before Brief assembly.`, stageId: briefAssemblyStage.stageId });
      if (enabled && boundActions.filter((boundAction) => boundAction === actionId).length > 1) blockers.push({ code: "BRIEF_SOURCE_BINDING_AMBIGUOUS", message: `Selected ${label} has multiple bound producers. Keep one producer for this source category so no results are silently omitted.`, stageId: briefAssemblyStage.stageId });
    }
    if (assembly.executor === "ollama_model" && !assembly.model?.trim()) blockers.push({ code: "BRIEF_OLLAMA_MODEL_REQUIRED", message: "Choose an installed Ollama model for this Brief operation.", stageId: briefAssemblyStage.stageId });
  }
  const selectedArtifactIds = [...new Set(inputs.selectedArtifactIds ?? [])];
  if (selectedArtifactIds.length) {
    const selectedArtifacts = await db.automationArtifact.findMany({
      where: { id: { in: selectedArtifactIds } },
      select: { id: true, kind: true },
    });
    const foundIds = new Set(selectedArtifacts.map((artifact) => artifact.id));
    const missingCount = selectedArtifactIds.filter((id) => !foundIds.has(id)).length;
    if (missingCount) blockers.push({ code: "ARTIFACT_REFERENCE_MISSING", message: `${missingCount} selected artifact reference(s) no longer exist. Refresh run history and choose available artifacts.` });
    if (selectedArtifacts.some((artifact) => artifact.kind !== "parameter-bank")) blockers.push({ code: "ARTIFACT_SCHEMA_INCOMPATIBLE", message: "Text-feature inputs must be parameter-bank artifacts." });
  }
  const capabilities: Record<string, boolean> = {};
  const route = allStages.map((stage) => {
    let readiness: "ready" | "blocked" | "unavailable" = "ready";
    let readinessReason: string | undefined;
    if (!stage.available || !ACTION_SUPPORTED.has(stage.actionId)) {
      readiness = "unavailable"; readinessReason = stage.unavailableReason ?? "No adapter is registered for this action.";
      blockers.push({ code: "ACTION_UNAVAILABLE", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    const selectedDuration = inputs.audioRange?.durationSeconds ?? 0;
    const maxWindowSeconds = stage.actionId === "audio.analyze_helm" ? 10 : ["audio.describe.lfm3", "audio.transcribe.lfm3", "audio.detect_indic_language", "audio.assess_vocal_timbre"].includes(stage.actionId) ? 30 : null;
    if (maxWindowSeconds !== null && selectedDuration > maxWindowSeconds) {
      readiness = "blocked"; readinessReason = `${stage.actionId} currently accepts up to ${maxWindowSeconds} seconds per call; split the selected range or choose a shorter range.`;
      blockers.push({ code: "AUDIO_WINDOW_TOO_LONG", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    if (needsAudio(stage.actionId) && !inputs.assetId) {
      readiness = readiness === "unavailable" ? readiness : "blocked"; readinessReason = "Select or restore a persistent audio asset.";
      blockers.push({ code: "AUDIO_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    if (needsAudio(stage.actionId) && !inputs.audioRange) {
      readiness = readiness === "unavailable" ? readiness : "blocked"; readinessReason = "Choose a valid audio range for this stage.";
      blockers.push({ code: "AUDIO_RANGE_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    if (needsBrief(stage.actionId) && !selectedBrief && stage.actionId !== "text_features.build") {
      const preparationStageExists = allStages.slice(0, allStages.indexOf(stage)).some((item) => ["brief.from_crystal", "brief.from_template", "audio.describe.lfm3", "audio.transcribe.lfm3", "text_features.reverse_query", "brief.combine_segment_texts"].includes(item.actionId));
      if (!preparationStageExists) {
        readiness = readiness === "unavailable" ? readiness : "blocked"; readinessReason = "Enter a Brief or select an explicit preparation method.";
        blockers.push({ code: "BRIEF_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
      }
    }
    const stageTemplate = String(stage.settings.effective.templateBrief ?? "").trim();
    const workspaceTemplate = String(snapshot?.templateBrief ?? "").trim();
    const templateBrief = stage.settings.origin === "manual"
      ? stageTemplate || workspaceTemplate
      : workspaceTemplate || stageTemplate;
    if (stage.actionId === "brief.from_template" && !templateBrief) {
      readiness = "blocked"; readinessReason = "Enter a template Brief before starting this route.";
      blockers.push({ code: "TEMPLATE_BRIEF_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    if (stage.actionId === "brief.from_template" && templateBrief) {
      try {
        const templateSettings = resolveAutomationTemplateSettings({
          origin: stage.settings.origin,
          stageTemplate,
          stageVariables: stage.settings.effective.templateVariables,
          workspaceTemplate,
          workspaceVariables: snapshot?.templateVariables,
          workspaceVariablesText: snapshot?.templateVariablesText,
        });
        const unresolved = resolveBriefTemplate(templateBrief, templateSettings.variables).unresolved;
        if (unresolved.length) { readiness = "blocked"; readinessReason = "Template substitutions missing values: " + unresolved.join(", ") + "."; blockers.push({ code: "TEMPLATE_VARIABLES_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId }); }
      } catch (error) { readiness = "blocked"; readinessReason = error instanceof Error ? error.message : String(error); blockers.push({ code: "TEMPLATE_VARIABLES_INVALID", message: readinessReason, stageId: stage.stageId, action: stage.actionId }); }
    }
    if (stage.actionId === "brief.from_crystal" && (!inputs.crystalId || !selectedBrief)) {
      readiness = "blocked";
      readinessReason = "Select a saved crystal and confirm its Brief text before previewing this route.";
      blockers.push({ code: "CRYSTAL_BRIEF_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    if (["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "stage2.server"].includes(stage.actionId) && snapshot?.searchMode === "transition" && !String(snapshot.queryB ?? "").trim()) {
      readiness = "blocked"; readinessReason = "Transition mode requires both Query A and Query B.";
      blockers.push({ code: "TRANSITION_QUERY_B_REQUIRED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
    }
    const capability = ACTION_CAPABILITY[stage.actionId];
    if (capability) {
      const enabled = capabilityIsEnabled(settings.capabilityRegistry, capability);
      capabilities[capability] = enabled;
      if (!enabled) {
        readiness = readiness === "unavailable" ? readiness : "blocked"; readinessReason = `${capability} is disabled in Settings.`;
        blockers.push({ code: "CAPABILITY_DISABLED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
      }
    }
    for (const index of ACTION_INDEXES[stage.actionId] ?? []) {
      const status = indexStatuses[index] ?? "missing";
      if (!INDEX_READY.has(status)) {
        readiness = readiness === "unavailable" ? readiness : "blocked"; readinessReason = `${index} index is ${status}; check Service Bay.`;
        blockers.push({ code: "INDEX_NOT_READY", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
      }
    }
    if (["text.gemma.resolved", "audio.gemma.resolved"].includes(stage.actionId)) {
      for (const extraCapability of ["text.gemma.resolved", "text.qwen.resolved"]) {
        const enabled = capabilityIsEnabled(settings.capabilityRegistry, extraCapability);
        capabilities[extraCapability] = enabled;
        if (!enabled) {
          readiness = readiness === "unavailable" ? readiness : "blocked";
          readinessReason = `${extraCapability} is required for identity-to-value resolution.`;
          blockers.push({ code: "CAPABILITY_DISABLED", message: readinessReason, stageId: stage.stageId, action: stage.actionId });
        }
      }
    }
    return { ...stage, readiness, ...(readinessReason ? { readinessReason } : {}) };
  });

  const addStageBlocker = (stageId: string, code: string, message: string) => {
    if (blockers.some((item) => item.stageId === stageId && item.code === code)) return;
    blockers.push({ code, message, stageId });
    const row = route.find((item) => item.stageId === stageId);
    if (row && row.readiness !== "unavailable") { row.readiness = "blocked"; row.readinessReason = message; }
  };
  const mergeValidation = validateUserScenarioDefinition({ ...base, stages: allStages });
  for (const stage of allStages.filter((item) => ["data.merge", "data.intersection", "data.difference", "text.limit", "text.assemble", "data.split", "data.select"].includes(item.actionId))) {
    for (const issue of mergeValidation.filter((message) => message.startsWith(`Stage ${stage.stageId} `))) {
      const code = stage.actionId === "data.merge" ? "MERGE_INPUT_INVALID"
        : ["data.intersection", "data.difference"].includes(stage.actionId) ? "DATA_OPERATION_INPUT_INVALID"
          : stage.actionId === "data.split" ? "DATA_SPLIT_INPUT_INVALID"
            : stage.actionId === "data.select" ? "DATA_SELECT_INPUT_INVALID" : "TEXT_OPERATION_INPUT_INVALID";
      addStageBlocker(stage.stageId, code, issue);
    }
  }
  const stagePosition = new Map(allStages.map((stage, index) => [stage.stageId, index]));
  for (const [index, stage] of allStages.entries()) {
    if (stage.actionId === "llm.advisor" && settings.provider !== "ollama") addStageBlocker(stage.stageId, "LLM_ADVISOR_LOCAL_OLLAMA_REQUIRED", "This advisor uses only the configured local Ollama provider; select Ollama in Settings. No cloud fallback is available.");
    if (stage.requiredForGoal && stage.failurePolicy === "continue") addStageBlocker(stage.stageId, "REQUIRED_STAGE_CANNOT_CONTINUE", "A required stage cannot use the continue-on-failure policy. Mark it optional or fail the run.");
    for (const binding of stage.inputBindings) {
      if (binding.from.startsWith("stage:")) {
        const sourceId = binding.from.slice("stage:".length);
        const sourceIndex = stagePosition.get(sourceId);
        if (sourceIndex === undefined) addStageBlocker(stage.stageId, "DEPENDENCY_SOURCE_MISSING", `Input '${binding.name}' refers to a missing stage.`);
        else if (sourceIndex >= index) addStageBlocker(stage.stageId, "DEPENDENCY_ORDER_INVALID", `Input '${binding.name}' must refer to an earlier stage; execution-order links do not provide data.`);
        else if (binding.port !== "order" && !allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result"))) addStageBlocker(stage.stageId, "DEPENDENCY_PORT_MISSING", `Input '${binding.name}' refers to an output port the source stage does not produce.`);
        else if (binding.port !== "order") {
          const sourceAction = allStages[sourceIndex].actionId;
          const compatible = ["a", "b"].includes(binding.name) && ["data.intersection", "data.difference"].includes(stage.actionId) ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server"].includes(sourceAction)
            : binding.name === "sources" && stage.actionId === "data.merge" ? allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && ["parameter-bank", "record-set", "brief", "text"].includes(output.kind))
            : binding.name === "steps" && stage.actionId === "llm.advisor" ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server", "text_features.build", "text_features.describe_llm", "text_features.reverse_query", "brief.from_template", "brief.from_crystal", "audio.describe.lfm3", "audio.transcribe.lfm3", "brief.combine_segment_texts", "text.assemble", "data.merge", "data.intersection", "data.difference", "data.filter", "data.count", "data.select", "flow.join", "flowmusic.export", "result.bundle"].includes(sourceAction)
            : binding.name === "question" && stage.actionId === "llm.advisor" ? ["brief.from_template", "brief.from_crystal", "text.limit", "text.assemble", "audio.describe.lfm3", "audio.transcribe.lfm3", "text_features.describe_llm", "text_features.reverse_query", "brief.combine_segment_texts"].includes(sourceAction)
            : binding.name === "segmentPlan" ? sourceAction === "audio.segment"
            : binding.name === "anchors" && stage.actionId === "audio.describe_gaps.lfm3" ? sourceAction === "text_features.describe_llm"
            : binding.name === "text" && stage.actionId === "text.limit" ? ["brief.from_crystal", "brief.from_template", "text.limit", "text.assemble", "llm.advisor"].includes(sourceAction)
              : binding.name === "parts" && stage.actionId === "text.assemble" ? ["brief.from_crystal", "brief.from_template", "brief.combine_segment_texts", "text.limit", "text.assemble"].includes(sourceAction)
            : binding.name === "source" && stage.actionId === "result.bundle" ? allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && output.kind === "parameter-bank")
            : binding.name === "export" && stage.actionId === "result.bundle" ? allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && output.kind === "automation-export")
            : binding.name === "sources" && stage.actionId === "result.export_files" ? allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && ["parameter-bank", "brief", "flowmusic-timeline", "flowmusic-timeline-phantom"].includes(output.kind))
            : binding.name === "description" && stage.actionId === "result.bundle" ? allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && ["description", "natural-description", "gap-descriptions", "transcription"].includes(output.kind))
            : binding.name === "brief" ? ["brief.from_crystal", "brief.from_template", "audio.describe.lfm3", "audio.transcribe.lfm3", "text_features.reverse_query", "brief.combine_segment_texts", "text.assemble"].includes(sourceAction)
              || sourceAction === "data.merge" && allStages[sourceIndex].outputDefinitions.some((output) => output.port === (binding.port ?? "result") && ["brief", "text"].includes(output.kind))
            : binding.name === "snapshot" ? sourceAction === "text_features.build"
              : binding.name.startsWith("source") && stage.actionId === "brief.combine_segment_texts" ? ["text_features.reverse_query", "text_features.describe_llm", "text_features.build", "audio.describe_gaps.lfm3"].includes(sourceAction)
              : binding.name === "identityBank" ? sourceAction === (stage.actionId === "text.gemma.resolved" ? "text.gemma.awtd" : "audio.gemma.awtd")
                : binding.name === "clapBank" ? stage.actionId === "audio.gemma.resolved" && sourceAction === "audio.clap.resolved"
                : binding.name === "qwenAnchors" ? ["text.gemma.resolved", "audio.gemma.resolved"].includes(stage.actionId) && sourceAction === "text.qwen.resolved"
                : binding.name === "identityBankB" ? stage.actionId === "text.gemma.resolved" && sourceAction === "text.gemma.awtd"
                : binding.name === "stage1" ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved"].includes(sourceAction)
                  : binding.name.startsWith("source") && stage.actionId === "stage2.client" ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved"].includes(sourceAction)
                    : binding.name.startsWith("parameterBank") && stage.actionId === "text_features.build" ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server"].includes(sourceAction)
                      : true;
          if (!compatible) addStageBlocker(stage.stageId, "DEPENDENCY_SCHEMA_INCOMPATIBLE", `Input '${binding.name}' cannot consume the result produced by ${sourceAction}.`);
        }
      } else if (binding.from.startsWith("external:")) {
        const externalName = binding.from.slice("external:".length);
        if (externalName === "selectedArtifactIds" && binding.name === "sources" && stage.actionId === "result.export_files") {
          if (inputs.selectedArtifactIds?.length && inputs.selectedArtifactIds.some((id) => !/^[\w-]{1,100}$/u.test(id))) addStageBlocker(stage.stageId, "EXPORT_SOURCE_ID_INVALID", "Selected result-export sources contain an invalid artifact ID.");
        } else if (externalName === "brief" && acceptsExternalBrief
          && (binding.port === undefined || binding.port === "result")
          && ((binding.name === "brief" && (needsBrief(stage.actionId) || stage.actionId === "audio.gemma.awtd"))
            || (binding.name === "parts" && stage.actionId === "text.assemble"))) {
          // The Brief is an explicit scenario input, resolved from plan.externalInputs at execution time.
        } else if (externalName !== "audioRange") addStageBlocker(stage.stageId, "EXTERNAL_INPUT_UNKNOWN", `Input '${binding.name}' refers to an unsupported external input.`);
        else if (binding.name !== "audioRange" || stage.actionId !== "audio.segment") addStageBlocker(stage.stageId, "EXTERNAL_INPUT_SCHEMA_INCOMPATIBLE", `External audio range cannot be bound to '${binding.name}' on ${stage.actionId}.`);
      }
    }
    const dataSources = stage.inputBindings.filter((binding) => binding.port !== "order" && binding.from.startsWith("stage:")).map((binding) => allStages[stagePosition.get(binding.from.slice(6)) ?? -1]).filter(Boolean);
    if (stage.actionId === "audio.describe_gaps.lfm3") {
      if (!dataSources.some((source) => source.actionId === "text_features.describe_llm" && stage.inputBindings.some((binding) => binding.name === "anchors" && binding.from === `stage:${source.stageId}`))) {
        addStageBlocker(stage.stageId, "GAP_ANCHORS_REQUIRED", "Center gap descriptions need a bound per-node Describe features result as their left/right text anchors.");
      }
      const requestedClip = Number(stage.settings.effective.gapClipSeconds ?? 8);
      if (!Number.isFinite(requestedClip) || requestedClip < 0.25 || requestedClip > 30) addStageBlocker(stage.stageId, "GAP_CLIP_DURATION_INVALID", "Central audio clip duration must be between 0.25 and 30 seconds.");
    }
    if (stage.actionId === "stage2.client" && !dataSources.some((source) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved"].includes(source.actionId) && stage.inputBindings.some((binding) => binding.port !== "order" && binding.from === `stage:${source.stageId}` && binding.name.startsWith("source")))) {
      addStageBlocker(stage.stageId, "CLIENT_STAGE2_INPUT_REQUIRED", "Select at least one earlier text, CLAP, or SigLIP parameter bank for client Stage-2.");
    }
    if (stage.actionId === "stage2.server" && !dataSources.some((source) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved"].includes(source.actionId) && stage.inputBindings.some((binding) => binding.port !== "order" && binding.from === `stage:${source.stageId}` && binding.name === "stage1"))) {
      addStageBlocker(stage.stageId, "SERVER_STAGE2_SEED_REQUIRED", "Select an earlier Qwen or Gemma text parameter bank as a Stage-1 seed.");
    }
    if (stage.actionId === "flowmusic.export") {
      const clapWeight = stage.settings.effective.clapWeight ?? stage.settings.requested.clapWeight;
      if (clapWeight !== undefined && (typeof clapWeight !== "number" || !Number.isFinite(clapWeight) || clapWeight < 0 || clapWeight > 1)) {
        addStageBlocker(stage.stageId, "FLOWMUSIC_CLAP_WEIGHT_INVALID", "CLAP weight must be a finite number between 0 and 1.");
      }
      for (const key of ["blend", "vocalMatrix"] as const) {
        const value = stage.settings.effective[key] ?? stage.settings.requested[key];
        if (value !== undefined && typeof value !== "boolean") addStageBlocker(stage.stageId, "FLOWMUSIC_BOOLEAN_SETTING_INVALID", `${key} must be true or false.`);
      }
      const bankBindings = stage.inputBindings.filter((binding) => binding.port !== "order" && binding.name === "banks");
      const bankActions = bankBindings.map((binding) => allStages.find((source) => binding.from === `stage:${source.stageId}`)?.actionId);
      const planBindings = stage.inputBindings.filter((binding) => binding.port !== "order" && binding.name === "segmentPlan");
      const hasValidPlan = planBindings.length === 1 && allStages.some((source) => source.actionId === "audio.segment" && planBindings[0]?.from === `stage:${source.stageId}`);
      const schemaVersion = stage.settings.effective.schemaVersion ?? stage.settings.requested.schemaVersion;
      const windowSources = new Set(["audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved"]);
      const globalSources = new Set(["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved"]);
      const validBankActions = bankActions.every((action) => windowSources.has(String(action)) || (schemaVersion === 2 && globalSources.has(String(action))));
      const hasWindowSource = bankActions.some((action) => windowSources.has(String(action)));
      const validBankContract = schemaVersion === 2
        ? bankActions.length > 0 && validBankActions && hasWindowSource
        : bankActions.length === 2 && bankActions[0] === "audio.clap.resolved" && bankActions[1] === "spec.siglip.resolved";
      if (!hasValidPlan || !validBankContract) {
        addStageBlocker(stage.stageId, "FLOWMUSIC_BINDINGS_INVALID", schemaVersion === 2
          ? "Bind one audio.segment plan, at least one supported windowed source (CLAP, SigLIP, or Gemma audio), and only supported V2 windowed/global Timeline banks."
          : "Bind one audio.segment plan, then exactly two per-window banks in order: CLAP first and SigLIP second.");
      }
    }
    if (stage.actionId === "text_features.build" && !(snapshot?.parameters?.length) && !dataSources.some((source) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server"].includes(source.actionId) && stage.inputBindings.some((binding) => binding.port !== "order" && binding.from === `stage:${source.stageId}` && binding.name.startsWith("parameterBank")))) {
      addStageBlocker(stage.stageId, "TEXT_FEATURE_SOURCE_REQUIRED", "Select completed parameter-bank artifacts or select source artifacts from run history before building text features.");
    }
    if (["text_features.compare_rankings", "text_features.describe_llm", "text_features.reverse_query"].includes(stage.actionId) && !dataSources.some((source) => source.actionId === "text_features.build" && stage.inputBindings.some((binding) => binding.port !== "order" && binding.from === `stage:${source.stageId}` && binding.name === "snapshot"))) {
      addStageBlocker(stage.stageId, "TEXT_FEATURE_SNAPSHOT_REQUIRED", "Select an earlier Build text features stage as the snapshot input.");
    }
    const matchingIdentityAction = stage.actionId === "text.gemma.resolved" ? "text.gemma.awtd" : "audio.gemma.awtd";
    const hasIdentityA = dataSources.some((source) => source.actionId === matchingIdentityAction && stage.inputBindings.some((binding) => binding.name === "identityBank" && binding.port !== "order" && binding.from === `stage:${source.stageId}`));
    if (["text.gemma.resolved", "audio.gemma.resolved"].includes(stage.actionId) && !hasIdentityA) {
      addStageBlocker(stage.stageId, "GEMMA_IDENTITY_REQUIRED", "Resolved Gemma values require the matching earlier AWTD identity bank.");
    }
    if (stage.actionId === "text.gemma.resolved" && snapshot?.searchMode === "transition" && !dataSources.some((source) => source.actionId === "text.gemma.awtd" && stage.inputBindings.some((binding) => binding.name === "identityBankB" && binding.port !== "order" && binding.from === `stage:${source.stageId}`))) {
      addStageBlocker(stage.stageId, "GEMMA_TRANSITION_SECOND_IDENTITY_REQUIRED", "Gemma Transition Resolved requires the Query B AWTD artifact as a separate data input.");
    }
    if (needsBrief(stage.actionId) && !selectedBrief) {
    const hasDerivedBrief = dataSources.some((source) => ["brief.from_crystal", "brief.from_template", "audio.describe.lfm3", "audio.transcribe.lfm3", "text_features.reverse_query", "brief.combine_segment_texts", "text.assemble"].includes(source.actionId));
      if (!hasDerivedBrief) addStageBlocker(stage.stageId, "BRIEF_DATA_BINDING_REQUIRED", "This search has no explicit Brief input or earlier stage that produces a Brief.");
    }
  }

  if (inputs.audioRange && !inputs.audioRange.assetId) blockers.push({ code: "AUDIO_RANGE_UNBOUND", message: "Audio range must be attached to a persistent audio asset." });
  const durationSeconds = inputs.audioRange?.durationSeconds ?? null;
  const segmentRequest = (overrides.segment as Record<string, unknown> | undefined) ?? segmentProducer?.settings.effective ?? {};
  const countLimit = Number(segmentRequest.maximumCount ?? AUTOMATION_POLICY.defaultSegmentMaximum);
  const intervalSeconds = Number(segmentRequest.intervalSeconds ?? AUTOMATION_POLICY.defaultSegmentIntervalSeconds);
  const countMode = segmentRequest.countMode === "exact" ? "exact" : segmentRequest.countMode === "automatic" ? "automatic" : "at_most";
  const requestedCount = Number(segmentRequest.requestedCount ?? countLimit);
  const estimatedCount = usesNodes && durationSeconds !== null
    ? countMode === "exact" ? Math.max(1, Math.min(AUTOMATION_POLICY.maximumSegmentCount, Math.trunc(requestedCount))) : Math.max(1, Math.min(AUTOMATION_POLICY.maximumSegmentCount, Math.trunc(countLimit), Math.ceil(durationSeconds / Math.max(0.1, intervalSeconds))))
    : null;
  const requestedTopK = Number(overrides.topK ?? inputs.workspaceSnapshot?.topK ?? base.defaultSettings.topK ?? AUTOMATION_POLICY.defaultTopK);
  const topKDecision = resolveAutomationTopK({ requested: requestedTopK, automatic: inputs.workspaceSnapshot?.autoTopK === true, requestCount: usesNodes ? estimatedCount ?? 1 : 1 });
  const actionSettingsOverrides = overrides.actionSettings && typeof overrides.actionSettings === "object" && !Array.isArray(overrides.actionSettings)
    ? overrides.actionSettings as Record<string, Record<string, unknown>>
    : {};
  const explicitGemmaAudioTopKScenarioIds = new Set([
    "audio_to_brief_stage2",
    "brief_to_stage2",
    "audio_and_brief_stage2",
  ]);
  for (const stage of allStages) {
    if (stage.actionId === "flowmusic.phantom.limit") {
      const requestedLimit = Number(actionSettingsOverrides[stage.actionId]?.maxCodePoints ?? stage.settings.requested.maxCodePoints ?? stage.settings.effective.maxCodePoints ?? 32_000);
      stage.settings = { ...stage.settings, requested: { ...stage.settings.requested, maxCodePoints: requestedLimit }, effective: { ...stage.settings.effective, maxCodePoints: requestedLimit }, origin: actionSettingsOverrides[stage.actionId]?.maxCodePoints !== undefined ? "manual" : stage.settings.origin };
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 32_000) blockers.push({ code: "FLOWMUSIC_PHANTOM_CHARACTER_LIMIT_INVALID", message: "Maximum characters must be a whole number from 1 to 32000 Unicode code points.", stageId: stage.stageId, action: stage.actionId });
    }
    if (stage.actionId === "audio.gemma.awtd" || stage.actionId === "audio.gemma.resolved") {
      const rawOverride = actionSettingsOverrides[stage.actionId] ?? {};
      const preserveScenarioTopK = explicitGemmaAudioTopKScenarioIds.has(base.id)
        && typeof stage.settings.requested.topK === "number";
      const runOverride = {
        ...(typeof rawOverride.topK === "number" ? { topK: rawOverride.topK } : !preserveScenarioTopK && typeof overrides.topK === "number" ? { topK: overrides.topK } : {}),
        ...(typeof rawOverride.chunkSeconds === "number" ? { chunkSeconds: rawOverride.chunkSeconds } : {}),
        ...(typeof rawOverride.overlapSeconds === "number" ? { overlapSeconds: rawOverride.overlapSeconds } : {}),
      };
      const resolved = resolveGemmaAudioSettings({
        runOverride,
        scenarioRequested: stage.settings.requested,
        scenarioEffective: stage.settings.effective,
        scenarioDefaultTopK: Number(base.defaultSettings.topK ?? GEMMA_AUDIO_DEFAULT_SETTINGS.topK),
      });
      const stageTopKDecision = resolveAutomationTopK({ requested: resolved.settings.topK, automatic: inputs.workspaceSnapshot?.autoTopK === true, requestCount: usesNodes ? estimatedCount ?? 1 : 1 });
      const effective = { ...resolved.settings, topK: stageTopKDecision.effective };
      const settingsError = validateGemmaAudioSettings(effective);
      stage.settings = {
        ...stage.settings,
        effective: { ...stage.settings.effective, ...effective },
        resolvedFrom: { ...resolved.source, topK: resolved.source.topK },
      };
      if (settingsError) blockers.push({ code: "GEMMA_AUDIO_SETTINGS_INVALID", message: settingsError, stageId: stage.stageId, action: stage.actionId });
      continue;
    }
    const stageTopK = Number(stage.settings.requested.topK ?? requestedTopK);
    const stageTopKDecision = resolveAutomationTopK({ requested: stageTopK, automatic: inputs.workspaceSnapshot?.autoTopK === true, requestCount: usesNodes ? estimatedCount ?? 1 : 1 });
    stage.settings.requested = { ...stage.settings.requested, topK: stageTopK };
    stage.settings.effective = { ...stage.settings.effective, topK: stageTopKDecision.effective };
    stage.settings.origin = stage.settings.origin === "manual" ? "manual" : stageTopKDecision.origin;
  }
  for (const item of route) {
    const resolved = allStages.find((stage) => stage.stageId === item.stageId);
    if (!resolved) continue;
    item.settings = resolved.settings;
    const invalidSettings = blockers.find((blocker) => blocker.stageId === item.stageId && blocker.code === "GEMMA_AUDIO_SETTINGS_INVALID");
    if (invalidSettings) { item.readiness = "blocked"; item.readinessReason = invalidSettings.message; }
  }
  for (const stage of allStages) {
    const indexKinds = ACTION_INDEXES[stage.actionId] ?? (stage.actionId.startsWith("text.") ? ["composite"] : []);
    const bindings = indexKinds.map((kind) => {
      const artifact = audit.artifacts.find((item) => item.kind === kind);
      return { kind, model: artifact?.model ?? (kind === "composite" ? embeddingModel : null), fingerprint: artifact?.fingerprint ?? null };
    });
    const modelId = bindings.map((item) => `${item.kind}:${item.model ?? "missing"}`).join("|") || null;
    const fingerprint = bindings.map((item) => `${item.kind}:${item.fingerprint ?? "missing"}`).join("|") || null;
    const unit = ["audio.clap.resolved", "spec.siglip.resolved", "audio.extract_acoustics", "audio.analyze"].includes(stage.actionId) ? "window" : stage.actionId === "audio.gemma.awtd" || stage.actionId === "audio.gemma.resolved" ? "audio_chunk" : "call";
    const metricClass = sha({ actionId: stage.actionId, modelId, fingerprint, unit, transition: snapshot?.searchMode === "transition" && stage.actionId.startsWith("text.") });
    stage.settings.effective = { ...stage.settings.effective, metricClass, metricUnit: unit, metricModel: modelId, metricFingerprint: fingerprint };
  }
  if (!inputs.brief && base.id === "crystal-to-text") warnings.push("Crystal choice is a preparation stage and will be recorded before text retrieval.");

  const dependencyRows = allStages.flatMap((stage) => stage.inputBindings.filter((binding) => binding.from.startsWith("stage:")).map((binding) => ({ from: binding.from.slice(6), to: stage.stageId, kind: binding.port === "order" ? "order" as const : "data" as const, ...(binding.port === "order" ? {} : { port: binding.port }) })));
  const historicalAttempts = await db.automationAttempt.findMany({ where: { status: "succeeded" }, orderBy: { finishedAt: "desc" }, take: 500, include: { stage: { select: { actionId: true } } } });
  const samplesByClass = new Map<string, Array<{ perUnit: number; duration: number; units: number }>>();
  for (const attempt of historicalAttempts) {
    try {
      const config = JSON.parse(attempt.effectiveConfigJson) as Record<string, unknown>;
      const metrics = JSON.parse(attempt.metricsJson ?? "{}") as Record<string, unknown>;
      const metricClass = String(config.metricClass ?? metrics.metricClass ?? "");
      const duration = Number(metrics.wallDurationMs);
      const units = Math.max(1, Number(metrics.workUnits ?? 1));
      if (!metricClass || !Number.isFinite(duration) || duration <= 0) continue;
      const list = samplesByClass.get(metricClass) ?? [];
      list.push({ perUnit: duration / units, duration, units }); samplesByClass.set(metricClass, list);
    } catch { /* Ignore legacy attempts without compatible metrics. */ }
  }
  const workUnitsFor = (stage: AutomationStageDefinition) => {
    if (["audio.clap.resolved", "spec.siglip.resolved", "audio.extract_acoustics", "audio.analyze"].includes(stage.actionId)) return Math.max(1, estimatedCount ?? 1);
    if (["audio.gemma.awtd", "audio.gemma.resolved"].includes(stage.actionId)) return Math.max(1, Math.ceil((durationSeconds ?? 1) / 20));
    if (stage.actionId.startsWith("text.") && snapshot?.searchMode === "transition") return 2;
    return 1;
  };
  const forecasts = allStages.map((stage) => {
    const metricClass = String(stage.settings.effective.metricClass ?? "");
    const samples = samplesByClass.get(metricClass) ?? [];
    if (!samples.length) return { stageId: stage.stageId, seconds: null as number | null, lowSeconds: null as number | null, highSeconds: null as number | null, sampleCount: 0, workUnits: workUnitsFor(stage), basis: "unknown" as const };
    const sorted = samples.map((sample) => sample.perUnit).sort((a, b) => a - b);
    const percentile = (ratio: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
    const units = workUnitsFor(stage);
    return { stageId: stage.stageId, seconds: percentile(0.5) * units / 1000, lowSeconds: percentile(0.25) * units / 1000, highSeconds: percentile(0.75) * units / 1000, sampleCount: samples.length, workUnits: units, basis: "history" as const };
  });
  const knownForecasts = forecasts.filter((forecast) => forecast.seconds !== null);
  const estimatedExecutionSeconds = knownForecasts.reduce((sum, item) => sum + (item.seconds ?? 0), 0);
  const unknownStageCount = forecasts.length - knownForecasts.length;
  const estimateConfidence = knownForecasts.length === 0 ? "unknown" as const : unknownStageCount > 0 || knownForecasts.some((item) => item.sampleCount < 3) ? "low" as const : knownForecasts.some((item) => item.sampleCount < 10) ? "medium" as const : "high" as const;
  const document = {
    schemaVersion: 1, id: randomUUID(), scenarioRef: { id: base.id, version: base.version }, goal: base.goal,
    externalInputs: inputs,
    searchContext: { ...(inputs.workspaceSnapshot ?? {}), topK: topKDecision.effective, topKRequested: topKDecision.requested, topKOrigin: topKDecision.origin, topKReason: topKDecision.reason, ...(Object.keys(overrides).length ? { overrides } : {}) },
    modelBindings: { textIndex: { indexId: textIndex, modelId: embeddingModel, registryOrigin: "current-capability-registry" }, selectedActionIndexes: Object.fromEntries([...new Set(allStages.flatMap((stage) => ACTION_INDEXES[stage.actionId] ?? []))].map((kind) => { const index = audit.artifacts.find((item) => item.kind === kind); return [kind, { kind, status: indexStatuses[kind] ?? "missing", modelId: index?.model ?? null, fingerprint: index?.fingerprint ?? null }]; })) }, preparationPolicies: base.preparationPolicies, stages: allStages, dependencies: dependencyRows,
    resourcePolicies: { concurrency: "single-active-run", modelSlot: "shared", onBusy: "wait-cancellable" },
    budgetPolicies: { segmentCount: estimatedCount, textLlmSampleLimit: textSampleLimit, topK: topKDecision.effective, topKRequested: topKDecision.requested, topKOrigin: topKDecision.origin, topKReason: topKDecision.reason, candidateBudget: AUTOMATION_POLICY.candidateBudget },
    resultRequirements: base.requiredResults, previewEstimates: { durationSeconds, segmentCount: estimatedCount, estimatedExecutionSeconds: knownForecasts.length ? estimatedExecutionSeconds : null, unknownStageCount, confidence: estimateConfidence, forecasts },
    fingerprint: "" as string, createdAt: new Date().toISOString(),
  };
  const fingerprint = sha({ ...document, id: "", createdAt: "", fingerprint: "" });
  const plan: AutomationPlanDocument = { ...document, fingerprint };
  return { scenario: { id: base.id, version: base.version, title: base.title, description: base.description, goal: base.goal }, plan, route, blockers, warnings, estimates: { stageCount: allStages.length, segmentCount: estimatedCount, durationSeconds, eta: knownForecasts.length ? estimatedExecutionSeconds : null, confidence: estimateConfidence, unknownStageCount, forecasts }, readiness: { capabilities, indexes: indexStatuses } };
}

export function validateScenarioDefinition(input: AutomationScenarioDefinition): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const stage of input.stages) {
    if (!stage.stageId.trim() || ids.has(stage.stageId)) issues.push(`Duplicate or empty stageId: ${stage.stageId || "(empty)"}`);
    ids.add(stage.stageId);
    if (!stage.actionId) issues.push(`Stage ${stage.stageId} has no actionId.`);
  }
  for (const stage of input.stages) for (const binding of stage.inputBindings) if (binding.from.startsWith("stage:") && !ids.has(binding.from.slice(6))) issues.push(`Stage ${stage.stageId} references missing stage ${binding.from.slice(6)}.`);
  const graph = new Map(input.stages.map((stage) => [stage.stageId, stage.inputBindings.filter((binding) => binding.from.startsWith("stage:")).map((binding) => binding.from.slice(6))]));
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): boolean => { if (visiting.has(id)) return false; if (visited.has(id)) return true; visiting.add(id); for (const next of graph.get(id) ?? []) if (!visit(next)) return false; visiting.delete(id); visited.add(id); return true; };
  for (const id of graph.keys()) if (!visit(id)) { issues.push("Scenario dependencies contain a cycle."); break; }
  return issues;
}
