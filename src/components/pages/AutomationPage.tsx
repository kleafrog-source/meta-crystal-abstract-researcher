"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRef } from "react";
import Uppy from "@uppy/core";
import XHRUpload from "@uppy/xhr-upload";
import { useRouter } from "next/navigation";
import { Eye, ListChecks, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useUiText } from "@/lib/ui-i18n";
import { AUTOMATION_ACTION_IDS, AUTOMATION_SCENARIO_PACKAGE_FORMAT, type AutomationActionId, type AutomationScenarioDefinition, type AutomationStageDefinition, type AutomationScenarioPackage } from "@/lib/am-stage-automation/contracts";
import { useRagV3Store } from "@/store/rag-v3-store";
import { ACOUSTIC_DOMAIN_LAYERS } from "@/lib/domain-layers";
import { DEFAULT_INSTRUCTION_SLOTS, toInstructionContext, type InstructionSlot } from "@/lib/rag-v3/instruction-support";
import { AUTOMATION_POLICY } from "@/lib/am-stage-automation/policies";
import { ACTION_SUPPORTED } from "@/lib/am-stage-automation/catalog";
import { canConnectMergeSource, cloneStagesForScenarioEditor, makeDraftStageId, moveDraftStage as moveDraftStageOrder, outputDefinitionsForOperatorSettings, removeDraftStage, updateAutomationSourceBinding, updateDataOperatorSettings, updateFlowJoinPolicies, updateFlowOperatorSettings, updateMergeSourceBinding } from "@/lib/am-stage-automation/scenario-editor";
import type { ActiveParameter } from "@/lib/rag-v3/types";
import { selectTextLlmSegments } from "@/lib/am-stage-automation/segment-sampling";
import { AutomationGraphCanvas } from "@/components/pages/AutomationGraphCanvas";
import { AutomationFlowSettings } from "@/components/pages/AutomationFlowSettings";
import { AutomationDataSettings } from "@/components/pages/AutomationDataSettings";
import { AutomationJoinSettings } from "@/components/pages/AutomationJoinSettings";
import { AutomationAdvisorSettings } from "@/components/pages/AutomationAdvisorSettings";
import { AutomationFlowmusicSettings } from "@/components/pages/AutomationFlowmusicSettings";
import { AutomationSpecialArtifactView } from "@/components/pages/AutomationSpecialArtifactView";
import { AutomationRunResultHandoff } from "@/components/am-stage/AutomationRunResultHandoff";
import { VramSchedulerStatus } from "@/components/am-stage/VramSchedulerStatus";
import { buildAutomationGraph, compatibleOutputPortForTarget, portsForStage } from "@/lib/am-stage-automation/typed-graph";
import { formatAutomationTimestamp } from "@/lib/am-stage-automation/format-time";
import { RunSelectionGuard } from "@/lib/am-stage-automation/run-selection-guard";
import { dataSelectAcceptsInputKind } from "@/lib/am-stage-automation/data-select";
import { AutomationNodeflowEditor } from "@/components/am-stage-automation/flow-editor/AutomationNodeflowEditor";
import { validateTypedAutomationGraph } from "@/lib/am-stage-automation/typed-graph";
import { serializeNodeflowScenario } from "@/components/am-stage-automation/flow-editor/scenario-serializer";
import { buildScenarioOverviewPackage, stringifyScenarioCatalogPackage } from "@/lib/am-stage-automation/scenario-analysis-export";
import { GEMMA_AUDIO_DEFAULT_SETTINGS, validateGemmaAudioSettings, type GemmaAudioSettings } from "@/lib/gemma-audio-settings";
import { validatePhantomAudioSettings, type PhantomAudioSettings } from "@/lib/am-stage-automation/phantom-audio";

type ScenarioRow = { id: string; origin: string; title: string; description: string; version: number; archived: boolean; definition: AutomationScenarioDefinition | null };
const PRIORITY_SCENARIO_IDS = ["audio_to_brief_stage2", "brief_to_stage2", "audio_and_brief_stage2", "phantom-audio-text-timeline-v3"] as const;
const SCENARIO_PRIORITY = new Map<string, number>(PRIORITY_SCENARIO_IDS.map((id, index) => [id, index]));
const compareScenarioPriority = (left: ScenarioRow, right: ScenarioRow) =>
  (SCENARIO_PRIORITY.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (SCENARIO_PRIORITY.get(right.id) ?? Number.MAX_SAFE_INTEGER)
  || left.title.localeCompare(right.title);
export type AutomationStageInputs = { assetId: string | null; audioName?: string; audioDurationSeconds: number; rangeStart: number; rangeEnd: number; brief: string; domainLayers: string[]; gemmaAudioSettings: GemmaAudioSettings };
type Preview = { scenario: { title: string; description: string }; route: Array<{ stageId: string; actionId: string; title: string; role: string; requiredForGoal: boolean; outputDefinitions: Array<{ kind: string; required: boolean }>; settings: { requested: Record<string, unknown>; effective: Record<string, unknown>; origin: string; resolvedFrom?: Record<string, string> }; readiness: string; readinessReason?: string }>; blockers: Array<{ code: string; message: string }>; warnings: string[]; estimates: { stageCount: number; segmentCount: number | null; durationSeconds: number | null; eta: number | null; confidence: "unknown" | "low" | "medium" | "high"; unknownStageCount?: number; forecasts?: Array<{ stageId: string; seconds: number | null; lowSeconds: number | null; highSeconds: number | null; sampleCount: number; workUnits: number; basis: string }> } };
type Run = { id: string; title: string; status: string; scenarioId: string | null; plan?: { scenarioRef: { id: string; version: number }; externalInputs: { brief?: string; assetId?: string; audioName?: string; audioDurationSeconds?: number; audioRange?: { startSeconds: number; endSeconds: number; durationSeconds: number; assetId: string }; briefAssembly?: { sources: { reverseQuery: boolean; interpretations: boolean; textFeatures: boolean; trackDraft: boolean; gapDescriptions?: boolean }; executor: "freellmapi" | "ollama_settings" | "ollama_model"; model?: string; trackDraft?: StageTrackDraft } }; stages?: Array<Pick<AutomationStageDefinition, "stageId" | "actionId" | "settings">>; budgetPolicies?: { topK?: number } }; stages: Array<{ id: string; stageId: string; actionId: string; status: string; successfulAttemptId: string | null; attempts: Array<{ id?: string; attemptNumber: number; status: string; error: { message?: string } | null }>; nodeCheckpoints?: Array<{ id: string; payload: { data?: Record<string, unknown> } }>; artifacts: Array<{ id: string; attemptId: string; kind: string; bankId: string | null; pass?: string | null; validity?: string; payload: { schemaVersion: number; kind?: string; actionId?: string; bankId?: string; pass?: string; validity?: string; inputRefs?: string[]; modelBinding?: Record<string, unknown>; effectiveSettings?: Record<string, unknown>; data?: unknown; warnings?: string[]; segmentRefs?: unknown[] } }> }>; events: Array<{ sequence: number; type: string; stageId: string | null; payload: unknown }>; lastErrorSummary: string | null };
type Audio = { id: string; filename: string | null; mimeType?: string | null; durationSeconds: number | null; sizeBytes: number; contentHash?: string; availabilityStatus?: string };
type AudioSource = Audio & { createdAt: string; references: number };
type ImportSource = { name: string; sizeBytes: number; mimeType: string; modifiedAt: string };
type StageSessionSummary = { id: string; title: string; updated_at: string };
type StageTrackDraft = { sessionId: string; language: "en" | "ru"; text: string; snapshotUpdatedAt: string };
type Crystal = { id: string; code: string; combination: string; combinationShort?: string };
const ACTION_LABELS: Record<AutomationActionId, string> = {
  "brief.from_crystal": "Brief from selected crystal", "brief.from_template": "Brief from template", "text.limit": "Limit text", "text.assemble": "Assemble text parts", "audio.analyze": "Analyze audio", "audio.segment": "Prepare audio windows",
  "text.qwen.resolved": "Qwen text search", "text.gemma.awtd": "Gemma text identity search", "text.gemma.resolved": "Gemma text values", "audio.clap.resolved": "CLAP audio search", "spec.siglip.resolved": "SigLIP spectrogram search", "audio.gemma.awtd": "Gemma audio identity search", "audio.gemma.resolved": "Gemma audio values",
  "stage2.client": "Client Stage-2 smoothing", "stage2.server": "Server Stage-2 retrieval", "audio.describe.lfm3": "LFM3 sound description", "audio.describe_segments.lfm3": "LFM3 sampled window descriptions", "audio.describe_gaps.lfm3": "LFM3 center samples between described nodes", "audio.transcribe.lfm3": "LFM3 speech transcription", "audio.extract_acoustics": "Librosa acoustic features", "audio.detect_indic_language": "Indic language detection", "audio.assess_vocal_timbre": "Vocal timbre assessment", "audio.analyze_helm": "Helm voice analysis (disabled)", "text_features.build": "Build text features", "text_features.compare_rankings": "Compare feature rankings", "text_features.describe_llm": "Describe features", "text_features.reverse_query": "Reverse query", "llm.advisor": "LLM advisor", "brief.combine_segment_texts": "Combine fragment evidence into Brief", "vocal_allocation.search": "Vocal Allocation search", "flowmusic.export": "Export FlowMusic Priority Timeline V2", "flowmusic.limit": "Limit FlowMusic Timeline to 32,000 code points", "data.merge": "Merge compatible banks, records, or text", "data.intersection": "Parameter bank intersection", "data.difference": "Parameter bank difference", "data.filter": "Filter records", "data.count": "Count records", "data.select": "Select / project data", "data.split": "Split rows to overlapping channels", "flow.if": "If / else", "flow.router": "Ordered router", "flow.join": "Join branches", "result.bundle": "Export result bundle", "result.export_files": "Save run results as files",
  "phantom.brief.prepare": "Prepare a Brief for each phantom window (LLM)", "phantom.reconstruct": "Phantom Audio · text-only parameter selection", "flowmusic.phantom.export": "Export FlowMusic Timeline V3 · Phantom", "flowmusic.phantom.limit": "Limit Phantom Timeline to configured code points",
};
const DRAFT_ACTION_IDS = AUTOMATION_ACTION_IDS.filter((action) => ACTION_SUPPORTED.has(action));
const ACTIVE = new Set(["preparing", "running", "stopping"]);
const LEGACY_KEY = "am-stage-automation-library-v1";
const summarizeArtifactPreview = (data: unknown): { recordCount: number | null; preview: string } => {
  const shallow = (value: unknown): string => {
    if (value === null || typeof value !== "object") return String(value);
    if (Array.isArray(value)) return `Array(${value.length})`;
    const keys = Object.keys(value as Record<string, unknown>).slice(0, 5);
    return `{${keys.join(", ")}${Object.keys(value as Record<string, unknown>).length > keys.length ? ", …" : ""}}`;
  };
  if (Array.isArray(data)) return { recordCount: data.length, preview: data.slice(0, 2).map(shallow).join(" · ").slice(0, 180) || "Пустой массив" };
  if (data && typeof data === "object") {
    const entries = Object.entries(data as Record<string, unknown>).slice(0, 5).map(([key, value]) => `${key}: ${shallow(value)}`);
    return { recordCount: null, preview: entries.join(" · ").slice(0, 180) || "Объект без полей" };
  }
  return { recordCount: null, preview: typeof data === "string" ? data.slice(0, 180) : String(data ?? "Нет данных") };
};
const dataSelectSourceAllowed = (stage: AutomationStageDefinition, source: AutomationStageDefinition) =>
  source.outputDefinitions.some((output) => dataSelectAcceptsInputKind(stage.settings.requested.mode, output.kind));
const canDraftConnectSource = (stage: AutomationStageDefinition, source: AutomationStageDefinition, stages: AutomationStageDefinition[]) => {
  if (stage.actionId === "data.merge") return canConnectMergeSource(stage, source, stages);
  const allowedByAction = ["data.intersection", "data.difference"].includes(stage.actionId)
      ? ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.client", "stage2.server"].includes(source.actionId)
      : stage.actionId === "text.limit"
        ? ["brief.from_template", "brief.from_crystal"].includes(source.actionId)
        : stage.actionId === "text.assemble"
          ? ["brief.from_template", "brief.from_crystal", "text.limit", "text.assemble"].includes(source.actionId)
          : stage.actionId === "data.select" ? dataSelectSourceAllowed(stage, source) : true;
  if (!allowedByAction) return false;
  const targetPorts = portsForStage(stage, stages);
  return !targetPorts?.inputs.length || !portsForStage(source, stages)
    || compatibleOutputPortForTarget(stage, source, stages) !== undefined;
};

const START_INPUT_GROUPS = [
  { id: "audio", label: "Аудио (без Brief)" },
  { id: "text", label: "Текст (без аудио)" },
  { id: "audio-text", label: "Аудио + текст" },
] as const;
type StartInputGroupId = typeof START_INPUT_GROUPS[number]["id"];
function startInputGroup(scenario: ScenarioRow): StartInputGroupId {
  const stages = scenario.definition?.stages ?? [];
  const audioIndex = stages.findIndex((stage) => stage.actionId.startsWith("audio.") || stage.actionId.startsWith("spec."));
  if (audioIndex < 0) return "text";
  const textConsumerIds = new Set(["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "stage2.server"]);
  const firstTextConsumer = stages.findIndex((stage) => textConsumerIds.has(stage.actionId));
  if (firstTextConsumer < 0) return "audio";
  const briefProducerIds = new Set(["brief.from_crystal", "brief.from_template", "audio.describe.lfm3", "audio.transcribe.lfm3", "text_features.reverse_query", "brief.combine_segment_texts", "text.assemble"]);
  const hasEarlierBriefProducer = stages.slice(0, firstTextConsumer).some((stage) => briefProducerIds.has(stage.actionId));
  return hasEarlierBriefProducer ? "audio" : "audio-text";
}
function derivesBriefThenSearches(scenario: ScenarioRow): boolean {
  const stages = scenario.definition?.stages ?? [];
  const textSearchIds = new Set(["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "stage2.server"]);
  const producerIds = new Set(["audio.describe.lfm3", "audio.transcribe.lfm3", "brief.combine_segment_texts"]);
  const producerIndex = stages.findIndex((stage) => producerIds.has(stage.actionId));
  return producerIndex >= 0 && stages.slice(producerIndex + 1).some((stage) => textSearchIds.has(stage.actionId));
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

function makeDraftStage(actionId: AutomationActionId, index: number, nonce: string): AutomationStageDefinition {
  const stageId = makeDraftStageId(actionId, index, nonce);
  const operationDefaults = actionId === "data.intersection" ? { valuePolicy: "from_a" }
    : actionId === "data.difference" ? { mode: "a_minus_b" }
      : actionId === "text.limit" ? { maxChars: 1000, unit: "chars", truncation: "ellipsis" }
        : actionId === "text.assemble" ? { template: "", separator: "\\n", missingPolicy: "skip", includeSourceRefs: true, outputKind: "brief" }
        : actionId === "data.filter" ? { rules: [{ field: "similarity", op: "gt", value: 0.5 }] }
        : actionId === "data.count" ? { output: "scalar", groupBy: "none" }
        : actionId === "data.select" ? { mode: "summary", fields: [] }
        : actionId === "data.split" ? { channels: [{ name: "even", rule: { type: "by_index_modulo", modulus: 2, remainder: 0 } }, { name: "odd", rule: { type: "by_index_modulo", modulus: 2, remainder: 1 } }] }
        : actionId === "audio.describe_segments.lfm3" ? { sampleLimit: 3 }
        : actionId === "flow.if" ? { condition: { left: { type: "binding", binding: "input", property: "count" }, op: "gt", right: { type: "literal", value: 5 } } }
        : actionId === "flow.router" ? { mode: "first-match", rules: [{ id: "small", route: "small", title: "Small", condition: { left: { type: "binding", binding: "input", property: "count" }, op: "lt", right: { type: "literal", value: 4 } } }], fallbackRoute: "fallback" }
          : actionId === "flowmusic.export" ? { blend: false, clapWeight: 0.5, vocalMatrix: false }
            : actionId === "flowmusic.limit" ? { limit: 32000 }
        : actionId === "flow.join" ? { policies: [] }
      : {};
  const outputKind: Record<AutomationActionId, string> = {
    "brief.from_crystal": "brief", "brief.from_template": "brief", "text.limit": "text", "text.assemble": "brief", "audio.analyze": "audio-analysis", "audio.segment": "segment-plan",
    "text.qwen.resolved": "parameter-bank", "text.gemma.awtd": "parameter-bank", "text.gemma.resolved": "parameter-bank", "audio.clap.resolved": "parameter-bank", "spec.siglip.resolved": "parameter-bank", "audio.gemma.awtd": "parameter-bank", "audio.gemma.resolved": "parameter-bank", "stage2.client": "parameter-bank", "stage2.server": "parameter-bank",
    "audio.describe.lfm3": "description", "audio.describe_segments.lfm3": "description", "audio.describe_gaps.lfm3": "gap-descriptions", "audio.transcribe.lfm3": "transcription", "audio.extract_acoustics": "acoustic-analysis", "audio.detect_indic_language": "language-analysis", "audio.assess_vocal_timbre": "voice-analysis", "audio.analyze_helm": "helm-analysis",
  "text_features.build": "text-feature-snapshot", "text_features.compare_rankings": "ranking-variants", "text_features.describe_llm": "natural-description", "text_features.reverse_query": "reverse-query", "llm.advisor": "llm-advice", "brief.combine_segment_texts": "brief", "vocal_allocation.search": "vocal-allocation", "flowmusic.export": "flowmusic-timeline", "flowmusic.limit": "flowmusic-timeline", "data.merge": "parameter-bank", "data.intersection": "parameter-bank", "data.difference": "parameter-bank", "data.filter": "parameter-bank", "data.count": "record-set", "data.select": "record-set", "data.split": "parameter-bank", "flow.if": "decision", "flow.router": "decision", "flow.join": "parameter-bank", "result.bundle": "run-bundle", "result.export_files": "automation-export", "phantom.brief.prepare": "phantom-window-briefs", "phantom.reconstruct": "phantom-parameter-timeline", "flowmusic.phantom.export": "flowmusic-timeline-phantom", "flowmusic.phantom.limit": "flowmusic-timeline-phantom",
  };
  return {
    stageId, actionId, title: ACTION_LABELS[actionId], role: actionId.split(".")[0], inputBindings: [],
    outputDefinitions: actionId === "flow.if" ? [{ port: "then", kind: "parameter-bank", required: false }, { port: "else", kind: "parameter-bank", required: false }, { port: "decision", kind: "decision", required: true }]
      : actionId === "flowmusic.limit" ? [{ port: "result", kind: "flowmusic-timeline", required: true }, { port: "intermediate", kind: "flowmusic-timeline", required: false }]
      : actionId === "flow.router" ? [{ port: "small", kind: "parameter-bank", required: false }, { port: "fallback", kind: "parameter-bank", required: false }, { port: "decision", kind: "decision", required: true }]
      : actionId === "data.split" ? [{ port: "even", kind: "parameter-bank", required: false }, { port: "odd", kind: "parameter-bank", required: false }, { port: "unmatched", kind: "parameter-bank", required: false }]
        : actionId === "data.select" ? [{ port: "result", kind: operationDefaults.mode === "parameters_by_name" ? "parameter-bank" : "record-set", required: true }]
        : [{ port: "result", kind: outputKind[actionId], required: true }],
    settings: { requested: operationDefaults, effective: operationDefaults, origin: Object.keys(operationDefaults).length ? "scenario_default" : "manual" }, requiredForGoal: true,
    failurePolicy: "fail_run", allowedFallbacks: [], available: ACTION_SUPPORTED.has(actionId),
    ...(!ACTION_SUPPORTED.has(actionId) ? { unavailableReason: "No compatible automation adapter is registered." } : {}),
  };
}

function materializeDraftStages(stages: AutomationStageDefinition[]) {
  return stages.map((stage, index) => {
    const inputBindings = stage.inputBindings.filter((binding) => binding.port !== "order").map((binding) => ({ ...binding }));
    if (index > 0) inputBindings.push({ name: "previousStage", from: `stage:${stages[index - 1].stageId}`, port: "order" });
    return { ...structuredClone(stage), inputBindings };
  });
}

const EMBEDDED_RUN_KEY = "am-stage-automation-current-run-v1";

export function AutomationPage({ embedded = false, stageInputs, scenarioSelectionRequest }: { embedded?: boolean; stageInputs?: AutomationStageInputs; scenarioSelectionRequest?: { id: string; requestId: number } }) {
  const t = useUiText(); const router = useRouter();
  const [embeddedLite, setEmbeddedLite] = useState(true);
  const [scenarios, setScenarios] = useState<ScenarioRow[]>([]); const [scenarioId, setScenarioId] = useState("");
  const [draftStages, setDraftStages] = useState<AutomationStageDefinition[]>([makeDraftStage("text.qwen.resolved", 0, "bootstrap")]);
  const [constructorOpen, setConstructorOpen] = useState(false);
  const [constructorEditingCopy, setConstructorEditingCopy] = useState(false);
  const [constructorDraftKey, setConstructorDraftKey] = useState(0);
  const [draftEditorLayout, setDraftEditorLayout] = useState<Record<string, { x: number; y: number }>>({});
  const [title, setTitle] = useState(""); const [brief, setBrief] = useState(""); const [audio, setAudio] = useState<Audio | null>(null); const [duration, setDuration] = useState(0);
  const [templateBrief, setTemplateBrief] = useState("");
  const [briefAssemblySources, setBriefAssemblySources] = useState({ reverseQuery: true, interpretations: true, textFeatures: false, trackDraft: false, gapDescriptions: false });
  const [briefExecutor, setBriefExecutor] = useState<"freellmapi" | "ollama_settings" | "ollama_model">("freellmapi");
  const [briefExecutorModel, setBriefExecutorModel] = useState("");
  const [stageSessions, setStageSessions] = useState<StageSessionSummary[]>([]);
  const [trackDraftSessionId, setTrackDraftSessionId] = useState("");
  const [trackDraftLanguage, setTrackDraftLanguage] = useState<"en" | "ru">("en");
  const [trackDraft, setTrackDraft] = useState<StageTrackDraft | null>(null);
  const restoredTrackDraftRef = useRef<StageTrackDraft | null>(null);
  const [templateVariablesText, setTemplateVariablesText] = useState("");
  const [rangeStart, setRangeStart] = useState(0); const [rangeEnd, setRangeEnd] = useState(0); const [topK, setTopK] = useState(50); const [textLlmSampleLimit, setTextLlmSampleLimit] = useState(5);
  const [useStageGemmaOverrides, setUseStageGemmaOverrides] = useState(false);
  const [stageGemmaOverrides, setStageGemmaOverrides] = useState<GemmaAudioSettings>(GEMMA_AUDIO_DEFAULT_SETTINGS);
  const [segmentMode, setSegmentMode] = useState<"uniform" | "beat" | "transient">("uniform"); const [segmentCountMode, setSegmentCountMode] = useState<"automatic" | "at_most" | "exact">("at_most"); const [segmentLimit, setSegmentLimit] = useState(15); const [segmentInterval, setSegmentInterval] = useState(5);
  const [phantomAudio, setPhantomAudio] = useState<PhantomAudioSettings>({ durationSeconds: 60, windowCount: 4, maxWindowSeconds: 30 });
  const [textIndex, setTextIndex] = useState<"qwen3" | "embeddinggemma2">("qwen3");
  const [autoTopK, setAutoTopK] = useState(true);
  const [selectedArtifactIds, setSelectedArtifactIds] = useState<string[]>([]);
  const [sources, setSources] = useState({ library: true, frozen: false, atoms: true, generated: true });
  const [scopes, setScopes] = useState({ sound: true, structure: true, metadata: false, provenance: false, administrative: false });
  const [domainLayers, setDomainLayers] = useState<string[]>(ACOUSTIC_DOMAIN_LAYERS.map((layer) => layer.id));
  const [vocalMatrixMode, setVocalMatrixMode] = useState(false); const [searchMode, setSearchMode] = useState<"single" | "transition">("single"); const [queryB, setQueryB] = useState(""); const [transitionRatio, setTransitionRatio] = useState(50);
  const [instructionSlots, setInstructionSlots] = useState<InstructionSlot[]>(DEFAULT_INSTRUCTION_SLOTS); const [crystals, setCrystals] = useState<Crystal[]>([]); const [crystalId, setCrystalId] = useState("");
  const [instructionContextOverride, setInstructionContextOverride] = useState<Array<{ id: string; title: string; content: string; influence: number }> | null>(null);
  const [legacyImportIssues, setLegacyImportIssues] = useState<Array<{ id: string; reason?: string }>>([]);
  const [scenarioExportDialogOpen, setScenarioExportDialogOpen] = useState(false);
  const [scenarioExportIds, setScenarioExportIds] = useState<string[]>([]);
  const [scenarioExportKind, setScenarioExportKind] = useState<"full" | "overview">("full");
  const scenarioPackageFileRef = useRef<HTMLInputElement | null>(null);
  const scenarioPackageImportModeRef = useRef<"single" | "multiple">("single");
  const [workbenchHydrated, setWorkbenchHydrated] = useState(false);
  const [assetRestoreFailed, setAssetRestoreFailed] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null); const [previewSignature, setPreviewSignature] = useState(""); const [routeQuery, setRouteQuery] = useState(""); const [run, setRun] = useState<Run | null>(null); const [history, setHistory] = useState<Array<Pick<Run, "id" | "title" | "status" | "scenarioId" | "lastErrorSummary"> & { createdAt: string }>>([]); const [successfulRunCounts, setSuccessfulRunCounts] = useState<Record<string, number> | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [filter, setFilter] = useState("all"); const [historyScenario, setHistoryScenario] = useState("all"); const [historyQuery, setHistoryQuery] = useState(""); const [historyAfter, setHistoryAfter] = useState(""); const [historyBefore, setHistoryBefore] = useState(""); const [basedOnRunId, setBasedOnRunId] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const constructorQueryHandled = useRef(false);
  const runSelectionGuardRef = useRef(new RunSelectionGuard());
  const [nodeRecoveryDialog, setNodeRecoveryDialog] = useState<{ kind: "reuse_saved_response" | "retry_failed_node" | "retry_brief_synthesis"; nodeId: string } | null>(null);
  const [retryReason, setRetryReason] = useState("");
  const [briefRetryLimit, setBriefRetryLimit] = useState(3);
  const [audioSources, setAudioSources] = useState<AudioSource[]>([]);
  const [importSources, setImportSources] = useState<ImportSource[]>([]);
  const [importConfigured, setImportConfigured] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [streamProgress, setStreamProgress] = useState<Record<string, { current?: number; total?: number; phase?: string; source?: string; nodeId?: string; attempt?: number; retryLimit?: number; waitMs?: number; lastError?: string }>>({});
  const uppyRef = useRef<Uppy<Record<string, string>, Record<string, unknown>> | null>(null);
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const stageInputSignature = JSON.stringify(stageInputs ?? null);
  useEffect(() => {
    if (!embedded) return;
    const inputs = JSON.parse(stageInputSignature) as AutomationStageInputs | null;
    if (!inputs) { setWorkbenchHydrated(true); return; }
    let cancelled = false;
    setPreview(null); setPreviewSignature(""); setBrief(inputs.brief); setRangeStart(inputs.rangeStart); setRangeEnd(inputs.rangeEnd);
    setDuration(inputs.audioDurationSeconds); setDomainLayers(inputs.domainLayers); setStageGemmaOverrides(inputs.gemmaAudioSettings);
    setTopK(inputs.gemmaAudioSettings.topK); setAssetRestoreFailed(false); setError("");
    if (!inputs.assetId) { setAudio(null); setWorkbenchHydrated(true); return; }
    void requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(inputs.assetId)}?meta=1`)
      .then(({ asset }) => { if (!cancelled) { setAudio(asset); setDuration(inputs.audioDurationSeconds || asset.durationSeconds || 0); setWorkbenchHydrated(true); } })
      .catch((cause) => { if (!cancelled) { setAudio(null); setAssetRestoreFailed(true); setError(`Stage audio asset ${inputs.assetId} is not available to Automation: ${cause instanceof Error ? cause.message : String(cause)}`); setWorkbenchHydrated(true); } });
    return () => { cancelled = true; };
  }, [embedded, stageInputSignature]);
  useEffect(() => {
    if (!embedded || !scenarioSelectionRequest || !scenarios.some((scenario) => scenario.id === scenarioSelectionRequest.id && scenario.definition)) return;
    setScenarioId(scenarioSelectionRequest.id);
    setBasedOnRunId(null);
    setPreview(null);
    setPreviewSignature("");
  }, [embedded, scenarioSelectionRequest, scenarios]);
  const currentScenario = scenarios.find((row) => row.id === scenarioId);
  const isPhantomScenario = scenarioId === "phantom-audio-text-timeline-v3";
  const orderedScenarios = useMemo(() => [...scenarios].sort(compareScenarioPriority), [scenarios]);
  const featuredScenarios = useMemo(() => PRIORITY_SCENARIO_IDS.flatMap((id) => {
    const scenario = scenarios.find((item) => item.id === id);
    return scenario ? [scenario] : [];
  }), [scenarios]);
  const featuredStageCounts = featuredScenarios.map((scenario) => scenario.definition?.stages.length ?? 0).join(" / ");
  const failedReverseCheckpoint = run?.stages.find((stage) => stage.actionId === "text_features.reverse_query" && stage.status === "failed")?.nodeCheckpoints?.map((item) => item.payload.data ?? {}).filter((data) => data.status === "failed").slice(-1)[0];
  const failedReverseNodeId = typeof failedReverseCheckpoint?.segmentId === "string" ? failedReverseCheckpoint.segmentId : null;
  const failedReverseAttempts = Number(failedReverseCheckpoint?.attemptsUsed ?? 0);
  const failedReverseCycleAttempts = Number(failedReverseCheckpoint?.cycleAttemptsUsed ?? failedReverseAttempts);
  const reverseRetryBudgetExhausted = Boolean(failedReverseNodeId && failedReverseCycleAttempts >= 4);
  const hasSavedReverseResponse = typeof (failedReverseCheckpoint?.lastErrorDetails as Record<string, unknown> | undefined)?.rawResponse === "string";
  const failedBriefCheckpoint = run?.stages.find((stage) => stage.actionId === "brief.combine_segment_texts" && stage.status === "failed")?.nodeCheckpoints?.map((item) => item.payload.data ?? {}).filter((data) => typeof data.nodeKey === "string" && String(data.nodeKey).startsWith("brief.combine_segment_texts:") && ["failed", "outcome_unknown", "stopped"].includes(String(data.status))).slice(-1)[0];
  const failedBriefNodeId = typeof failedBriefCheckpoint?.segmentId === "string" ? failedBriefCheckpoint.segmentId : null;
  const definition = currentScenario?.definition;
  const selectedParameters = useMemo<ActiveParameter[]>(() => run?.stages.flatMap((stage) => stage.artifacts.filter((artifact) => selectedArtifactIds.includes(artifact.id)).flatMap((artifact) => Array.isArray(artifact.payload.data) ? artifact.payload.data as ActiveParameter[] : [])) ?? [], [run, selectedArtifactIds]);
  const scenarioGroups = useMemo(() => {
    const groups: Record<"ready" | "setup" | "unavailable", Array<{ scenario: ScenarioRow; reason: string; preparation: string[] }>> = { ready: [], setup: [], unavailable: [] };
    for (const scenario of orderedScenarios) {
      const stages = scenario.definition?.stages ?? [];
      const actionIds = stages.map((stage) => stage.actionId);
      const unavailable = !scenario.definition || stages.some((stage) => !stage.available);
      const preparation: string[] = [];
      if (actionIds.some((id) => id.startsWith("audio.") || id.startsWith("spec.")) && !audio) preparation.push(t("Saved audio asset required"));
      const needsText = actionIds.some((id) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.gemma.resolved", "stage2.server", "vocal_allocation.search"].includes(id));
      const hasBriefProducer = actionIds.some((id) => ["brief.from_crystal", "brief.from_template", "audio.describe.lfm3", "audio.transcribe.lfm3", "brief.combine_segment_texts", "text.assemble"].includes(id));
      if (needsText && !brief.trim() && !hasBriefProducer) preparation.push(t("Brief or explicit preparation required"));
      if (actionIds.includes("brief.from_crystal") && !crystalId) preparation.push(t("Select a crystal"));
      const savedTemplate = String(stages.find((stage) => stage.actionId === "brief.from_template")?.settings.effective.templateBrief ?? stages.find((stage) => stage.actionId === "brief.from_template")?.settings.requested.templateBrief ?? "").trim();
      if (actionIds.includes("brief.from_template") && !templateBrief.trim() && !savedTemplate) preparation.push(t("Enter a template Brief"));
      if (actionIds.includes("text_features.build") && !selectedParameters.length && !actionIds.some((id) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved"].includes(id))) preparation.push(t("Select parameter results or add a search stage"));
      if (actionIds.includes("stage2.client") && !actionIds.slice(0, actionIds.indexOf("stage2.client")).some((id) => ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved"].includes(id))) preparation.push(t("Add a compatible Stage-2 source"));
      const group = unavailable ? "unavailable" : preparation.length ? "setup" : "ready";
      const reason = unavailable ? (stages.find((stage) => !stage.available)?.unavailableReason ?? t("No supported route definition is available.")) : preparation.join(" · ");
      groups[group].push({ scenario, reason, preparation });
    }
    return groups;
  }, [orderedScenarios, audio, brief, crystalId, templateBrief, selectedParameters, t]);
  const scenariosByStartInput = useMemo(() => Object.fromEntries(START_INPUT_GROUPS.map((group) => [group.id, orderedScenarios.filter((scenario) => !SCENARIO_PRIORITY.has(scenario.id) && startInputGroup(scenario) === group.id).sort(compareScenarioPriority)])) as Record<StartInputGroupId, ScenarioRow[]>, [orderedScenarios]);
  const chosenActions = definition?.stages.map((stage) => stage.actionId) ?? draftStages.map((stage) => stage.actionId);
  const draftGraph = useMemo(() => buildAutomationGraph(draftStages), [draftStages]);
  const nodeflowStages = constructorEditingCopy || (constructorOpen && currentScenario?.origin === "user") ? draftStages : definition?.stages ?? [];
  const isNodeflowScenario = nodeflowStages.length > 0;
  const nodeflowIssues = constructorOpen && isNodeflowScenario ? validateTypedAutomationGraph(nodeflowStages) : [];
  const updateDraftStage = (index: number, update: (stage: AutomationStageDefinition) => AutomationStageDefinition) => setDraftStages((stages) => stages.map((stage, item) => item === index ? update(stage) : stage));
  const setDraftSource = (stageIndex: number, sourceId: string, checked: boolean) => setDraftStages((stages) => {
    const target = stages[stageIndex];
    return target ? updateAutomationSourceBinding(stages, target.stageId, sourceId, checked) : stages;
  });
  const moveMergeBinding = (stageIndex: number, bindingIndex: number, direction: -1 | 1) => setDraftStages((stages) => stages.map((stage, index) => {
    if (index !== stageIndex || !["data.merge", "data.intersection", "data.difference", "text.assemble", "flow.join"].includes(stage.actionId)) return stage;
    const order = stage.inputBindings.filter((binding) => binding.port === "order");
    const data = stage.inputBindings.filter((binding) => binding.port !== "order");
    const targetIndex = bindingIndex + direction;
    if (targetIndex < 0 || targetIndex >= data.length) return stage;
    [data[bindingIndex], data[targetIndex]] = [data[targetIndex], data[bindingIndex]];
    return { ...stage, inputBindings: [...order, ...data] };
  }));
  const buildDraftDefinition = (id: string, version: number, base?: AutomationScenarioDefinition, sourceStages = draftStages, sourceTitle = title, positions?: Record<string, { x: number; y: number }>, variablesText = templateVariablesText): AutomationScenarioDefinition => {
    const stages = materializeDraftStages(sourceStages);
    const requiredResults = stages.flatMap((stage) => stage.outputDefinitions.filter((output) => output.required).map((output) => output.kind));
    const optionalResults = stages.flatMap((stage) => stage.outputDefinitions.filter((output) => !output.required).map((output) => output.kind));
    const configuredStages = stages.map((stage) => stage.actionId === "text_features.reverse_query" || stage.actionId === "text_features.describe_llm" ? { ...stage, settings: { ...stage.settings, requested: { ...stage.settings.requested, textLlmSampleLimit }, effective: { ...stage.settings.effective, textLlmSampleLimit } } } : stage);
    return { ...(base ?? { acceptedInputs: ["empty", "brief_only", "audio_only", "audio_and_brief"], preparationPolicies: { audio: "existing-asset", brief: "existing-or-explicit" }, resultDestinations: ["automation-history", "tri-modal-stage"], goal: "user_chain", description: "User-configured Automation route." }), id, version, title: sourceTitle.trim(), stages: configuredStages, defaultSettings: { ...(base?.defaultSettings ?? {}), topK, textLlmSampleLimit, templateVariablesText: variablesText, briefAssembly: { sources: briefAssemblySources, executor: briefExecutor, model: briefExecutorModel, trackDraft: briefAssemblySources.trackDraft && trackDraftSessionId ? { sessionId: trackDraftSessionId, language: trackDraftLanguage } : undefined } }, ...(positions ? { editorLayout: { schemaVersion: 1 as const, positions } } : base?.editorLayout ? { editorLayout: base.editorLayout } : {}), requiredResults, optionalResults };
  };
  const hasAudio = chosenActions.some((id) => id.startsWith("audio.") || id.startsWith("spec.") || id === "vocal_allocation.search");
  const hasBrief = chosenActions.some((id) => id.startsWith("text.") || id === "stage2.server");
  const hasBriefAssemblyStage = chosenActions.includes("brief.combine_segment_texts") || draftStages.some((stage) => stage.actionId === "brief.combine_segment_texts");
  const hasTextLlmStages = chosenActions.some((id) => id === "text_features.reverse_query" || id === "text_features.describe_llm") || draftStages.some((stage) => stage.actionId === "text_features.reverse_query" || stage.actionId === "text_features.describe_llm");
  const canControl = Boolean(run && ACTIVE.has(run.status));
  const runGemmaSettings = run?.plan?.stages?.filter((stage) => stage.actionId === "audio.gemma.awtd" || stage.actionId === "audio.gemma.resolved") ?? [];

  useEffect(() => {
    const uppy = new Uppy<Record<string, string>, Record<string, unknown>>({
      id: "am-stage-automation-audio", autoProceed: false,
      restrictions: { maxNumberOfFiles: 1, maxFileSize: 150 * 1024 * 1024, allowedFileTypes: ["audio/*"] },
    }).use(XHRUpload, { endpoint: "/api/am-stage/automation/assets", method: "POST", formData: true, fieldName: "audio", bundle: false, allowedMetaFields: ["durationSeconds", "ownerType", "ownerId"] });
    uppyRef.current = uppy;
    uppy.on("upload-progress", (_file, progress) => setUploadProgress(progress.bytesTotal ? Math.min(100, Math.round(progress.bytesUploaded / progress.bytesTotal * 100)) : null));
    return () => { uppy.destroy(); uppyRef.current = null; };
  }, []);

  useEffect(() => {
    if (currentScenario?.origin !== "user" || !currentScenario.definition) return;
    setTitle(currentScenario.title);
    setDraftStages(currentScenario.definition.stages.map((stage) => structuredClone(stage)));
    if (basedOnRunId) return;
    const savedSettings = currentScenario.definition.defaultSettings as Record<string, unknown>;
    if (typeof savedSettings.templateVariablesText === "string") setTemplateVariablesText(savedSettings.templateVariablesText);
    if (savedSettings.textLlmSampleLimit) setTextLlmSampleLimit(Number(savedSettings.textLlmSampleLimit));
    const assembly = savedSettings.briefAssembly as { sources?: typeof briefAssemblySources; executor?: typeof briefExecutor; model?: string; trackDraft?: { sessionId?: string; language?: "en" | "ru" } } | undefined;
    setBriefAssemblySources({ reverseQuery: true, interpretations: true, textFeatures: false, trackDraft: false, gapDescriptions: false, ...assembly?.sources });
    setBriefExecutor(assembly?.executor ?? "freellmapi");
    setBriefExecutorModel(assembly?.model ?? "");
    setTrackDraftSessionId(assembly?.trackDraft?.sessionId ?? "");
    setTrackDraftLanguage(assembly?.trackDraft?.language === "ru" ? "ru" : "en");
  }, [currentScenario?.id, currentScenario?.version, basedOnRunId]);

  const loadScenarios = useCallback(async () => {
    const result = await requestJson<{ scenarios: ScenarioRow[] }>("/api/am-stage/automation/scenarios");
    setScenarios(result.scenarios);
    if (!scenarioId && result.scenarios.length) setScenarioId((embedded ? result.scenarios.find((scenario) => scenario.id === "audio-to-gemma-awtd") : undefined)?.id ?? result.scenarios[0].id);
    if (!constructorQueryHandled.current && typeof window !== "undefined") {
      const requestedId = new URLSearchParams(window.location.search).get("constructor");
      if (requestedId) {
        constructorQueryHandled.current = true;
        const requestedScenario = result.scenarios.find((scenario) => scenario.id === requestedId);
        if (requestedScenario?.definition) {
          setScenarioId(requestedId);
          setConstructorOpen(true);
        } else {
          setError(`Не удалось открыть граф сценария «${requestedId}»: сервер не вернул его definition.`);
        }
      }
    }
  }, [embedded, scenarioId]);
  const refreshHistory = useCallback(async () => {
    const parameters = new URLSearchParams({ limit: "100" });
    if (filter !== "all") parameters.set("status", filter); if (historyScenario !== "all") parameters.set("scenarioId", historyScenario);
    if (historyQuery.trim()) parameters.set("q", historyQuery.trim()); if (historyAfter) parameters.set("after", new Date(`${historyAfter}T00:00:00`).toISOString()); if (historyBefore) parameters.set("before", new Date(`${historyBefore}T23:59:59.999`).toISOString());
    const result = await requestJson<{ runs: typeof history; successfulRunCounts?: Record<string, number> }>(`/api/am-stage/automation/runs?${parameters}`);
    setHistory(result.runs); setSuccessfulRunCounts(result.successfulRunCounts ?? null);
  }, [filter, historyScenario, historyQuery, historyAfter, historyBefore]);
  const refreshRun = useCallback(async (id: string) => { const request = runSelectionGuardRef.current.begin(id); const result = await requestJson<{ run: Run }>(`/api/am-stage/automation/runs/${encodeURIComponent(id)}`); if (request && runSelectionGuardRef.current.accepts(request, result.run.id)) { setRun(result.run); setHistory((current) => current.map((item) => item.id === id ? { ...item, status: result.run.status, lastErrorSummary: result.run.lastErrorSummary } : item)); window.dispatchEvent(new Event("automation:changed")); } return result.run; }, []);
  const syncRunUrl = useCallback((id?: string) => {
    if (embedded) {
      if (id) sessionStorage.setItem(EMBEDDED_RUN_KEY, id);
      else sessionStorage.removeItem(EMBEDDED_RUN_KEY);
      return;
    }
    const href = id ? `/automation?run=${encodeURIComponent(id)}` : "/automation";
    window.history.replaceState(null, "", href);
  }, [embedded]);
  const openRun = useCallback(async (id: string) => { runSelectionGuardRef.current.select(id); await refreshRun(id); if (runSelectionGuardRef.current.isSelected(id)) syncRunUrl(id); }, [refreshRun, syncRunUrl]);
  useEffect(() => { void loadScenarios().catch((cause) => setError(cause.message)); }, [loadScenarios]);
  useEffect(() => { void requestJson<{ sessions: StageSessionSummary[] }>("/api/am-stage/sessions").then((result) => setStageSessions(result.sessions)).catch(() => setStageSessions([])); }, []);
  useEffect(() => {
    if (!trackDraftSessionId) { setTrackDraft(null); return; }
    if (restoredTrackDraftRef.current?.sessionId === trackDraftSessionId && restoredTrackDraftRef.current.language === trackDraftLanguage) {
      setTrackDraft(restoredTrackDraftRef.current);
      restoredTrackDraftRef.current = null;
      return;
    }
    let cancelled = false;
    void requestJson<{ snapshot: { meta: { updated_at: string }; data?: { param_to_text?: { snapshot?: { natural_descriptions?: { en?: string; ru?: string } } | null } } } }>(`/api/am-stage/sessions/${encodeURIComponent(trackDraftSessionId)}`)
      .then(({ snapshot }) => { const description = snapshot.data?.param_to_text?.snapshot?.natural_descriptions; const text = description?.[trackDraftLanguage]?.trim(); if (!cancelled) setTrackDraft(text ? { sessionId: trackDraftSessionId, language: trackDraftLanguage, text, snapshotUpdatedAt: snapshot.meta.updated_at } : null); })
      .catch(() => { if (!cancelled) setTrackDraft(null); });
    return () => { cancelled = true; };
  }, [trackDraftSessionId, trackDraftLanguage]);
  useEffect(() => { void refreshHistory().catch((cause) => setError(cause.message)); }, [refreshHistory]);
  useEffect(() => {
    const runId = embedded ? sessionStorage.getItem(EMBEDDED_RUN_KEY) : new URLSearchParams(window.location.search).get("run");
    if (!runId) return;
    runSelectionGuardRef.current.select(runId);
    void refreshRun(runId).catch((cause) => { if (runSelectionGuardRef.current.isSelected(runId)) setError(cause.message); });
  }, [embedded, refreshRun]);
  const activeRunId = run?.id;
  useEffect(() => {
    if (!activeRunId) { setStreamConnected(false); return; }
    const runId = activeRunId;
    const savedCursor = Number(sessionStorage.getItem(`am-automation-last-sequence:${runId}`) ?? 0);
    const visibleCursor = run?.id === runId ? Math.max(0, ...run.events.map((event) => event.sequence)) : 0;
    let cursor = Math.max(Number.isSafeInteger(savedCursor) ? savedCursor : 0, visibleCursor);
    let refreshTimer: number | undefined;
    const source = new EventSource(`/api/am-stage/automation/runs/${encodeURIComponent(runId)}/events?after=${cursor}`);
    const scheduleRunRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void refreshRun(runId).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))); }, 180);
    };
    const onSnapshot = (message: MessageEvent<string>) => {
      try {
        const snapshot = JSON.parse(message.data) as { cursor: number; run: Run };
        if (snapshot.run.id !== runId) return;
        cursor = snapshot.cursor;
        sessionStorage.setItem(`am-automation-last-sequence:${runId}`, String(cursor));
        setRun(snapshot.run); setStreamProgress({});
      } catch { setError(tRef.current("Could not restore the Automation event snapshot.")); }
    };
    const onAutomationEvent = (message: MessageEvent<string>) => {
      try {
        const event = JSON.parse(message.data) as Run["events"][number];
        if (!Number.isSafeInteger(event.sequence) || event.sequence <= cursor) return;
        cursor = event.sequence;
        sessionStorage.setItem(`am-automation-last-sequence:${runId}`, String(cursor));
        setRun((current) => current?.id === runId ? { ...current, events: [...current.events.filter((item) => item.sequence !== event.sequence), event].sort((a, b) => a.sequence - b.sequence) } : current);
        if (event.type === "stage.progress" && event.stageId) setStreamProgress((current) => ({ ...current, [event.stageId!]: (event.payload ?? {}) as { current?: number; total?: number; phase?: string; source?: string; nodeId?: string; attempt?: number; retryLimit?: number; waitMs?: number; lastError?: string } }));
        else scheduleRunRefresh();
        if (["run.finished", "run.failed", "run.stopped", "run.interrupted"].includes(event.type)) void refreshHistory().catch(() => undefined);
      } catch { setError(tRef.current("An Automation event could not be read.")); }
    };
    const onTerminal = () => { source.close(); setStreamConnected(false); setStreamProgress({}); scheduleRunRefresh(); };
    source.addEventListener("snapshot", onSnapshot as EventListener);
    source.addEventListener("automation", onAutomationEvent as EventListener);
    source.addEventListener("terminal", onTerminal as EventListener);
    source.onopen = () => setStreamConnected(true);
    source.onerror = () => setStreamConnected(false);
    return () => { source.close(); setStreamConnected(false); if (refreshTimer !== undefined) window.clearTimeout(refreshTimer); };
  }, [activeRunId, refreshHistory, refreshRun, run?.id]);
  useEffect(() => {
    if (embedded) return;
    const raw = sessionStorage.getItem("am-automation-workbench-inputs");
    if (!raw) return;
    try {
      const item = JSON.parse(raw) as { assetId?: string; audioName?: string; durationSeconds?: number; rangeStart?: number; rangeEnd?: number; brief?: string; textIndex?: "qwen3" | "embeddinggemma2"; topK?: number; sources?: typeof sources; scopes?: typeof scopes; domainLayers?: string[]; vocalMatrixMode?: boolean; searchMode?: "single" | "transition"; queryB?: string; transitionRatio?: number; instructionContext?: Array<{ id: string; title: string; content: string; influence: number }> };
      if (item.brief !== undefined) setBrief(item.brief); if (item.textIndex) setTextIndex(item.textIndex); if (typeof item.topK === "number") setTopK(item.topK); if (item.sources) setSources(item.sources); if (item.scopes) setScopes(item.scopes); if (item.domainLayers) setDomainLayers(item.domainLayers); if (typeof item.vocalMatrixMode === "boolean") setVocalMatrixMode(item.vocalMatrixMode); if (item.searchMode) setSearchMode(item.searchMode); if (item.queryB) setQueryB(item.queryB); if (typeof item.transitionRatio === "number") setTransitionRatio(item.transitionRatio); if (item.instructionContext) { setInstructionContextOverride(null); setInstructionSlots((slots) => slots.map((slot, index) => { const incoming = item.instructionContext?.find((entry) => entry.id === slot.id) ?? item.instructionContext?.[index]; return incoming ? { ...slot, title: incoming.title, content: incoming.content, influence: incoming.influence, enabled: true } : { ...slot, enabled: false }; })); }
      const restore = (meta?: Audio) => { if (meta) { setAudio(meta); setAssetRestoreFailed(false); } else setAudio(null); const length = item.durationSeconds || meta?.durationSeconds || 0; setDuration(length); setRangeStart(item.rangeStart ?? 0); setRangeEnd(item.rangeEnd || length); if (meta) setNotice(`${t("Work Axis inputs restored")}: ${meta.filename ?? item.audioName ?? "audio"}.`); sessionStorage.removeItem("am-automation-workbench-inputs"); setWorkbenchHydrated(true); };
      if (item.assetId) void requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(item.assetId)}?meta=1`).then(({ asset: meta }) => restore(meta)).catch((cause) => { setAssetRestoreFailed(true); setError(cause.message); setWorkbenchHydrated(true); }); else restore();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); sessionStorage.removeItem("am-automation-workbench-inputs"); setWorkbenchHydrated(true); }
  }, [embedded, t]);

  useEffect(() => {
    if (embedded) return;
    const hasHandoff = Boolean(sessionStorage.getItem("am-automation-workbench-inputs"));
    const saved = useRagV3Store.getState();
    if (!hasHandoff) { setTextIndex(saved.textIndex); setSources(saved.sources); setScopes(saved.scopes); setInstructionSlots(saved.instructionSlots); setVocalMatrixMode(saved.vocalMatrixMode); }
    void requestJson<{ items: Crystal[] }>("/api/crystals?page=1&pageSize=50").then((result) => setCrystals(result.items ?? [])).catch(() => setCrystals([]));
    try {
      const raw = localStorage.getItem("am-automation-workbench-v1");
      if (hasHandoff) return;
      if (!raw) { setWorkbenchHydrated(true); return; }
      const value = JSON.parse(raw) as { assetId?: string; brief?: string; templateBrief?: string; templateVariablesText?: string; rangeStart?: number; rangeEnd?: number; duration?: number; segmentMode?: "uniform" | "beat" | "transient"; segmentCountMode?: "automatic" | "at_most" | "exact"; segmentLimit?: number; segmentInterval?: number; domainLayers?: string[]; searchMode?: "single" | "transition"; queryB?: string; transitionRatio?: number };
      setBrief(value.brief ?? ""); setTemplateBrief(value.templateBrief ?? ""); setTemplateVariablesText(value.templateVariablesText ?? ""); setRangeStart(value.rangeStart ?? 0); setRangeEnd(value.rangeEnd ?? 0); setDuration(value.duration ?? 0);
      if (value.segmentMode) setSegmentMode(value.segmentMode); if (value.segmentCountMode) setSegmentCountMode(value.segmentCountMode); if (value.segmentLimit) setSegmentLimit(value.segmentLimit); if (value.segmentInterval) setSegmentInterval(value.segmentInterval);
      if (value.domainLayers) setDomainLayers(value.domainLayers); if (value.searchMode) setSearchMode(value.searchMode); setQueryB(value.queryB ?? ""); setTransitionRatio(value.transitionRatio ?? 50);
      if (value.assetId) void requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(value.assetId)}?meta=1`).then(({ asset: meta }) => { setAudio(meta); setAssetRestoreFailed(false); setDuration(value.duration || meta.durationSeconds || 0); setWorkbenchHydrated(true); }).catch((cause) => { setAssetRestoreFailed(true); setError(cause.message); setWorkbenchHydrated(true); }); else setWorkbenchHydrated(true);
    } catch { localStorage.removeItem("am-automation-workbench-v1"); setWorkbenchHydrated(true); }
  }, [embedded]);

  useEffect(() => {
    if (embedded) return;
    if (!workbenchHydrated) return;
    try { const prior = JSON.parse(localStorage.getItem("am-automation-workbench-v1") ?? "{}") as { assetId?: string }; localStorage.setItem("am-automation-workbench-v1", JSON.stringify({ assetId: audio?.id ?? (assetRestoreFailed ? prior.assetId : undefined), brief, templateBrief, templateVariablesText, rangeStart, rangeEnd, duration, segmentMode, segmentCountMode, segmentLimit, segmentInterval, domainLayers, searchMode, queryB, transitionRatio })); } catch { /* persistent audio remains on the server; local snapshot is optional */ }
  }, [embedded, workbenchHydrated, audio?.id, assetRestoreFailed, brief, templateBrief, templateVariablesText, rangeStart, rangeEnd, duration, segmentMode, segmentCountMode, segmentLimit, segmentInterval, domainLayers, searchMode, queryB, transitionRatio]);

  const refreshAudioSources = useCallback(async () => {
    const [saved, imports] = await Promise.all([
      requestJson<{ assets: AudioSource[] }>("/api/am-stage/automation/assets"),
      requestJson<{ configured: boolean; files: ImportSource[] }>("/api/am-stage/automation/audio-import"),
    ]);
    setAudioSources(saved.assets);
    setImportConfigured(imports.configured);
    setImportSources(imports.files);
  }, []);
  useEffect(() => { void refreshAudioSources().catch((cause) => setError(cause.message)); }, [refreshAudioSources]);

  const uploadThroughUppy = async (file: File, seconds: number) => {
    const uppy = uppyRef.current;
    if (!uppy) throw new Error(t("The audio uploader is still starting. Try again."));
    const extension = file.name.split(".").pop()?.toLowerCase();
    const inferredMime = extension === "mp3" ? "audio/mpeg" : extension === "m4a" ? "audio/mp4" : extension === "wav" ? "audio/wav" : extension === "flac" ? "audio/flac" : extension === "ogg" || extension === "opus" ? "audio/ogg" : "audio/aac";
    const fileId = uppy.addFile({ name: file.name, type: file.type || inferredMime, data: file });
    uppy.setFileMeta(fileId, { durationSeconds: String(seconds), ownerType: "automation-workbench", ownerId: "current" });
    setUploadProgress(0);
    try {
      const result = await uppy.upload();
      const uploaded = result?.successful?.find((item) => item.id === fileId);
      const body = uploaded?.response?.body as { asset?: Audio } | undefined;
      if (!uploaded || !body?.asset) throw new Error(result?.failed?.find((item) => item.id === fileId)?.error ?? t("The audio server did not return an asset."));
      return body.asset;
    } finally {
      uppy.removeFile(fileId);
      setUploadProgress(null);
    }
  };

  const measureAssetDuration = (assetId: string) => new Promise<number>((resolve) => {
    const player = new window.Audio(); player.preload = "metadata";
    const finish = (durationSeconds: number) => { player.removeAttribute("src"); player.load(); resolve(Number.isFinite(durationSeconds) ? durationSeconds : 0); };
    player.onloadedmetadata = () => finish(player.duration);
    player.onerror = () => finish(0);
    player.src = `/api/am-stage/automation/assets/${encodeURIComponent(assetId)}`;
  });

  const selectSavedAudio = async (assetId: string) => {
    setBusy(true); setError("");
    try {
      const { asset: metadata } = await requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(assetId)}?meta=1`);
      const detectedDuration = metadata.durationSeconds ?? await measureAssetDuration(assetId);
      const { asset: selected } = await requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(assetId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ durationSeconds: detectedDuration }) });
      if (audio && audio.id !== selected.id) await requestJson(`/api/am-stage/automation/assets/${encodeURIComponent(audio.id)}`, { method: "DELETE" });
      setAudio(selected); setDuration(selected.durationSeconds ?? 0); setRangeStart(0); setRangeEnd(selected.durationSeconds ?? 0); setPreview(null);
      setNotice(`${t("Saved audio selected")}: ${selected.filename ?? "audio"}. ${t("Brief and prior runs are preserved.")}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const importAudio = async (name: string) => {
    setBusy(true); setError("");
    try {
      const { asset: importedAsset } = await requestJson<{ asset: Audio }>("/api/am-stage/automation/audio-import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      const detectedDuration = importedAsset.durationSeconds ?? await measureAssetDuration(importedAsset.id);
      const { asset: imported } = await requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(importedAsset.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ durationSeconds: detectedDuration }) });
      if (audio && audio.id !== imported.id) await requestJson(`/api/am-stage/automation/assets/${encodeURIComponent(audio.id)}`, { method: "DELETE" });
      setAudio(imported); setDuration(imported.durationSeconds ?? 0); setRangeStart(0); setRangeEnd(imported.durationSeconds ?? 0); setPreview(null);
      setNotice(`${t("Audio imported")}: ${imported.filename ?? name} · ${imported.sizeBytes.toLocaleString()} bytes. ${t("Source file was left unchanged.")}`);
      await refreshAudioSources();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const selectedInputs = useMemo(() => ({
    ...(!isPhantomScenario && audio ? { assetId: audio.id, audioName: audio.filename ?? "audio", audioDurationSeconds: duration, audioRange: { assetId: audio.id, startSeconds: rangeStart, endSeconds: rangeEnd || duration, durationSeconds: Math.max(0, (rangeEnd || duration) - rangeStart) } } : {}),
    ...(brief.trim() ? { brief: brief.trim(), briefSource: "manual" as const } : {}),
    ...(selectedArtifactIds.length ? { selectedArtifactIds } : {}),
    briefAssembly: { sources: briefAssemblySources, executor: briefExecutor, ...(briefExecutorModel.trim() ? { model: briefExecutorModel.trim() } : {}), ...(trackDraft ? { trackDraft } : {}) },
    workspaceSnapshot: { textIndex, topK, autoTopK: embedded ? false : autoTopK, sources, scopes, domainLayers, vocalMatrixMode, searchMode, queryB, transitionRatio, ...(isPhantomScenario ? { phantomAudio } : {}), ...(templateBrief.trim() ? { templateBrief } : {}), templateVariablesText, instructionContext: instructionContextOverride ?? toInstructionContext(instructionSlots), parameters: selectedParameters },
  }), [embedded, isPhantomScenario, phantomAudio, audio, brief, duration, rangeEnd, rangeStart, topK, autoTopK, textIndex, sources, scopes, domainLayers, vocalMatrixMode, searchMode, queryB, transitionRatio, templateBrief, templateVariablesText, instructionSlots, instructionContextOverride, selectedArtifactIds, selectedParameters, briefAssemblySources, briefExecutor, briefExecutorModel, trackDraft]);
  const hasScenarioTopK = (definition?.stages ?? []).some((stage) => (stage.actionId === "audio.gemma.awtd" || stage.actionId === "audio.gemma.resolved") && typeof stage.settings.requested.topK === "number");
  const actionSettings = useStageGemmaOverrides && chosenActions.some((actionId) => actionId === "audio.gemma.awtd" || actionId === "audio.gemma.resolved")
    ? Object.fromEntries(chosenActions.filter((actionId) => actionId === "audio.gemma.awtd" || actionId === "audio.gemma.resolved").map((actionId) => [actionId, stageGemmaOverrides]))
    : undefined;
  // Segmentation controls are run-level inputs. A scenario's stored definition
  // remains unchanged; explicitly selected controls still shape this plan.
  const planOverrides = { ...(!embedded || (useStageGemmaOverrides && !hasScenarioTopK) ? { topK } : {}), textLlmSampleLimit, ...(actionSettings ? { actionSettings } : {}), segment: { boundaryMode: segmentMode, countMode: segmentCountMode, requestedCount: segmentLimit, maximumCount: segmentLimit, intervalSeconds: segmentInterval } };
  const planInputs = { ...selectedInputs, crystalId };
  const requestSignature = JSON.stringify({ scenarioId, scenarioVersion: currentScenario?.version, inputs: planInputs, overrides: planOverrides });
  const artifactSummaries = useMemo(() => run?.stages.flatMap((stage) => stage.artifacts.map((artifact) => {
    const summary = summarizeArtifactPreview(artifact.payload.data);
    return {
      id: artifact.id,
      stageId: stage.stageId,
      actionId: stage.actionId,
      kind: artifact.kind,
      bankId: artifact.bankId,
      pass: artifact.pass ?? null,
      validity: artifact.validity ?? null,
      recordCount: summary.recordCount,
      dataPreview: summary.preview,
    };
  })) ?? [], [run]);
  const runArtifactCounts = useMemo(() => {
    const artifacts = run?.stages.flatMap((stage) => stage.artifacts) ?? [];
    return { total: artifacts.length, valid: artifacts.filter((item) => (item.validity ?? item.payload.validity) === "valid").length, partial: artifacts.filter((item) => (item.validity ?? item.payload.validity) === "partial").length, invalid: artifacts.filter((item) => (item.validity ?? item.payload.validity) === "invalid").length, unknown: artifacts.filter((item) => !item.validity && !item.payload.validity).length };
  }, [run]);
  const completedStageCount = run?.stages.filter((stage) => ["succeeded", "failed", "cancelled", "interrupted", "skipped"].includes(stage.status)).length ?? 0;
  const visibleScenarioGroups = useMemo(() => {
    const query = routeQuery.trim().toLocaleLowerCase();
    if (!query) return scenarioGroups;
    return Object.fromEntries(Object.entries(scenarioGroups).map(([key, rows]) => [key, rows.filter(({ scenario }) => `${scenario.title} ${scenario.id} ${scenario.description} ${scenario.definition?.goal ?? ""}`.toLocaleLowerCase().includes(query))])) as typeof scenarioGroups;
  }, [routeQuery, scenarioGroups]);
  const selectedScenarioReadiness = (["ready", "setup", "unavailable"] as const)
    .flatMap((group) => scenarioGroups[group].filter(({ scenario }) => scenario.id === scenarioId).map((item) => ({ ...item, group })))[0];
  const sampledNodePreview = useMemo(() => {
    const total = preview?.estimates.segmentCount;
    if (!total || !hasTextLlmStages) return null;
    const span = (rangeEnd || duration) - rangeStart;
    const estimated = Array.from({ length: total }, (_, index) => ({ id: `segment-${index + 1}`, startSeconds: rangeStart + span * index / total, endSeconds: rangeStart + span * (index + 1) / total }));
    const selection = selectTextLlmSegments(estimated, textLlmSampleLimit);
    return { total, selected: selection.selected.map((item, index) => ({ number: selection.selectedIndexes[index] + 1, startSeconds: item.startSeconds, endSeconds: item.endSeconds })) };
  }, [preview?.estimates.segmentCount, hasTextLlmStages, rangeEnd, duration, rangeStart, textLlmSampleLimit]);

  const loadTestPreset = useCallback(async () => {
    setError(""); setNotice(t("Loading test audio…"));
    try {
      const response = await fetch("/test-fixtures/SPEZ.mp3"); if (!response.ok) throw new Error(`Test preset returned HTTP ${response.status}.`);
      const blob = await response.blob(); const file = new File([blob], "SPEZ.mp3", { type: "audio/mpeg" });
      const metadataUrl = URL.createObjectURL(file);
      let seconds = 0;
      try { seconds = await new Promise<number>((resolve, reject) => { const element = new Audio(); element.preload = "metadata"; element.onloadedmetadata = () => resolve(element.duration); element.onerror = () => reject(new Error("Test audio metadata could not be read.")); element.src = metadataUrl; }); } finally { URL.revokeObjectURL(metadataUrl); }
      const form = new FormData(); form.set("audio", file); form.set("durationSeconds", String(seconds)); form.set("ownerType", "automation-workbench"); form.set("ownerId", "current");
      const saved = await requestJson<{ asset: Audio }>("/api/am-stage/automation/assets", { method: "POST", body: form });
      if (audio && audio.id !== saved.asset.id) await requestJson(`/api/am-stage/automation/assets/${encodeURIComponent(audio.id)}`, { method: "DELETE" });
      setAssetRestoreFailed(false); setAudio(saved.asset); setDuration(seconds); setRangeStart(0); setRangeEnd(seconds); setBrief("Паттерн фрактального литургического хора. Темный ритуал. Плавление в адском котле"); setNotice(`${t("Test audio loaded")}: ${saved.asset.filename} · ${seconds.toFixed(1)} s. ${t("No model has been started.")}`); await refreshAudioSources();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setNotice(""); }
  }, [t, audio, refreshAudioSources]);

  const uploadAudio = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const url = URL.createObjectURL(file); let seconds = 0;
      try { seconds = await new Promise<number>((resolve, reject) => { const element = new Audio(); element.preload = "metadata"; element.onloadedmetadata = () => resolve(element.duration); element.onerror = () => reject(new Error("Audio metadata could not be read.")); element.src = url; }); } finally { URL.revokeObjectURL(url); }
      const saved = await uploadThroughUppy(file, seconds);
      if (audio && audio.id !== saved.id) await requestJson(`/api/am-stage/automation/assets/${encodeURIComponent(audio.id)}`, { method: "DELETE" });
      setAssetRestoreFailed(false); setAudio(saved); setDuration(seconds); setRangeStart(0); setRangeEnd(seconds); setPreview(null); setNotice(`${t("Audio asset saved")}: ${saved.filename ?? file.name}. ${t("Brief and prior runs are preserved.")}`);
      await refreshAudioSources();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  const removeAudioFromWorkbench = async () => {
    if (audio) await requestJson(`/api/am-stage/automation/assets/${encodeURIComponent(audio.id)}`, { method: "DELETE" });
    setAssetRestoreFailed(false); setAudio(null); setDuration(0); setRangeStart(0); setRangeEnd(0); setPreview(null); setNotice(t("Audio detached from this workbench. Prior runs and Brief are preserved."));
  };

  const chooseCrystal = (id: string) => {
    setCrystalId(id);
    const crystal = crystals.find((item) => item.id === id);
    if (crystal) {
      setBrief(crystal.combination);
      const selected = scenarios.find((item) => item.id === scenarioId)?.definition;
      const selectedNeedsCrystal = selected?.stages.some((stage) => stage.actionId === "brief.from_crystal") ?? draftStages.some((stage) => stage.actionId === "brief.from_crystal");
      if (!selectedNeedsCrystal) { setScenarioId("crystal-to-text"); setBasedOnRunId(null); }
      setPreview(null);
    }
  };

  const saveCustomScenario = async () => {
    if (!title.trim() || !draftStages.length) { setError(t("Enter a chain name and at least one step.")); return; }
    setBusy(true); setError("");
    try {
      const id = `user-${crypto.randomUUID()}`;
      const scenario = buildDraftDefinition(id, 1);
      await requestJson("/api/am-stage/automation/scenarios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: { id, title: title.trim(), definition: scenario } }) });
      setTitle(""); await loadScenarios(); setScenarioId(id); setNotice(t("Saved as a new immutable scenario version."));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  const updateCustomScenario = async () => {
    if (!currentScenario || currentScenario.origin !== "user" || !currentScenario.definition) return;
    if (!title.trim() || !draftStages.length) { setError(t("Enter a chain name and at least one step.")); return; }
    setBusy(true); setError("");
    try {
      const id = currentScenario.id;
      const definition = buildDraftDefinition(id, currentScenario.version + 1, currentScenario.definition);
      await requestJson(`/api/am-stage/automation/scenarios/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedVersion: currentScenario.version, definition, title: title.trim() }) });
      await loadScenarios(); setScenarioId(id); setNotice(t("Saved as a new immutable scenario version."));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  const archiveCustomScenario = async () => {
    if (!currentScenario || currentScenario.origin !== "user" || !window.confirm(`${t("Archive scenario")}: ${currentScenario.title}?`)) return;
    setBusy(true); setError("");
    try { await requestJson(`/api/am-stage/automation/scenarios/${encodeURIComponent(currentScenario.id)}`, { method: "DELETE" }); await loadScenarios(); setScenarioId(AUTOMATION_ACTION_IDS.length ? "brief-to-parameters" : ""); setNotice(t("Scenario archived.")); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  const copyScenarioToEditor = () => {
    if (!currentScenario?.definition) return;
    const copiedStages = cloneStagesForScenarioEditor(currentScenario.definition.stages, `draft-${crypto.randomUUID()}`);
    const positions = Object.fromEntries(currentScenario.definition.stages.flatMap((stage, index) => {
      const position = currentScenario.definition?.editorLayout?.positions[stage.stageId];
      return position && copiedStages[index] ? [[copiedStages[index].stageId, position] as const] : [];
    }));
    setTitle(`${currentScenario.title} (copy)`); setDraftStages(copiedStages);
    setDraftEditorLayout(positions); setConstructorEditingCopy(true); setConstructorOpen(true); setConstructorDraftKey((value) => value + 1);
    setNotice(t("Copied route to the user-chain editor. Save it as a new user scenario to edit it."));
  };

  const openNodeflow = () => {
    if (!currentScenario?.definition) return;
    setConstructorEditingCopy(false);
    setConstructorOpen(true);
    if (!embedded) router.push(`/automation?constructor=${encodeURIComponent(currentScenario.id)}`, { scroll: false });
  };

  const saveNodeflowScenario = async (draft: { title: string; stages: AutomationStageDefinition[]; positions: Record<string, { x: number; y: number }>; templateVariablesText: string }) => {
    if (!currentScenario?.definition) throw new Error("Сценарий не выбран.");
    const createCopy = currentScenario.origin !== "user" || constructorEditingCopy;
    if (createCopy) {
      const id = `user-${crypto.randomUUID()}`;
      const definition = serializeNodeflowScenario(currentScenario.definition, { id, version: 1, title: draft.title, stages: draft.stages, positions: draft.positions, templateVariablesText: draft.templateVariablesText });
      await requestJson("/api/am-stage/automation/scenarios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: { id, title: draft.title, definition } }) });
      await loadScenarios(); setScenarioId(id); setConstructorEditingCopy(false); setDraftStages(draft.stages); setDraftEditorLayout(draft.positions); setTitle(draft.title); setPreview(null); setPreviewSignature(""); setNotice("Пользовательская версия сохранена; встроенный сценарий не изменён.");
      return;
    }
    const definition = serializeNodeflowScenario(currentScenario.definition, { id: currentScenario.id, version: currentScenario.version + 1, title: draft.title, stages: draft.stages, positions: draft.positions, templateVariablesText: draft.templateVariablesText });
    await requestJson(`/api/am-stage/automation/scenarios/${encodeURIComponent(currentScenario.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedVersion: currentScenario.version, definition, title: draft.title }) });
    await loadScenarios(); setScenarioId(currentScenario.id); setDraftStages(draft.stages); setDraftEditorLayout(draft.positions); setTitle(draft.title); setPreview(null); setPreviewSignature(""); setNotice("Новая версия пользовательского сценария сохранена.");
  };

  const onNodeflowChange = useCallback((draft: { title: string; stages: AutomationStageDefinition[]; positions: Record<string, { x: number; y: number }>; templateVariablesText: string }) => {
    setDraftStages(draft.stages); setDraftEditorLayout(draft.positions); setTitle(draft.title); setTemplateVariablesText(draft.templateVariablesText);
  }, []);

  const importLegacy = async () => {
    setBusy(true); setError("");
    try { const saved = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "[]") as unknown[]; const result = await requestJson<{ results: Array<{ id: string; status: string; reason?: string }> }>("/api/am-stage/automation/scenarios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ importLegacy: saved }) }); const issues = result.results.filter((item) => item.status === "incompatible"); setLegacyImportIssues(issues); setNotice(`${t("Legacy chains checked")}: ${result.results.filter((item) => item.status === "imported").length} ${t("imported")}, ${result.results.filter((item) => item.status === "exists").length} ${t("already present")}, ${issues.length} ${t("incompatible; source storage was preserved")}.`); await loadScenarios(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  const downloadScenarioPackage = (definitions: AutomationScenarioDefinition[], multiple: boolean) => {
    const scenarioPackage: AutomationScenarioPackage = { format: AUTOMATION_SCENARIO_PACKAGE_FORMAT, schemaVersion: 1, scenarios: definitions };
    const blob = new Blob([JSON.stringify(scenarioPackage, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = multiple ? "automation-scenarios.json" : `${definitions[0]?.id ?? "automation-scenario"}.scenario.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportCurrentScenarioDefinition = () => {
    if (!currentScenario?.definition) { setError(t("Select a scenario with a definition first.")); return; }
    downloadScenarioPackage([currentScenario.definition], false);
    setNotice(t("Scenario definition exported. Run history and artifacts were not included."));
  };

  const exportSelectedScenarioDefinitions = () => {
    const selected = orderedScenarios.filter((scenario) => scenarioExportIds.includes(scenario.id) && scenario.definition).map((scenario) => scenario.definition!);
    if (!selected.length) { setError(t("Select at least one scenario to export.")); return; }
    if (scenarioExportKind === "overview") {
      const blob = new Blob([JSON.stringify(buildScenarioOverviewPackage(selected), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "automation-scenarios-overview.json";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setScenarioExportDialogOpen(false);
      setNotice(`${t("Scenario overview exported")}: ${selected.length}.`);
      return;
    }
    downloadScenarioPackage(selected, true);
    setScenarioExportDialogOpen(false);
    setNotice(`${t("Scenario definitions exported")}: ${selected.length}.`);
  };

  const exportScenarioCatalog = () => {
    if (!scenarios.length) return;
    const blob = new Blob([stringifyScenarioCatalogPackage(scenarios)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "automation-scenarios-catalog.json";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`${t("Scenario catalog exported")}: ${scenarios.length}.`);
  };

  const openScenarioExportDialog = (kind: "full" | "overview") => {
    setScenarioExportKind(kind);
    setScenarioExportIds([]);
    setScenarioExportDialogOpen(true);
  };

  const chooseScenarioPackage = (mode: "single" | "multiple") => {
    scenarioPackageImportModeRef.current = mode;
    scenarioPackageFileRef.current?.click();
  };

  const importScenarioPackageFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error(t("Scenario package exceeds the 2 MiB import limit."));
      const scenarioPackage: unknown = JSON.parse(await file.text());
      const result = await requestJson<{ imported: string[] }>("/api/am-stage/automation/scenarios/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: scenarioPackageImportModeRef.current, scenarioPackage }),
      });
      await loadScenarios();
      if (result.imported[0]) setScenarioId(result.imported[0]);
      setPreview(null); setPreviewSignature("");
      setNotice(`${t("Imported as new user scenarios")}: ${result.imported.length}. ${t("Imported definitions start at version 1; source version is retained as import metadata.")}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      event.target.value = "";
      setBusy(false);
    }
  };

  const makePreview = async () => {
    if (!scenarioId) return;
    if (isPhantomScenario && validatePhantomAudioSettings(phantomAudio).length) { setError(validatePhantomAudioSettings(phantomAudio).join(" ")); setPreview(null); return; }
    if (nodeflowIssues.length) { setError(`Граф сценария невалиден: ${nodeflowIssues.join(" · ")}`); setPreview(null); return; }
    setBusy(true); setError("");
    try { const result = await requestJson<Preview>("/api/am-stage/automation/plans/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenarioId, inputs: planInputs, overrides: planOverrides }) }); setPreview(result); setPreviewSignature(requestSignature); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const prepareBriefWithCactus = async () => {
    if (scenarioId !== "brief_to_stage2" || !brief.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const proposal = await requestJson<{ status: "ready"; brief: string; confidence: number | null; decodeTps: number | null }>("/api/cactus/prepare-brief", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarioId, query: brief.trim() }),
      });
      const inputs = { ...planInputs, brief: proposal.brief };
      const readiness = await requestJson<Preview>("/api/am-stage/automation/plans/preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarioId, inputs, overrides: planOverrides }),
      });
      const signature = JSON.stringify({ scenarioId, scenarioVersion: currentScenario?.version, inputs, overrides: planOverrides });
      setBrief(proposal.brief); setPreview(readiness); setPreviewSignature(signature);
      setNotice(`Cactus Needle подготовил Brief локально (уверенность ${proposal.confidence === null ? "не указана" : `${Math.round(proposal.confidence * 100)}%`}); ${readiness.blockers.length ? `блокировок: ${readiness.blockers.length}` : "все этапы готовы"}. Run не запускался.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  };
  const start = async () => {
    if (!scenarioId) return; if (isPhantomScenario && validatePhantomAudioSettings(phantomAudio).length) { setError(validatePhantomAudioSettings(phantomAudio).join(" ")); return; } if (nodeflowIssues.length) { setError(`Граф сценария невалиден: ${nodeflowIssues.join(" · ")}`); return; } if (previewSignature !== requestSignature || preview?.blockers.length) { setError(t("Inputs or settings changed; preview readiness again before starting.")); return; } setBusy(true); setError("");
    try { const result = await requestJson<{ run: Run }>("/api/am-stage/automation/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ commandId: crypto.randomUUID(), scenarioId, inputs: planInputs, overrides: planOverrides, title: currentScenario?.title, ...(basedOnRunId ? { parentRunId: basedOnRunId } : {}) }) }); runSelectionGuardRef.current.select(result.run.id); setRun(result.run); setBasedOnRunId(null); syncRunUrl(result.run.id); window.dispatchEvent(new Event("automation:changed")); await refreshHistory(); window.setTimeout(() => void refreshRun(result.run.id), 700); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const stop = async () => { if (!run) return; setBusy(true); try { const result = await requestJson<{ run: Run }>(`/api/am-stage/automation/runs/${run.id}/stop`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ commandId: crypto.randomUUID() }) }); setRun(result.run); window.dispatchEvent(new Event("automation:changed")); window.setTimeout(() => void refreshRun(run.id), 500); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const continueRun = async () => { if (!run) return; setBusy(true); setError(""); try { const result = await requestJson<{ run: Run }>(`/api/am-stage/automation/runs/${run.id}/continue`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ commandId: crypto.randomUUID() }) }); setRun(result.run); window.dispatchEvent(new Event("automation:changed")); await refreshHistory(); window.setTimeout(() => void refreshRun(run.id), 700); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const runNodeRecovery = async () => {
    if (!run || !nodeRecoveryDialog) return;
    setBusy(true); setError("");
    try {
      const nodeAction = nodeRecoveryDialog.kind === "retry_failed_node"
        ? { ...nodeRecoveryDialog, reason: retryReason.trim() }
        : nodeRecoveryDialog.kind === "retry_brief_synthesis"
          ? { ...nodeRecoveryDialog, reason: retryReason.trim(), maxAttempts: briefRetryLimit }
        : nodeRecoveryDialog;
      const result = await requestJson<{ run: Run }>(`/api/am-stage/automation/runs/${run.id}/continue`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commandId: crypto.randomUUID(), nodeAction }),
      });
      setRun(result.run); setNodeRecoveryDialog(null); setRetryReason("");
      window.dispatchEvent(new Event("automation:changed")); await refreshHistory();
      window.setTimeout(() => void refreshRun(run.id), 700);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const exportRun = async () => { if (!run) return; try { const response = await fetch(`/api/am-stage/automation/runs/${encodeURIComponent(run.id)}/export`); if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`); const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `automation-${run.id}.bundle.json`; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } };
  const exportArtifact = (artifact: Run["stages"][number]["artifacts"][number], format: "json" | "txt") => { const value = artifact.payload.data; const file = value && typeof value === "object" && !Array.isArray(value) && (value as { schema?: unknown }).schema === "automation_export_file_v1" ? value as { content: string; fileName: string; mediaType: string } : null; const content = file ? file.content : format === "json" || !Array.isArray(value) ? JSON.stringify(value, null, 2) : value.filter((item) => { const row = item as { current_value?: unknown }; return row.current_value !== undefined && row.current_value !== null; }).map((item) => { const row = item as { technical_name?: string; current_value?: unknown }; return `${row.technical_name ?? "item"}: ${JSON.stringify(row.current_value)}`; }).join("\n"); const blob = new Blob([content], { type: file?.mediaType ?? (format === "json" ? "application/json" : "text/plain;charset=utf-8") }); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = file?.fileName ?? `${artifact.bankId ?? artifact.kind}-${artifact.id}.${format}`; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const isAutomationExportFile = (artifact: Run["stages"][number]["artifacts"][number]) => {
    const data = artifact.payload.data;
    return artifact.kind === "automation-export" && Boolean(data && typeof data === "object" && !Array.isArray(data) && (data as { schema?: unknown }).schema === "automation_export_file_v1");
  };
  const newFromRun = async () => {
    if (!run) return;
    const external = run.plan?.externalInputs;
    const scenario = run.plan?.scenarioRef.id ?? run.scenarioId;
    if (!scenario) return;
    syncRunUrl(); setScenarioId(scenario); setBrief(external?.brief ?? ""); setTopK(run.plan?.budgetPolicies?.topK ?? 50); setPreview(null); setRun(null); setBasedOnRunId(run.id);
    const assembly = external?.briefAssembly;
    if (assembly) {
      setBriefAssemblySources({ reverseQuery: assembly.sources.reverseQuery, interpretations: assembly.sources.interpretations, textFeatures: assembly.sources.textFeatures, trackDraft: assembly.sources.trackDraft, gapDescriptions: assembly.sources.gapDescriptions ?? false }); setBriefExecutor(assembly.executor); setBriefExecutorModel(assembly.model ?? "");
      setTrackDraftSessionId(assembly.trackDraft?.sessionId ?? ""); setTrackDraftLanguage(assembly.trackDraft?.language ?? "en");
      restoredTrackDraftRef.current = assembly.trackDraft ?? null;
      setTrackDraft(assembly.trackDraft ?? null);
    } else {
      setBriefAssemblySources({ reverseQuery: true, interpretations: true, textFeatures: false, trackDraft: false, gapDescriptions: false }); setBriefExecutor("freellmapi"); setBriefExecutorModel("");
      setTrackDraftSessionId(""); setTrackDraftLanguage("en"); setTrackDraft(null); restoredTrackDraftRef.current = null;
    }
    if (external?.assetId) { try { const { asset: meta } = await requestJson<{ asset: Audio }>(`/api/am-stage/automation/assets/${encodeURIComponent(external.assetId)}?meta=1`); setAudio(meta); const length = external.audioDurationSeconds ?? meta.durationSeconds ?? 0; setDuration(length); setRangeStart(external.audioRange?.startSeconds ?? 0); setRangeEnd(external.audioRange?.endSeconds ?? length); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } } else { setAudio(null); setDuration(0); setRangeStart(0); setRangeEnd(0); }
    setNotice(t("New run prepared from saved inputs. Review the route and start when ready."));
  };
  const deleteRun = async () => { if (!run) return; setBusy(true); setError(""); try { await requestJson(`/api/am-stage/automation/runs/${encodeURIComponent(run.id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ commandId: crypto.randomUUID() }) }); setDeleteDialogOpen(false); setRun(null); setPreview(null); syncRunUrl(); setNotice(t("Run deleted. Shared audio assets were kept.")); window.dispatchEvent(new Event("automation:changed")); await refreshHistory(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const stageToStage = (stage: Run["stages"][number], artifact: Run["stages"][number]["artifacts"][number]) => {
    if (!run || !stage.successfulAttemptId || stage.actionId !== "text.qwen.resolved" || artifact.kind !== "parameter-bank" || artifact.bankId !== "qwen-text" || artifact.pass !== "resolved" || artifact.attemptId !== stage.successfulAttemptId || artifact.payload.schemaVersion !== 1 || !Array.isArray(artifact.payload.data)) return;
    router.push(`/am-stage?automationRun=${encodeURIComponent(run.id)}&stage=${encodeURIComponent(stage.stageId)}&attempt=${encodeURIComponent(artifact.attemptId)}&artifact=${encodeURIComponent(artifact.id)}&automationView=1`);
  };

  const viewInStage = (stage: { stageId: string }, artifact: { attemptId: string; id: string }) => { if (!run) return; router.push(`/am-stage?automationRun=${encodeURIComponent(run.id)}&stage=${encodeURIComponent(stage.stageId)}&attempt=${encodeURIComponent(artifact.attemptId)}&artifact=${encodeURIComponent(artifact.id)}&automationView=1`); };
  const nodeflowScenario = currentScenario?.definition && isNodeflowScenario
    ? constructorEditingCopy
      ? { ...currentScenario.definition, title, stages: draftStages, editorLayout: { schemaVersion: 1 as const, positions: draftEditorLayout } }
      : currentScenario.definition
    : null;

  return <div className={`${embedded ? "min-h-0 p-2" : "min-h-screen p-3 sm:p-5"} space-y-4`} data-automation-page data-automation-embedded={embedded || undefined} data-automation-lite={embedded && embeddedLite || undefined}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3"><div><h1 className="text-lg font-semibold">{t("Automation")}</h1><p className="text-xs text-muted-foreground">{t("Reuse AM-Stage searches, model providers and saved audio assets in durable, inspectable runs.")}</p></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void importLegacy()} disabled={busy}>{t("Import saved chains")}</Button><Button size="sm" variant="outline" onClick={() => void loadTestPreset()} disabled={busy}>{t("Test preset")}</Button><Button size="sm" variant="outline" onClick={() => void refreshHistory()}>{t("Refresh history")}</Button></div></header>
    {embedded && <div role="group" aria-label={t("Automation view")} className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant={embeddedLite ? "default" : "outline"} aria-pressed={embeddedLite} onClick={() => setEmbeddedLite(true)}>{t("Lite · быстрый запуск")}</Button>
      <Button type="button" size="sm" variant={!embeddedLite ? "default" : "outline"} aria-pressed={!embeddedLite} onClick={() => setEmbeddedLite(false)}>{t("Полная панель")}</Button>
    </div>}
    <details open={embedded ? !embeddedLite : undefined} className="rounded-md border border-border bg-card/60 p-3" aria-label={t("Scenario JSON tools")}>
      <summary className={embedded ? "hidden" : "cursor-pointer text-sm font-semibold"}>{t("Advanced")}: {t("Scenario JSON tools")}</summary>
      <div className={embedded ? "space-y-2" : "mt-2 space-y-2"}>
      <div><h2 className="text-sm font-semibold">{t("Scenario JSON tools")}</h2><p className="text-[11px] text-muted-foreground">{t("JSON packages contain current scenario definitions and graph layout only. They do not contain Runs, artifacts, audio, Stage sessions or history. Import creates user scenarios, never overwrites an existing ID, and rejects the whole package if any definition or ID conflicts.")}</p></div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || !currentScenario?.definition} onClick={exportCurrentScenarioDefinition}>{t("Export scenario JSON")}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => chooseScenarioPackage("single")}>{t("Import scenario JSON")}</Button>
        <Button size="sm" variant="outline" disabled={busy || !scenarios.some((scenario) => scenario.definition)} onClick={() => openScenarioExportDialog("full")}>{t("Export multiple scenarios JSON")}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => chooseScenarioPackage("multiple")}>{t("Import multiple scenarios JSON")}</Button>
        <Button size="sm" variant="outline" disabled={busy || !scenarios.some((scenario) => scenario.definition)} onClick={() => openScenarioExportDialog("overview")}>{t("Export selected scenarios overview JSON")}</Button>
        <Button size="sm" variant="outline" disabled={busy || scenarios.length === 0} onClick={exportScenarioCatalog}>{t("Export scenario catalog JSON")} · {scenarios.length}</Button>
        <input ref={scenarioPackageFileRef} className="hidden" type="file" accept=".json,application/json" aria-label={t("Choose scenario JSON file")} onChange={(event) => void importScenarioPackageFile(event)} />
      </div>
      </div>
    </details>
    {isNodeflowScenario && currentScenario?.definition && <details open={embedded ? !embeddedLite : undefined} className="rounded-md border border-border bg-card/60 p-3"><summary className="cursor-pointer text-sm font-semibold">{t("Advanced")}: Конструктор сценариев</summary><div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 p-3"><div><strong className="text-sm">Конструктор сценариев</strong><p className="text-[11px] text-muted-foreground">Откройте интерактивный граф выбранного сценария; встроенные определения доступны только для просмотра.</p></div><Button size="sm" onClick={openNodeflow}>Открыть визуальный конструктор</Button></div></details>}
    {constructorOpen && nodeflowScenario && <>
      <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={() => { setConstructorOpen(false); setConstructorEditingCopy(false); if (!embedded) router.replace("/automation", { scroll: false }); }}>{t("Close constructor")}</Button></div>
      <AutomationNodeflowEditor
        key={`${nodeflowScenario.id}:${nodeflowScenario.version}:${constructorDraftKey}`}
        scenario={nodeflowScenario}
        editable={constructorEditingCopy || currentScenario?.origin === "user"}
        layout={constructorEditingCopy ? draftEditorLayout : currentScenario?.definition?.editorLayout?.positions}
        title={constructorEditingCopy ? title : currentScenario?.title ?? nodeflowScenario.title}
        templateVariablesText={templateVariablesText}
        onCreateCopy={copyScenarioToEditor}
        onChange={onNodeflowChange}
        onSave={saveNodeflowScenario}
        onPreview={() => void makePreview()}
        previewReady={!busy && scenarioId === currentScenario?.id}
      />
    </>}
    {legacyImportIssues.length > 0 && <details className="rounded border border-amber-500/40 p-2 text-xs"><summary className="cursor-pointer">{t("Legacy chains that need review")} · {legacyImportIssues.length}</summary><ul className="mt-2 list-disc space-y-1 pl-5">{legacyImportIssues.map((item) => <li key={item.id}><strong>{item.id}</strong>{item.reason ? ` · ${item.reason}` : ""}</li>)}</ul></details>}
    {error && <div role="alert" className="rounded border border-red-500/40 bg-red-950/20 p-2 text-sm text-red-300">{error}</div>}{notice && <div role="status" className="rounded border border-emerald-500/30 p-2 text-sm text-emerald-300">{notice}</div>}
    <div className={`grid grid-cols-1 gap-4 ${embedded && embeddedLite ? "lg:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)]" : "xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,.85fr)]"}`}>
      <section className="space-y-3 rounded-md border border-border bg-card/60 p-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><span className="inline-flex size-6 items-center justify-center rounded-full border border-cyan-300/40 bg-cyan-950/50 text-xs text-cyan-100">1</span>{t("Prepare a run")}</h2>
        <VramSchedulerStatus />
        {!embedded && <label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={autoTopK} onChange={(event) => setAutoTopK(event.target.checked)} /> {t("Automatically allocate Top-K to the action and request budget")}</label>}
        <label className="block text-xs text-muted-foreground">{t("Scenario / chain")}<select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground" value={scenarioId} onChange={(e) => { setScenarioId(e.target.value); setBasedOnRunId(null); setPreview(null); }}>{featuredScenarios.length > 0 && <optgroup label={`Три целевых сценария · ${featuredStageCounts} этапов`}>{featuredScenarios.map((item) => <option key={item.id} value={item.id}>{item.title} · основной</option>)}</optgroup>}{START_INPUT_GROUPS.map((group) => <optgroup key={group.id} label={group.label}>{scenariosByStartInput[group.id].map((item) => <option key={item.id} value={item.id}>{item.title}{item.origin === "user" ? ` · ${t("Custom")}` : ""}</option>)}</optgroup>)}</select></label>
        {(!embedded || embeddedLite) && currentScenario && <div className="flex flex-wrap items-center gap-1.5 text-[10px]" aria-label="Тип входа и совместимость сценария"><span className="rounded-full border border-cyan-400/40 bg-cyan-950/20 px-2 py-1 text-cyan-100">Вход: {START_INPUT_GROUPS.find((item) => item.id === startInputGroup(currentScenario))?.label ?? "—"}</span><span className={`rounded-full border px-2 py-1 ${selectedScenarioReadiness ? selectedScenarioReadiness.group === "ready" ? "border-emerald-500/40 bg-emerald-950/20 text-emerald-200" : selectedScenarioReadiness.group === "unavailable" ? "border-red-500/50 bg-red-950/20 text-red-200" : "border-amber-500/40 bg-amber-950/20 text-amber-200" : "border-border text-muted-foreground"}`}>{selectedScenarioReadiness?.group === "ready" ? "Совместим" : selectedScenarioReadiness?.group === "unavailable" ? "Блокировка" : "Нужно подготовить"}</span>{selectedScenarioReadiness?.reason && <span role={selectedScenarioReadiness.group === "unavailable" ? "alert" : "status"} className={selectedScenarioReadiness.group === "unavailable" ? "basis-full text-red-200" : "basis-full text-amber-200"}>{selectedScenarioReadiness.reason}</span>}</div>}
          {currentScenario && <div className="rounded border border-border/70 p-2 text-xs"><div className="font-medium">{currentScenario.description}</div><div className="mt-1 text-muted-foreground">{t("Version")} {currentScenario.version} · {currentScenario.origin}</div>{definition?.stages.length === 0 && <p className="mt-1 text-amber-300">{t("This preset is preserved but unavailable in the current runner.")}</p>}</div>}
          {embedded && <section className="space-y-1 rounded border border-cyan-400/30 bg-cyan-950/10 p-2 text-[11px]" aria-label={t("Stage inputs for this run")}>
            <strong>{t("Current Stage inputs for this Run")}</strong>
            <div>{t("Scenario")}: {currentScenario?.title ?? t("Loading scenarios…")} · {t("version")} {currentScenario?.version ?? "—"}</div>
            <div>{t("Audio")}: {audio ? `${audio.filename ?? stageInputs?.audioName ?? audio.id} · asset ${audio.id} · ${duration.toFixed(2)} s` : t("No saved Stage audio asset; this scenario cannot use the current Work Axis audio yet.")}</div>
            <div>{t("Selected range")}: {rangeStart.toFixed(2)}–{(rangeEnd || duration).toFixed(2)} s · {Math.max(0, (rangeEnd || duration) - rangeStart).toFixed(2)} s</div>
            <div>{t("Brief")}: {brief.trim() ? brief : t("empty")}</div>
            {chosenActions.some((actionId) => actionId === "audio.gemma.awtd" || actionId === "audio.gemma.resolved") && <div className="border-t border-cyan-400/20 pt-1">{t("Current Stage Gemma settings are shown as inputs; they are not run overrides unless explicitly enabled below.")}</div>}
          </section>}
          {embedded && chosenActions.some((actionId) => actionId === "audio.gemma.awtd" || actionId === "audio.gemma.resolved") && <section className="space-y-2 rounded border border-border/70 p-2" aria-label={t("Gemma audio run overrides")}>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={useStageGemmaOverrides} onChange={(event) => setUseStageGemmaOverrides(event.target.checked)} /><span>{t("Use current Stage Gemma audio settings as explicit overrides for this Run")}</span></label>
            {useStageGemmaOverrides && <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-[11px]">Top-K<Input aria-label="Gemma run Top-K" className="mt-1 h-8" type="number" min={1} max={100} step={1} value={stageGemmaOverrides.topK} onChange={(event) => setStageGemmaOverrides((value) => ({ ...value, topK: Number(event.target.value) }))} /></label>
              <label className="text-[11px]">chunk_seconds<Input aria-label="Gemma run chunk_seconds" className="mt-1 h-8" type="number" min={1} max={GEMMA_AUDIO_DEFAULT_SETTINGS.chunkSeconds} step="0.5" value={stageGemmaOverrides.chunkSeconds} onChange={(event) => setStageGemmaOverrides((value) => ({ ...value, chunkSeconds: Number(event.target.value) }))} /></label>
              <label className="text-[11px]">overlap_seconds<Input aria-label="Gemma run overlap_seconds" className="mt-1 h-8" type="number" min={0} max={2} step="0.1" value={stageGemmaOverrides.overlapSeconds} onChange={(event) => setStageGemmaOverrides((value) => ({ ...value, overlapSeconds: Number(event.target.value) }))} /></label>
            </div>}
            {useStageGemmaOverrides && validateGemmaAudioSettings(stageGemmaOverrides) && <p role="alert" className="text-[10px] text-rose-300">{validateGemmaAudioSettings(stageGemmaOverrides)}</p>}
          </section>}
          <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-xs font-medium">{t("Route catalog")} · {scenarios.length}</summary><div className="mt-2 space-y-2"><Input type="search" aria-label="Поиск сценария по названию или ID" placeholder="Поиск сценария по названию или ID" value={routeQuery} onChange={(event) => setRouteQuery(event.target.value)} />{(["ready", "setup", "unavailable"] as const).map((group) => <section key={group} className="space-y-1"><h3 className="text-[11px] font-semibold uppercase text-muted-foreground">{t(group === "ready" ? "Ready" : group === "setup" ? "Needs setup" : "Unavailable")} · {visibleScenarioGroups[group].length}</h3>{visibleScenarioGroups[group].map(({ scenario, reason }) => { const preparationStages = scenario.definition?.stages.filter((stage) => ["brief.from_crystal", "brief.from_template", "audio.segment"].includes(stage.actionId)).map((stage) => stage.title) ?? []; const featured = SCENARIO_PRIORITY.has(scenario.id); return <article key={scenario.id} className={`flex flex-col gap-1 rounded border p-2 text-[11px] sm:flex-row sm:items-start ${featured ? "border-primary/60 bg-primary/5" : "border-border/60"}`}><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5 font-medium">{scenario.title}{featured && <span className="rounded border border-primary/50 px-1.5 py-0.5 text-[9px] font-semibold text-primary">ЦЕЛЕВОЙ СЦЕНАРИЙ</span>}</div><div className="text-[10px] text-cyan-300">{START_INPUT_GROUPS.find((item) => item.id === startInputGroup(scenario))?.label}{derivesBriefThenSearches(scenario) ? " · аудио → Brief → поиск по Brief" : ""}</div><div className="text-muted-foreground">{t("Goal")}: {scenario.definition?.goal ?? "—"} · {scenario.definition?.stages.length ?? 0} {t("stages")}</div><div className="text-muted-foreground">{t("Outputs")}: {[...new Set(scenario.definition?.stages.flatMap((stage) => stage.outputDefinitions.map((output) => output.kind)) ?? [])].join(", ") || "—"}</div>{preparationStages.length > 0 && <div className="text-muted-foreground">{t("Preparation stages")}: {preparationStages.join(", ")}</div>}{reason && <div className={group === "unavailable" ? "text-red-300" : "text-amber-300"}>{t("Setup needed")}: {reason}</div>}</div><div className="flex shrink-0 flex-col items-end gap-1"><Button size="sm" variant={scenario.id === scenarioId ? "default" : "outline"} disabled={group === "unavailable"} onClick={() => { setScenarioId(scenario.id); setBasedOnRunId(null); setPreview(null); }}>{t("Choose")}</Button><span className="text-right text-[9px] text-muted-foreground">{t("Successful runs")}: {successfulRunCounts === null ? "—" : successfulRunCounts[scenario.id] ?? 0}</span></div></article>; })}{visibleScenarioGroups[group].length === 0 && routeQuery && <p role="status" className="text-xs text-muted-foreground">Совпадений нет.</p>}</section>)}</div></details>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="text-xs text-muted-foreground">{t("Brief / query")}<Textarea className="mt-1 min-h-20" value={brief} onChange={(e) => { setBrief(e.target.value); setPreview(null); }} placeholder={t("Enter a Brief, or choose an explicit preparation source below.")} /></label>
          {scenarioId === "brief_to_stage2" && <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" disabled={busy || !brief.trim()} onClick={() => void prepareBriefWithCactus()}>{busy ? "Cactus подготавливает…" : "Cactus · подготовить Brief и проверить готовность"}</Button><span className="text-[10px] text-muted-foreground">Needle 3 работает локально; эта проверка не запускает Run.</span></div>}
          <div className="space-y-2 rounded border border-border/70 p-2"><div className="text-xs font-medium">{t("Session audio")}</div><div className="text-xs text-muted-foreground">{audio ? `${audio.filename} · ${duration.toFixed(1)} s · ${Math.ceil(audio.sizeBytes / 1024)} KB` : t("No saved audio asset")}</div><div className="flex flex-wrap gap-2"><label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-input px-3 text-xs hover:bg-accent">{audio ? t("Replace audio") : t("Choose audio")}<input className="sr-only" type="file" accept="audio/*" disabled={busy} onChange={(event) => { void uploadAudio(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label><Button size="sm" variant="outline" onClick={() => void loadTestPreset()} disabled={busy}>{t("Test preset")}</Button>{audio && <Button size="sm" variant="ghost" onClick={() => void removeAudioFromWorkbench()}>{t("Remove audio")}</Button>}</div>{uploadProgress !== null && <div className="text-[11px] text-cyan-300" role="status">{t("Uploading audio")} · {uploadProgress}%</div>}{audio && <div className="grid grid-cols-2 gap-2"><label className="text-[11px]">{t("Range start (s)")}<Input type="number" min={0} max={duration} step="0.1" value={rangeStart} onChange={(e) => { setRangeStart(Number(e.target.value)); setPreview(null); }} /></label><label className="text-[11px]">{t("Range end (s)")}<Input type="number" min={rangeStart + 0.1} max={duration} step="0.1" value={rangeEnd} onChange={(e) => { setRangeEnd(Number(e.target.value)); setPreview(null); }} /></label></div>}
            <div className="border-t border-border/60 pt-2"><div className="mb-1 flex items-center justify-between"><span className="text-[11px] font-medium">{t("Saved audio assets")}</span><Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" disabled={busy} onClick={() => void refreshAudioSources()}>{t("Refresh list")}</Button></div><ul className="max-h-24 space-y-1 overflow-y-auto">{audioSources.filter((item) => item.availabilityStatus !== "missing").map((item) => <li key={item.id}><button type="button" disabled={busy} onClick={() => void selectSavedAudio(item.id)} className={`w-full rounded px-1.5 py-1 text-left text-[10px] hover:bg-accent disabled:opacity-50 ${audio?.id === item.id ? "bg-accent/70" : ""}`} title={`${item.id} · sha256 ${item.contentHash ?? "unknown"}`}><span className="block truncate">{item.filename ?? item.id}</span><span className="text-muted-foreground">{Math.ceil(item.sizeBytes / 1024)} KB · {item.references} {t("references")} · {item.contentHash?.slice(0, 12)}</span></button></li>)}</ul>{audioSources.filter((item) => item.availabilityStatus !== "missing").length === 0 && <p className="text-[10px] text-muted-foreground">{t("No saved audio assets")}</p>}</div>
            <div className="border-t border-border/60 pt-2"><div className="mb-1 flex items-center justify-between"><span className="text-[11px] font-medium">{t("Import folder")}</span><span className="text-[10px] text-muted-foreground">{importSources.length}</span></div>{importConfigured ? <ul className="max-h-28 space-y-1 overflow-y-auto">{importSources.map((item) => <li key={item.name}><button type="button" disabled={busy} onClick={() => void importAudio(item.name)} className="w-full rounded px-1.5 py-1 text-left text-[10px] hover:bg-accent disabled:opacity-50" title={`${item.name} · ${item.sizeBytes} bytes`}><span className="block truncate">{item.name}</span><span className="text-muted-foreground">{Math.ceil(item.sizeBytes / 1024)} KB · {item.mimeType}</span></button></li>)}</ul> : <p className="text-[10px] text-amber-300">{t("Import folder is not configured")}</p>}</div>
          </div>
        </div>
        <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-xs font-medium">{t("Brief preparation")}</summary><div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="text-xs">{t("Crystal source")}<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={crystalId} onChange={(event) => chooseCrystal(event.target.value)}><option value="">{t("Select an existing crystal")}</option>{crystals.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.combinationShort ?? item.combination.slice(0, 80)}</option>)}</select></label><label className="text-xs">{t("Explicit template Brief")}<Textarea className="mt-1 min-h-16" value={templateBrief} onChange={(event) => setTemplateBrief(event.target.value)} placeholder={t("Enter the saved template text to use for Template Brief → Qwen")}/></label><label className="text-xs sm:col-span-2">{t("Template substitutions (one key=value per line)")}<Textarea className="mt-1 min-h-14" value={templateVariablesText} onChange={(event) => setTemplateVariablesText(event.target.value)} placeholder={t("style=dark\nscene=cathedral")}/></label><p className="text-[11px] text-muted-foreground sm:col-span-2">{t("Use {{key}} placeholders; every value must be explicit. Selecting a crystal copies its stored combination into Brief and adds the existing Crystal → Brief route. No new draw happens on refresh.")}</p></div></details>
        <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-xs font-medium">{t("Search context")}</summary><div className="mt-2 space-y-3"><div className="flex flex-wrap items-center gap-3"><label className="text-xs">{t("Text index")}<select className="ml-2 h-8 rounded border border-input bg-background px-2" value={textIndex} onChange={(event) => setTextIndex(event.target.value as "qwen3" | "embeddinggemma2")}><option value="qwen3">Qwen3</option><option value="embeddinggemma2">EmbeddingGemma 2</option></select></label><label className="text-xs">Top-K <Input className="ml-2 inline-flex h-8 w-20" type="number" min={1} max={100} value={topK} onChange={(e) => setTopK(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} /></label><label className="text-xs">{t("Search mode")}<select className="ml-2 h-8 rounded border border-input bg-background px-2" value={searchMode} onChange={(event) => setSearchMode(event.target.value as "single" | "transition")}><option value="single">Single query</option><option value="transition">Transition mode</option></select></label>{searchMode === "transition" && <><Input className="h-8 min-w-40 flex-1" aria-label={t("Query B")} placeholder={t("Query B")} value={queryB} onChange={(event) => setQueryB(event.target.value)} /><label className="text-xs">{transitionRatio}%<input className="ml-2 align-middle" type="range" min={0} max={100} value={transitionRatio} onChange={(event) => setTransitionRatio(Number(event.target.value))} /></label></>}</div><fieldset><legend className="text-[11px] font-medium">{t("Sources")}</legend><div className="flex flex-wrap gap-3">{Object.entries(sources).map(([key, enabled]) => <label key={key} className="text-xs"><input type="checkbox" checked={enabled} onChange={() => setSources((current) => ({ ...current, [key]: !current[key as keyof typeof current] }))} /> {key}</label>)}</div></fieldset><fieldset><legend className="text-[11px] font-medium">{t("Retrieval scope")}</legend><div className="flex flex-wrap gap-3">{Object.entries(scopes).map(([key, enabled]) => <label key={key} className="text-xs"><input type="checkbox" checked={enabled} onChange={() => setScopes((current) => ({ ...current, [key]: !current[key as keyof typeof current] }))} /> {key}</label>)}</div></fieldset><fieldset><legend className="text-[11px] font-medium">{t("Domain layers")}: {domainLayers.length}/{ACOUSTIC_DOMAIN_LAYERS.length}</legend><div className="grid gap-1 sm:grid-cols-3">{ACOUSTIC_DOMAIN_LAYERS.map((layer) => <label key={layer.id} className="text-xs"><input type="checkbox" checked={domainLayers.includes(layer.id)} onChange={() => setDomainLayers((current) => current.includes(layer.id) ? current.filter((id) => id !== layer.id) : [...current, layer.id])} /> {layer.label}</label>)}</div></fieldset><label className="text-xs"><input type="checkbox" checked={vocalMatrixMode} onChange={(event) => setVocalMatrixMode(event.target.checked)} /> {t("Vocal Matrix scoped search")}</label><details><summary className="cursor-pointer text-xs">{t("Instruction slots")} · {instructionSlots.filter((slot) => slot.enabled && slot.content.trim()).length}/10 {t("enabled")}</summary><div className="mt-2 max-h-80 space-y-2 overflow-auto">{instructionSlots.map((slot, index) => <div key={slot.id} className="grid gap-1 rounded border border-border/60 p-2 sm:grid-cols-[auto_1fr_auto]"><label className="text-xs"><input type="checkbox" checked={slot.enabled} onChange={(event) => setInstructionSlots((items) => items.map((item, i) => i === index ? { ...item, enabled: event.target.checked } : item))} /> {index + 1}</label><div><Input className="h-7" value={slot.title} aria-label={`${t("Instruction title")} ${index + 1}`} onChange={(event) => setInstructionSlots((items) => items.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} /><Textarea className="mt-1 min-h-14" value={slot.content} aria-label={`${t("Instruction text")} ${index + 1}`} onChange={(event) => setInstructionSlots((items) => items.map((item, i) => i === index ? { ...item, content: event.target.value } : item))} /></div><label className="text-xs">{t("Influence")}<Input className="h-7 w-20" type="number" min={0} max={100} value={slot.influence} onChange={(event) => setInstructionSlots((items) => items.map((item, i) => i === index ? { ...item, influence: Number(event.target.value) } : item))} /></label></div>)}</div></details></div></details>
        <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-xs font-medium">{t("Audio segmentation")}</summary><div className="mt-2 flex flex-wrap items-end gap-3"><label className="text-xs">{t("Window alignment")}<select className="mt-1 h-8 rounded border border-input bg-background px-2" value={segmentMode} onChange={(event) => setSegmentMode(event.target.value as typeof segmentMode)}><option value="uniform">{t("Uniform")}</option><option value="beat">{t("By beats")}</option><option value="transient">{t("By transients")}</option></select></label><label className="text-xs">{t("Count policy")}<select className="mt-1 h-8 rounded border border-input bg-background px-2" value={segmentCountMode} onChange={(event) => setSegmentCountMode(event.target.value as typeof segmentCountMode)}><option value="automatic">{t("Automatic")}</option><option value="at_most">{t("At most N")}</option><option value="exact">{t("Exactly N")}</option></select></label><label className="text-xs">{segmentCountMode === "exact" ? t("Requested windows") : t("Maximum windows")}<Input className="mt-1 h-8 w-24" type="number" min={1} max={500} value={segmentLimit} onChange={(event) => setSegmentLimit(Math.max(1, Math.min(500, Number(event.target.value) || 1)))} /></label>{segmentMode === "uniform" && <label className="text-xs">{t("Target interval (s)")}<Input className="mt-1 h-8 w-24" type="number" min={0.1} step="0.1" value={segmentInterval} onChange={(event) => setSegmentInterval(Math.max(0.1, Number(event.target.value) || 0.1))} /></label>}<p className="text-[11px] text-muted-foreground">{t("The selected audio range is retained; generated windows never exceed the configured maximum.")}</p></div></details>
        {isPhantomScenario && <details className="rounded border border-violet-400/40 bg-violet-950/10 p-2" open={embedded ? !embeddedLite : true}><summary className="cursor-pointer text-xs font-medium">Phantom Audio · text-only time grid</summary><div className="mt-2 grid gap-3 md:grid-cols-3"><label className="grid gap-1 text-xs">Phantom duration (seconds)<Input type="number" min={1} max={300} step="0.01" value={phantomAudio.durationSeconds} onChange={(event) => setPhantomAudio((value) => ({ ...value, durationSeconds: Number(event.target.value) }))} /></label><label className="grid gap-1 text-xs">Number of windows<select className="h-9 rounded-md border border-input bg-background px-2" value={phantomAudio.windowCount} onChange={(event) => setPhantomAudio((value) => ({ ...value, windowCount: Number(event.target.value) }))}>{Array.from({ length: 30 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}</select></label><label className="grid gap-1 text-xs">Maximum window length (seconds)<div className="flex items-center gap-2"><input className="w-full accent-violet-400" aria-label="Maximum phantom window length slider" type="range" min={1} max={300} step="0.01" value={phantomAudio.maxWindowSeconds} onChange={(event) => setPhantomAudio((value) => ({ ...value, maxWindowSeconds: Number(event.target.value) }))} /><Input className="w-24" aria-label="Maximum phantom window length" type="number" min={1} max={300} step="0.01" value={phantomAudio.maxWindowSeconds} onChange={(event) => setPhantomAudio((value) => ({ ...value, maxWindowSeconds: Number(event.target.value) }))} /></div></label></div><p className="mt-2 text-[10px] text-muted-foreground">Brief-only mode: selected or saved audio is excluded from this Run. Text retrieval uses independent Qwen and EmbeddingGemma banks, chronological windows, and Top-K 90 per bank.</p>{validatePhantomAudioSettings(phantomAudio).length > 0 && <p role="alert" className="mt-1 text-[11px] text-rose-300">{validatePhantomAudioSettings(phantomAudio).join(" ")}</p>}</details>}
        {hasTextLlmStages && <details className="rounded border border-border/70 p-2" open={embedded ? !embeddedLite : true}><summary className="cursor-pointer text-xs font-medium">{t("Text LLM node sampling")}</summary><div className="mt-2 flex flex-wrap items-center gap-2"><label className="text-xs">{t("Maximum selected fragments per Reverse Query / interpretation stage")}<Input className="ml-2 inline-flex h-8 w-20" type="number" min={1} max={500} value={textLlmSampleLimit} onChange={(event) => setTextLlmSampleLimit(Math.max(1, Math.min(500, Number(event.target.value) || 1)))} /></label><span className="text-[10px] text-muted-foreground">{t("Default: 5. K=1 selects the first fragment. Audio and Gemma/CLAP/SigLIP banks still analyze every segment.")}</span></div></details>}
        {hasBriefAssemblyStage && <details className="rounded border border-border/70 p-2" open={embedded ? !embeddedLite : true}><summary className="cursor-pointer text-xs font-medium">{t("Brief assembly · sources and executor")}</summary><div className="mt-2 space-y-2"><fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-xs"><legend className="text-[10px] text-muted-foreground">{t("Explicit text sources")}</legend>{([["reverseQuery", "Reverse Query"], ["interpretations", "Per-fragment interpretations"], ["textFeatures", "Text features and tags"], ["gapDescriptions", "LFM3 center descriptions for missing interior nodes"], ["trackDraft", "Saved track description draft"]] as const).map(([key, label]) => <label key={key} className="inline-flex items-center gap-1"><input type="checkbox" checked={briefAssemblySources[key]} onChange={(event) => setBriefAssemblySources((value) => ({ ...value, [key]: event.target.checked }))} />{t(label)}</label>)}</fieldset>{briefAssemblySources.trackDraft && <div className="flex flex-wrap items-center gap-2"><label className="text-[11px]">{t("Saved AM-Stage session")}<select className="ml-1 h-8 max-w-64 rounded border border-input bg-background px-2" value={trackDraftSessionId} onChange={(event) => setTrackDraftSessionId(event.target.value)}><option value="">{t("Choose a saved session")}</option>{stageSessions.map((item) => <option key={item.id} value={item.id}>{item.title} · {formatAutomationTimestamp(item.updated_at)}</option>)}</select></label><label className="text-[11px]">{t("Description language")}<select className="ml-1 h-8 rounded border border-input bg-background px-2" value={trackDraftLanguage} onChange={(event) => setTrackDraftLanguage(event.target.value as "en" | "ru")}><option value="en">EN</option><option value="ru">RU</option></select></label>{trackDraft ? <span className="text-[10px] text-emerald-300">{t("Snapshot loaded")} · {trackDraft.text.length} {t("characters")}</span> : <span role="status" className="text-[10px] text-amber-300">{t("Selected session has no saved natural description in this language, or it is still loading.")}</span>}{trackDraft && <details className="basis-full text-[10px]"><summary className="cursor-pointer">{t("Preview selected saved text")}</summary><p className="mt-1 whitespace-pre-wrap">{trackDraft.text}</p></details>}</div>}<div className="flex flex-wrap items-center gap-2"><label className="text-[11px]">{t("Brief executor")}<select className="ml-1 h-8 rounded border border-input bg-background px-2" value={briefExecutor} onChange={(event) => setBriefExecutor(event.target.value as typeof briefExecutor)}><option value="freellmapi">FreeLLMAPI</option><option value="ollama_settings">{t("Ollama chat model from Settings")}</option><option value="ollama_model">{t("Specific Ollama model")}</option></select></label>{briefExecutor === "ollama_model" && <label className="text-[11px]">{t("Installed Ollama model ID")}<Input className="ml-1 inline-flex h-8 w-56" value={briefExecutorModel} onChange={(event) => setBriefExecutorModel(event.target.value)} placeholder="lfm3-audio:latest" /></label>}</div><p className="text-[10px] text-muted-foreground">{t("Sources are sent only when checked. Selected nodes, source text and actual provider/model are saved with the Run; there is no hidden provider fallback.")}</p></div></details>}
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy || !scenarioId || (isPhantomScenario && validatePhantomAudioSettings(phantomAudio).length > 0)} onClick={() => void makePreview()}><Eye className="mr-1 size-3.5" />{t("Preview readiness")}</Button>{!canControl && <Button size="sm" disabled={busy || !scenarioId || !preview || previewSignature !== requestSignature || Boolean(preview.blockers.length)} onClick={() => void start()}><Play className="mr-1 size-3.5" />{t("Start prepared Run")}</Button>}{canControl && <Button size="sm" variant="destructive" disabled={busy || run?.status === "stopping"} onClick={() => void stop()}>{t("Stop Run")}</Button>}{run && ["failed", "stopped", "interrupted"].includes(run.status) && <Button size="sm" onClick={() => void continueRun()} disabled={busy || reverseRetryBudgetExhausted}>{t("Continue Run")}</Button>}{run && failedReverseNodeId && ["failed", "stopped", "interrupted"].includes(run.status) && <><Button size="sm" variant="outline" disabled={busy || !hasSavedReverseResponse} onClick={() => setNodeRecoveryDialog({ kind: "reuse_saved_response", nodeId: failedReverseNodeId })}>{t("Use saved response")}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => { setRetryReason(""); setNodeRecoveryDialog({ kind: "retry_failed_node", nodeId: failedReverseNodeId }); }}>{t("Retry failed node")}</Button></>}{run && failedBriefNodeId && ["failed", "stopped", "interrupted"].includes(run.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setRetryReason(""); setBriefRetryLimit(3); setNodeRecoveryDialog({ kind: "retry_brief_synthesis", nodeId: failedBriefNodeId }); }}>{t("Retry Brief synthesis step")}</Button>}{run && <Button size="sm" variant="outline" onClick={exportRun}>{t("Export JSON")}</Button>}</div>
        <section className="rounded border border-border/70 bg-background/40 p-2 text-[11px]" aria-label="Текущий контекст сценария">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><strong className="text-xs">{currentScenario?.title ?? "Сценарий не выбран"}</strong><code className="text-[10px] text-muted-foreground">{currentScenario?.id ?? "—"} · v{currentScenario?.version ?? "—"}</code>{basedOnRunId && <span className="text-cyan-200">На основе Run {basedOnRunId.slice(0, 8)}</span>}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground"><span>Аудио: {audio?.filename ?? "не выбрано"}</span><span>Диапазон: {rangeStart.toFixed(2)}–{(rangeEnd || duration).toFixed(2)} с</span><span>Brief: {brief.trim() ? `${brief.trim().slice(0, 120)}${brief.trim().length > 120 ? "…" : ""}` : "пусто"}</span></div>
          {run && <div className="mt-1 border-t border-border/60 pt-1 text-muted-foreground">Открытый Run {run.id.slice(0, 8)} · {run.plan?.scenarioRef.id ?? run.scenarioId ?? "сценарий неизвестен"} · v{run.plan?.scenarioRef.version ?? "?"} · {run.status}</div>}
        </section>
        {preview && <section className={`space-y-2 rounded border p-3 ${previewSignature === requestSignature && preview.blockers.length === 0 ? "border-emerald-500/40 bg-emerald-950/10" : "border-amber-500/40 bg-amber-950/10"}`} aria-live="polite" aria-atomic="false" aria-label="Отчёт проверки готовности">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold">{previewSignature !== requestSignature ? "Предварительная проверка устарела" : preview.blockers.length ? "Есть блокирующие условия" : "Проверка готовности завершена"}</h3><span className="text-[10px] text-muted-foreground">{preview.estimates.stageCount} этапов · {preview.estimates.segmentCount ?? "—"} фрагм. · оценка {preview.estimates.eta === null ? "неизвестна" : `≈ ${Math.round(preview.estimates.eta)} с`} ({preview.estimates.confidence})</span></div>
          <ul className="grid gap-1 sm:grid-cols-2">{preview.route.map((stage) => <li key={stage.stageId} className="flex min-w-0 items-start gap-2 rounded border border-border/50 bg-background/40 px-2 py-1"><span aria-hidden="true" className={stage.readiness === "ready" ? "text-emerald-300" : stage.readiness === "unavailable" ? "text-rose-300" : "text-amber-300"}>{stage.readiness === "ready" ? "✓" : stage.readiness === "unavailable" ? "×" : "!"}</span><div className="min-w-0"><strong className="text-[11px]">{stage.title}</strong><div className="break-words text-[10px] text-muted-foreground">{stage.actionId} · {stage.readiness === "ready" ? "готов" : stage.readiness === "unavailable" ? "недоступен" : "нужна настройка"}{stage.readinessReason ? ` · ${stage.readinessReason}` : ""}</div></div></li>)}</ul>
          {preview.blockers.length > 0 && <div role="alert" className="text-[11px] text-rose-200"><strong>Блокеры:</strong><ul className="list-disc pl-5">{preview.blockers.map((item, index) => <li key={`${item.code}-${index}`}>{item.message}</li>)}</ul></div>}
          {preview.warnings.length > 0 && <div className="text-[11px] text-amber-200"><strong>Предупреждения:</strong><ul className="list-disc pl-5">{preview.warnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}</ul></div>}
          <p className="text-[10px] text-muted-foreground">Готовность проверяет входы и доступность маршрута; это не запуск моделей и не гарантия результата. Запуск доступен только после повторной проверки, если входы или настройки изменились.</p>
        </section>}
        {preview && previewSignature !== requestSignature && <p role="status" className="text-[11px] text-amber-200">{t("Stage inputs or run settings changed after this preview. Preview again before starting.")}</p>}
        {reverseRetryBudgetExhausted && failedReverseNodeId && <p role="status" className="text-xs text-amber-200">{t("Continue reuses saved nodes; this node exhausted its finite retry cycle.")} {failedReverseNodeId} · {t("attempts used")} {failedReverseAttempts} · {t("current cycle")} {failedReverseCycleAttempts}/4. {hasSavedReverseResponse ? t("Use the saved response without a model call, or explicitly confirm a new four-attempt cycle.") : t("Explicitly confirm a new four-attempt cycle to retry this node only.")}</p>}
        <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-xs font-medium">{t("Create a user chain")}</summary><div className="mt-2 space-y-2">{currentScenario?.definition && <Button size="sm" variant="outline" onClick={copyScenarioToEditor}>{t("Copy selected scenario to editor")}</Button>}<Input placeholder={t("Chain name")} value={title} onChange={(e) => setTitle(e.target.value)} /><p className="text-[10px] text-muted-foreground">Typed graph · IDs and ports remain stable; arrows show saved data bindings and their source kinds. Select a source node, then a compatible target to edit connections. Node order cannot move a producer after its consumers.</p><AutomationGraphCanvas graph={draftGraph} canConnect={(sourceId, targetId) => { const sourceIndex = draftStages.findIndex((stage) => stage.stageId === sourceId); const targetIndex = draftStages.findIndex((stage) => stage.stageId === targetId); const source = draftStages[sourceIndex]; const target = draftStages[targetIndex]; return sourceIndex >= 0 && targetIndex > sourceIndex && Boolean(source && target && canDraftConnectSource(target, source, draftStages)); }} onConnect={(sourceId, targetId) => { const targetIndex = draftStages.findIndex((stage) => stage.stageId === targetId); if (targetIndex >= 0) setDraftSource(targetIndex, sourceId, true); }} onDisconnect={(edge) => { if (edge.edgeKind !== "data") return; const targetIndex = draftStages.findIndex((stage) => stage.stageId === edge.to); if (targetIndex >= 0) setDraftSource(targetIndex, edge.from, false); }} /><ol className="space-y-2">{draftStages.map((stage, index) => <li key={stage.stageId} className="rounded border border-border/70 p-2"><div className="flex items-center gap-2"><strong className="flex-1 text-xs">{index + 1}. {t(ACTION_LABELS[stage.actionId])}</strong><code className="max-w-44 truncate text-[9px] text-muted-foreground" title={stage.stageId}>{stage.stageId}</code><button type="button" className="px-1" disabled={moveDraftStageOrder(draftStages, stage.stageId, -1) === null} onClick={() => setDraftStages((items) => moveDraftStageOrder(items, stage.stageId, -1) ?? items)} aria-label={t("Move step up")}>↑</button><button type="button" className="px-1" disabled={moveDraftStageOrder(draftStages, stage.stageId, 1) === null} onClick={() => setDraftStages((items) => moveDraftStageOrder(items, stage.stageId, 1) ?? items)} aria-label={t("Move step down")}>↓</button><button type="button" className="px-1 text-red-300" onClick={() => setDraftStages((items) => removeDraftStage(items, stage.stageId))} aria-label={t("Remove step")}>×</button></div><div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="text-[11px]">{t("Stage title")}<Input className="mt-1 h-8" value={stage.title} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, title: event.target.value }))} /></label><label className="text-[11px]">{t("Stage role")}<Input className="mt-1 h-8" value={stage.role} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, role: event.target.value }))} /></label><label className="inline-flex items-center gap-2 text-[11px]"><input type="checkbox" checked={stage.requiredForGoal} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, requiredForGoal: event.target.checked, outputDefinitions: item.outputDefinitions.map((output) => ({ ...output, required: event.target.checked })), failurePolicy: event.target.checked ? "fail_run" : "continue" }))} />{t("Required for goal")}</label><label className="text-[11px]">{t("On failure")}<select className="ml-2 h-8 rounded border border-input bg-background px-2" value={stage.failurePolicy} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, failurePolicy: event.target.value as "fail_run" | "continue" }))}><option value="fail_run">{t("Fail the run")}</option><option value="continue">{t("Continue with a visible partial result")}</option></select></label><label className="text-[11px]">Top-K override<Input className="mt-1 h-8" type="number" min={1} max={500} value={String(stage.settings.requested.topK ?? topK)} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, topK: Number(event.target.value) }, effective: { ...item.settings.effective, topK: Number(event.target.value) } } }))} /></label>{["audio.clap.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "spec.siglip.resolved"].includes(stage.actionId) && <label className="inline-flex items-center gap-2 text-[11px]"><input type="checkbox" checked={stage.settings.requested.perSegmentResults === true || stage.settings.effective.perSegmentResults === true} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, perSegmentResults: event.target.checked }, effective: { ...item.settings.effective, perSegmentResults: event.target.checked } } }))} />{t("Keep results per audio window")}</label>}{stage.actionId === "brief.from_template" && <label className="text-[11px]">Template Brief<Input className="mt-1 h-8" value={String(stage.settings.requested.templateBrief ?? stage.settings.effective.templateBrief ?? "")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, templateBrief: event.target.value }, effective: { ...item.settings.effective, templateBrief: event.target.value } } }))} /></label>}{stage.actionId === "brief.from_template" && <>{(["mood", "space"] as const).map((key) => <label key={key} className="text-[11px]">Template {key}<Input className="mt-1 h-8" value={String((stage.settings.requested.templateVariables as Record<string, unknown> | undefined)?.[key] ?? (stage.settings.effective.templateVariables as Record<string, unknown> | undefined)?.[key] ?? "")} onChange={(event) => updateDraftStage(index, (item) => { const previous = (item.settings.requested.templateVariables as Record<string, string> | undefined) ?? (item.settings.effective.templateVariables as Record<string, string> | undefined) ?? {}; const templateVariables = { ...previous, [key]: event.target.value }; return { ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, templateVariables }, effective: { ...item.settings.effective, templateVariables } } }; })} /></label>)}</>}{["data.filter", "data.count", "data.select", "data.split"].includes(stage.actionId) && <AutomationDataSettings stage={stage as AutomationStageDefinition & { actionId: "data.filter" | "data.count" | "data.select" | "data.split" }} onPatch={(patch) => updateDraftStage(index, (item) => updateDataOperatorSettings(item, patch))} />}{["flow.if", "flow.router"].includes(stage.actionId) && <AutomationFlowSettings stage={stage as AutomationStageDefinition & { actionId: "flow.if" | "flow.router" }} onPatch={(patch) => updateDraftStage(index, (item) => updateFlowOperatorSettings(item, patch))} />}{stage.actionId === "data.merge" && <>{(["duplicates", "conflicts"] as const).map((policy) => <label key={policy} className="text-[11px]">{policy === "duplicates" ? "Duplicate policy" : "Conflict policy"}<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested[policy] ?? "keep_first")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, [policy]: event.target.value }, effective: { ...item.settings.effective, [policy]: event.target.value } } }))}><option value="keep_first">keep_first</option><option value="keep_last">keep_last</option><option value="error">error</option></select></label>)}</>}{stage.actionId === "text.limit" && <><label className="text-[11px]">Maximum length<Input className="mt-1 h-8" type="number" min={1} value={String(stage.settings.requested.maxChars ?? 1000)} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, maxChars: Number(event.target.value) }, effective: { ...item.settings.effective, maxChars: Number(event.target.value) } } }))} /></label><label className="text-[11px]">Count unit<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested.unit ?? "chars")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, unit: event.target.value }, effective: { ...item.settings.effective, unit: event.target.value } } }))}><option value="chars">chars</option><option value="codepoints">codepoints</option><option value="words">words</option></select></label><label className="text-[11px]">Truncation<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested.truncation ?? "ellipsis")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, truncation: event.target.value }, effective: { ...item.settings.effective, truncation: event.target.value } } }))}><option value="hard">hard</option><option value="ellipsis">ellipsis</option><option value="word_boundary">word_boundary</option></select></label></>}{stage.actionId === "text.assemble" && <><label className="text-[11px]">Assembly template<Input className="mt-1 h-8" value={String(stage.settings.requested.template ?? "")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, template: event.target.value }, effective: { ...item.settings.effective, template: event.target.value } } }))} placeholder="{0} · {1}" /></label><label className="text-[11px]">Separator<Input className="mt-1 h-8" value={String(stage.settings.requested.separator ?? "\\n")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, separator: event.target.value }, effective: { ...item.settings.effective, separator: event.target.value } } }))} /></label><label className="text-[11px]">Missing part policy<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested.missingPolicy ?? "skip")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, missingPolicy: event.target.value }, effective: { ...item.settings.effective, missingPolicy: event.target.value } } }))}><option value="skip">skip</option><option value="placeholder">placeholder</option><option value="error">error</option></select></label><label className="inline-flex items-center gap-2 text-[11px]"><input type="checkbox" checked={stage.settings.requested.includeSourceRefs === true} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, includeSourceRefs: event.target.checked }, effective: { ...item.settings.effective, includeSourceRefs: event.target.checked } } }))} />Include source refs</label></>}{stage.actionId === "data.intersection" && <label className="text-[11px]">Intersection value source<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested.valuePolicy ?? "from_a")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, valuePolicy: event.target.value }, effective: { ...item.settings.effective, valuePolicy: event.target.value } } }))}><option value="from_a">from_a</option><option value="from_b">from_b</option></select></label>}{stage.actionId === "data.difference" && <label className="text-[11px]">Difference mode<select className="mt-1 h-8 w-full rounded border border-input bg-background px-2" value={String(stage.settings.requested.mode ?? "a_minus_b")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, mode: event.target.value }, effective: { ...item.settings.effective, mode: event.target.value } } }))}><option value="a_minus_b">a_minus_b</option><option value="b_minus_a">b_minus_a</option><option value="symmetric">symmetric</option></select></label>}{stage.actionId === "audio.describe_gaps.lfm3" && <label className="text-[11px]">{t("Central LFM3 clip seconds")}<Input className="mt-1 h-8 w-24" type="number" min={0.25} max={30} step={0.25} value={String(stage.settings.requested.gapClipSeconds ?? 8)} onChange={(event) => { const value = Math.max(0.25, Math.min(30, Number(event.target.value) || 0.25)); updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, gapClipSeconds: value }, effective: { ...item.settings.effective, gapClipSeconds: value } } })); }} /><span className="block max-w-56 text-[10px] text-muted-foreground">{t("Centered inside the target node; LFM3 hears only this clip, not the full node.")}</span></label>}{stage.actionId === "audio.describe_segments.lfm3" && <label className="text-[11px]">LFM3 sample limit<Input className="mt-1 h-8 w-24" type="number" min={1} max={500} step={1} value={String(stage.settings.requested.sampleLimit ?? 3)} onChange={(event) => { const value = Math.max(1, Math.min(500, Math.trunc(Number(event.target.value) || 1))); updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, sampleLimit: value }, effective: { ...item.settings.effective, sampleLimit: value } } })); }} /></label>}{stage.actionId === "audio.segment" && <><label className="text-[11px]">{t("Window boundary")}<select className="ml-2 h-8 rounded border border-input bg-background px-2" value={String(stage.settings.requested.boundaryMode ?? "uniform")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, boundaryMode: event.target.value }, effective: { ...item.settings.effective, boundaryMode: event.target.value } } }))}><option value="uniform">Uniform</option><option value="beat">By beats</option><option value="transient">By transients</option></select></label><label className="text-[11px]">{t("Maximum windows")}<Input className="mt-1 h-8" type="number" min={1} max={240} value={String(stage.settings.requested.maximumCount ?? segmentLimit)} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, maximumCount: Number(event.target.value) }, effective: { ...item.settings.effective, maximumCount: Number(event.target.value) } } }))} /></label></>}</div>{(stage.actionId === "flow.if" || stage.actionId === "flow.router") && <AutomationFlowSettings stage={stage as AutomationStageDefinition & { actionId: "flow.if" | "flow.router" }} onPatch={(patch) => updateDraftStage(index, (item) => updateFlowOperatorSettings(item, patch))} />}{stage.actionId === "llm.advisor" && <AutomationAdvisorSettings stage={stage as AutomationStageDefinition & { actionId: "llm.advisor" }} onPatch={(patch) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, ...patch }, effective: { ...item.settings.effective, ...patch } } }))} />}{stage.actionId === "flowmusic.export" && <AutomationFlowmusicSettings stage={stage as AutomationStageDefinition & { actionId: "flowmusic.export" }} onPatch={(patch) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, ...patch }, effective: { ...item.settings.effective, ...patch } } }))} />}{stage.actionId === "flow.join" && <AutomationJoinSettings stage={stage as AutomationStageDefinition & { actionId: "flow.join" }} sourceTitles={Object.fromEntries(draftStages.map((source) => [source.stageId, source.title]))} onPolicies={(policies) => updateDraftStage(index, (item) => updateFlowJoinPolicies(item, policies))} />}<fieldset className="mt-2 rounded border border-border/60 p-2"><legend className="px-1 text-[10px] text-muted-foreground">{t("Data inputs · order is separate")}</legend>{index === 0 ? <p className="text-[10px] text-muted-foreground">{t("This step uses external inputs or preparation settings.")}</p> : <div className="flex flex-wrap gap-x-3 gap-y-1">{draftStages.slice(0, index).filter((source) => canDraftConnectSource(stage, source, draftStages)).map((source) => <label key={source.stageId} className="inline-flex items-center gap-1 text-[10px]"><input type="checkbox" checked={stage.inputBindings.some((binding) => binding.port !== "order" && binding.from === `stage:${source.stageId}`)} onChange={(event) => setDraftSource(index, source.stageId, event.target.checked)} />{source.title}</label>)}</div>}</fieldset>{stage.inputBindings.filter((binding) => binding.port !== "order" && binding.from.startsWith("stage:")).map((binding, bindingIndex) => { const source = draftStages.find((item) => item.stageId === binding.from.slice(6)); const targetInput = portsForStage(stage, draftStages)?.inputs.find((input) => input.id === binding.name); const acceptedKinds = new Set(targetInput ? targetInput.accepts ?? [targetInput.kind] : []); const ports = (source ? portsForStage(source, draftStages)?.outputs.map((output) => ({ port: output.id, kind: output.kind })) ?? source.outputDefinitions : []).filter((output) => output.kind !== "decision" && (!acceptedKinds.size || acceptedKinds.has(output.kind)) && (stage.actionId !== "data.select" || dataSelectAcceptsInputKind(stage.settings.requested.mode, output.kind))); return ports.length > 1 ? <label key={`${binding.from}-${binding.name}`} className="mt-1 flex items-center gap-2 text-[10px]">{binding.name} port<select className="h-7 rounded border border-input bg-background px-2" value={binding.port ?? "result"} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, inputBindings: item.inputBindings.map((candidate) => candidate === binding ? { ...candidate, port: event.target.value } : candidate) }))}>{ports.map((port) => <option key={port.port} value={port.port}>{port.port} · {port.kind}</option>)}</select></label> : null; })}{["data.merge", "data.intersection", "data.difference", "text.assemble", "flow.join"].includes(stage.actionId) && <div className="mt-2 rounded border border-border/60 p-2"><div className="text-[10px] font-medium">{stage.actionId === "text.assemble" ? "Input order (assembly parts are applied in this order)" : stage.actionId === "data.merge" ? "Merge input order (keep_first and keep_last depend on this order)" : "Input order (a/b order affects the result)"}</div><ol className="mt-1 space-y-1">{stage.inputBindings.filter((binding) => binding.port !== "order").map((binding, bindingIndex) => <li key={`${binding.name}-${binding.from}`} className="flex items-center gap-2 text-[10px]"><span className="flex-1">{binding.name} ← {draftStages.find((source) => `stage:${source.stageId}` === binding.from)?.title ?? binding.from}</span><button type="button" disabled={bindingIndex === 0} onClick={() => moveMergeBinding(index, bindingIndex, -1)} aria-label="Move merge input earlier">↑</button><button type="button" disabled={bindingIndex === stage.inputBindings.filter((item) => item.port !== "order").length - 1} onClick={() => moveMergeBinding(index, bindingIndex, 1)} aria-label="Move merge input later">↓</button></li>)}</ol><p className="mt-1 text-[10px] text-muted-foreground">{stage.actionId === "text.assemble" ? "Assembly concatenates selected text artifacts in this order." : stage.actionId === "data.merge" ? "All merge inputs must have compatible types; their order determines which duplicate wins." : "Join accepts compatible inputs in this order and applies each binding policy."}</p></div>}{stage.actionId === "data.merge" && <div className="mt-2 grid gap-2 sm:grid-cols-2">{(["duplicates", "conflicts"] as const).map((key) => <label key={key} className="text-[11px]">{key === "duplicates" ? t("Duplicate key policy") : t("Conflicting value policy")}<select className="ml-2 h-8 rounded border border-input bg-background px-2" value={String(stage.settings.requested[key] ?? stage.settings.effective[key] ?? "keep_first")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, requested: { ...item.settings.requested, [key]: event.target.value }, effective: { ...item.settings.effective, [key]: event.target.value } } }))}><option value="keep_first">keep_first</option><option value="keep_last">keep_last</option><option value="error">error</option></select></label>)}<label className="text-[11px]">Text separator<Input className="mt-1 h-8" value={String(stage.settings.requested.textSeparator ?? "\\n")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, textSeparator: event.target.value }, effective: { ...item.settings.effective, textSeparator: event.target.value } } }))} /></label><label className="text-[11px]">Record-set key field<Input className="mt-1 h-8" value={String(stage.settings.requested.fieldKey ?? "")} onChange={(event) => updateDraftStage(index, (item) => ({ ...item, settings: { ...item.settings, origin: "manual", requested: { ...item.settings.requested, fieldKey: event.target.value }, effective: { ...item.settings.effective, fieldKey: event.target.value } } }))} placeholder="Blank uses full-row identity" /></label></div>}</li>)}</ol><div className="grid grid-cols-1 gap-1 sm:grid-cols-2">{DRAFT_ACTION_IDS.map((action, index) => <button key={`${action}-${index}`} type="button" className="rounded border border-border px-2 py-1 text-left text-[11px] hover:bg-accent" onClick={() => setDraftStages((items) => [...items, makeDraftStage(action, items.length, crypto.randomUUID())])}>{t("Add")}: {t(ACTION_LABELS[action])}</button>)}</div><p className="text-[10px] text-muted-foreground">Only actions with a registered main Automation handler are available here; unsupported AM2-only operators are omitted.</p><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void saveCustomScenario()} disabled={busy}>{t("Save chain")}</Button>{currentScenario?.origin === "user" && <><Button size="sm" variant="outline" onClick={() => void updateCustomScenario()} disabled={busy}>{t("Save new version")}</Button><Button size="sm" variant="destructive" onClick={() => void archiveCustomScenario()} disabled={busy}>{t("Archive scenario")}</Button></>}</div></div></details>
      </section>
      <section className="space-y-3 rounded-md border border-border bg-card/60 p-3"><div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-sm font-semibold"><span className="inline-flex size-6 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-950/50 text-xs text-emerald-100">2</span>{t("Run and track")}</h2>{run && <div className="flex items-center gap-2"><span className="rounded border border-border px-2 py-1 text-xs">{run.status}</span>{ACTIVE.has(run.status) && <span className={`text-[10px] ${streamConnected ? "text-emerald-400" : "text-amber-300"}`} role="status">{streamConnected ? t("Live updates") : t("Reconnecting")}</span>}</div>}</div>{run ? <><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void refreshRun(run.id)}>{t("Refresh run")}</Button><Button size="sm" variant="outline" onClick={exportRun}>{t("Export JSON")}</Button><Button size="sm" variant="outline" disabled={ACTIVE.has(run.status)} onClick={() => void newFromRun()}>{t("New run based on this")}</Button><Button size="sm" variant="destructive" disabled={busy || ACTIVE.has(run.status)} onClick={() => setDeleteDialogOpen(true)}>{t("Delete run")}</Button><Button size="sm" variant="outline" onClick={() => router.push(`/am-stage?automationRun=${encodeURIComponent(run.id)}&automationView=1`)}>{t("Open Run overview in Tri-Modal Stage")}</Button></div>
        <section className="grid gap-2 rounded border border-border/70 bg-background/40 p-2 text-[11px] sm:grid-cols-2" aria-label="Сводка выполнения Run" aria-live={ACTIVE.has(run.status) ? "polite" : undefined}>
          <div><strong>Run {run.id.slice(0, 8)} · {run.status}</strong><div className="break-words text-muted-foreground">Сценарий {run.plan?.scenarioRef.id ?? run.scenarioId ?? "—"} · версия {run.plan?.scenarioRef.version ?? "—"}</div><div className="text-muted-foreground">Этапы: {completedStageCount}/{run.stages.length} завершили выполнение</div></div>
          <div><strong>Артефакты: {runArtifactCounts.total}</strong><div className="text-muted-foreground">Валидные: {runArtifactCounts.valid} · частичные: {runArtifactCounts.partial} · невалидные: {runArtifactCounts.invalid} · без отметки: {runArtifactCounts.unknown}</div><div className="text-muted-foreground">Завершение Run и валидность артефактов учитываются отдельно.</div></div>
          <div className="sm:col-span-2 border-t border-border/60 pt-1 text-muted-foreground"><strong className="text-foreground">Входы, сохранённые в Run:</strong> аудио {run.plan?.externalInputs.audioName ?? run.plan?.externalInputs.assetId ?? "нет"}; диапазон {run.plan?.externalInputs.audioRange ? `${run.plan.externalInputs.audioRange.startSeconds.toFixed(2)}–${run.plan.externalInputs.audioRange.endSeconds.toFixed(2)} с` : "нет"}; Brief {run.plan?.externalInputs.brief ? `${run.plan.externalInputs.brief.slice(0, 180)}${run.plan.externalInputs.brief.length > 180 ? "…" : ""}` : "пустой"}</div>
        </section>
        {embedded && run && <section className="space-y-1 rounded border border-cyan-400/30 bg-cyan-950/10 p-2 text-[11px]" aria-label={t("Frozen Run inputs and settings")}><strong>{t("Inputs frozen for this Run")}</strong><div>Run {run.id} · {t("scenario")} {run.plan?.scenarioRef.id ?? run.scenarioId ?? "—"} · v{run.plan?.scenarioRef.version ?? "—"}</div><div>{t("Audio")}: {run.plan?.externalInputs.audioName ?? run.plan?.externalInputs.assetId ?? t("none")} · asset {run.plan?.externalInputs.assetId ?? "—"}</div><div>{t("Range")}: {run.plan?.externalInputs.audioRange ? [run.plan.externalInputs.audioRange.startSeconds.toFixed(2), "–", run.plan.externalInputs.audioRange.endSeconds.toFixed(2), " s · ", run.plan.externalInputs.audioRange.durationSeconds.toFixed(2), " s"].join("") : t("none")}</div><div>{t("Brief")}: {run.plan?.externalInputs.brief || t("empty")}</div>{runGemmaSettings.map((stage) => { const artifact = run.stages.find((item) => item.stageId === stage.stageId)?.artifacts.at(-1); return <div key={stage.stageId} className="border-t border-cyan-400/20 pt-1"><div>{stage.actionId} · Top-K {String(stage.settings.effective.topK ?? "—")} · chunk_seconds {String(stage.settings.effective.chunkSeconds ?? "—")} · overlap_seconds {String(stage.settings.effective.overlapSeconds ?? "—")}</div><div>{t("Setting sources")}: {Object.entries(stage.settings.resolvedFrom ?? {}).map(([key, value]) => String(key) + "=" + String(value)).join(" · ") || t("unknown")}</div><div>{t("Model")}: {artifact?.payload.modelBinding ? JSON.stringify(artifact.payload.modelBinding) : t("not reported yet")} · {t("artifact")}: {artifact?.id ?? t("pending")}</div></div>; })}<a className="text-primary underline" href={"/automation?run=" + encodeURIComponent(run.id)}>{t("Open this same Run in Automation")}</a></section>}{run.lastErrorSummary && <p role="alert" className="text-xs text-red-300">{run.lastErrorSummary}</p>}<AutomationRunResultHandoff run={run} onView={viewInStage} /><div className="flex items-center gap-2 pt-1 text-xs font-medium text-muted-foreground"><ListChecks className="size-4" />{t("Step execution details")}</div><ol className="space-y-2">{run.stages.map((stage) => { const progress = streamProgress[stage.stageId]; return <li key={stage.id} className="rounded border border-border/70 p-2"><div className="flex flex-wrap items-center justify-between gap-1"><strong className="text-xs">{stage.actionId}</strong><span className="text-xs text-muted-foreground">{stage.status}</span></div>{progress && <div className="text-[10px] text-cyan-300">{progress.phase ?? progress.source ?? t("In progress")}{typeof progress.current === "number" && typeof progress.total === "number" ? ` · ${progress.current}/${progress.total}` : ""}{progress.nodeId ? ` · ${t("Node")} ${progress.nodeId}` : ""}{typeof progress.attempt === "number" ? ` · ${t("Attempt")} ${progress.attempt}/${progress.retryLimit ?? 4}` : ""}{typeof progress.waitMs === "number" ? ` · ${t("Retry wait")} ${(progress.waitMs / 1000).toFixed(1)} s` : ""}{progress.lastError ? ` · ${progress.lastError}` : ""}</div>}{stage.nodeCheckpoints?.length ? <details className="mt-1 text-[10px]"><summary className="cursor-pointer text-cyan-200">{t("Saved node progress")} · {stage.nodeCheckpoints.length}</summary><ul className="mt-1 space-y-1">{stage.nodeCheckpoints.map((item) => { const checkpoint = item.payload.data ?? {}; return <li key={item.id} className="rounded border border-border/50 p-1">{String(checkpoint.segmentId ?? "node")} · {String(checkpoint.status ?? "pending")} · {t("attempts used")} {String(checkpoint.attemptsUsed ?? 0)}{checkpoint.lastError ? ` · ${String(checkpoint.lastError)}` : ""}{checkpoint.status === "succeeded" && <details><summary className="cursor-pointer">{t("Saved node result")}</summary><pre className="max-h-32 overflow-auto whitespace-pre-wrap">{JSON.stringify(checkpoint.result, null, 2)}</pre></details>}</li>; })}</ul></details> : null}{stage.attempts.map((attempt) => <div key={attempt.attemptNumber} className="text-[11px] text-muted-foreground">{t("Attempt")} {attempt.attemptNumber}: {attempt.status}{attempt.error?.message ? ` · ${attempt.error.message}` : ""}</div>)}{stage.artifacts.map((artifact) => <div key={artifact.id} className="mt-2 rounded bg-background/70 p-2"><div className="flex flex-wrap justify-between gap-2 text-[11px]"><span className="flex items-center gap-2">{artifact.kind} · {artifact.bankId ?? t("result")}{artifact.kind !== "automation-export" && <label className="inline-flex items-center gap-1"><input type="checkbox" checked={selectedArtifactIds.includes(artifact.id)} onChange={(event) => setSelectedArtifactIds((ids) => event.target.checked ? [...new Set([...ids, artifact.id])] : ids.filter((id) => id !== artifact.id))} />{t("Use as text-feature source")}</label>}</span><span className="flex gap-2">{stage.status === "succeeded" && <><button type="button" className="text-primary underline" onClick={() => viewInStage(stage, artifact)}>{t("View in Tri-Modal Stage")}</button>{stage.actionId === "text.qwen.resolved" && artifact.kind === "parameter-bank" && artifact.bankId === "qwen-text" && artifact.pass === "resolved" && artifact.attemptId === stage.successfulAttemptId && artifact.payload.schemaVersion === 1 && <button type="button" className="text-primary underline" onClick={() => stageToStage(stage, artifact)}>{t("View Qwen artifact in Tri-Modal Stage")}</button>}</>}{artifact.kind === "automation-export" ? (isAutomationExportFile(artifact) && <button type="button" className="text-primary underline" onClick={() => exportArtifact(artifact, "txt")}>{t("Download file")}</button>) : <><button type="button" className="text-primary underline" onClick={() => exportArtifact(artifact, "txt")}>TXT</button><button type="button" className="text-primary underline" onClick={() => exportArtifact(artifact, "json")}>JSON</button>{artifact.kind === "flowmusic-timeline-phantom" && <button type="button" className="text-violet-300 underline" onClick={() => exportArtifact(artifact, "json")}>FlowMusic Timeline V3 · Phantom</button>}</>}</span></div><div className="mt-1 grid gap-1 text-[10px] text-muted-foreground sm:grid-cols-2"><div>Валидность: <strong className={artifact.validity === "invalid" || artifact.payload.validity === "invalid" ? "text-rose-300" : artifact.validity === "partial" || artifact.payload.validity === "partial" ? "text-amber-200" : "text-emerald-200"}>{artifact.validity ?? artifact.payload.validity ?? "не указана"}</strong> · schema v{artifact.payload.schemaVersion}</div><div className="break-all">Источник: {artifact.attemptId.slice(0, 12)} · inputRefs: {(artifact.payload.inputRefs ?? []).join(", ") || "нет"}</div>{artifact.payload.modelBinding && <div className="break-words sm:col-span-2">Модель/provider: {JSON.stringify(artifact.payload.modelBinding)}</div>}{(artifact.payload.warnings?.length ?? 0) > 0 && <ul className="list-disc pl-5 text-amber-200 sm:col-span-2">{artifact.payload.warnings?.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}</ul>}</div><div className="mt-1 text-[11px]"><AutomationSpecialArtifactView actionId={stage.actionId} kind={artifact.kind} data={artifact.payload.data} artifactId={artifact.id} inputRefs={artifact.payload.inputRefs ?? []} /></div><details className="mt-1"><summary className="cursor-pointer text-[10px] text-muted-foreground">Показать исходный JSON</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] text-muted-foreground">{JSON.stringify(artifact.payload.data, null, 2)}</pre></details></div>)}</li>; })}</ol></> : <div className="space-y-3 rounded border border-dashed border-border p-4"><p className="text-xs text-muted-foreground">{t("Select a scenario and prepare its inputs. Preview readiness, then start the Run beside it.")}</p></div>}
        <div className="border-t border-border pt-3"><div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-xs font-semibold">{t("Run history")}</h3><select aria-label={t("Filter run history")} className="h-7 rounded border border-input bg-background px-2 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">{t("All statuses")}</option>{["running", "finished", "failed", "stopped", "interrupted"].map((value) => <option key={value}>{value}</option>)}</select></div><div className="mb-2 grid grid-cols-1 gap-1 sm:grid-cols-2"><Input aria-label={t("Search history")} placeholder={t("Search history")} value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} /><select aria-label={t("Filter by scenario")} className="h-8 rounded border border-input bg-background px-2 text-xs" value={historyScenario} onChange={(event) => setHistoryScenario(event.target.value)}><option value="all">{t("All scenarios")}</option>{featuredScenarios.length > 0 && <optgroup label="Три целевых сценария">{featuredScenarios.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup>}<optgroup label="Остальные сценарии">{orderedScenarios.filter((item) => !SCENARIO_PRIORITY.has(item.id)).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup></select><Input aria-label={t("Created after")} type="date" value={historyAfter} onChange={(event) => setHistoryAfter(event.target.value)} /><Input aria-label={t("Created before")} type="date" value={historyBefore} onChange={(event) => setHistoryBefore(event.target.value)} /><Button className="sm:col-span-2" size="sm" variant="outline" onClick={() => void refreshHistory()}>{t("Apply history filters")}</Button></div><ul className="max-h-64 space-y-1 overflow-auto">{history.map((item) => <li key={item.id} className="flex items-center gap-2 rounded border border-border/60 px-2 py-1 text-xs"><button type="button" className="min-w-0 flex-1 truncate text-left hover:text-primary" onClick={() => void openRun(item.id)}>{item.title} · {item.status}</button><span className="text-[10px] text-muted-foreground">{formatAutomationTimestamp(item.createdAt)}</span></li>)}{history.length === 0 && <li className="text-xs text-muted-foreground">{t("No saved runs yet.")}</li>}</ul></div>
      </section>
    </div>
    <AlertDialog open={deleteDialogOpen} onOpenChange={(open) => { if (!busy) setDeleteDialogOpen(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{t("Delete run")}</AlertDialogTitle><AlertDialogDescription>{run ? `${run.title}. ${t("Saved shared audio assets are kept.")}` : t("This run will be removed from history.")}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void deleteRun()}>{busy ? t("Deleting…") : t("Delete run")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={Boolean(nodeRecoveryDialog)} onOpenChange={(open) => { if (!busy && !open) setNodeRecoveryDialog(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{nodeRecoveryDialog?.kind === "reuse_saved_response" ? t("Reuse saved Reverse Query response") : t("Retry failed node")}</AlertDialogTitle>
          <AlertDialogDescription>
            {nodeRecoveryDialog?.kind === "reuse_saved_response"
              ? `${nodeRecoveryDialog.nodeId}: ${t("Re-parse the saved model text with the current normalizer; this makes no model request and preserves failed attempts.")}`
              : nodeRecoveryDialog?.kind === "retry_brief_synthesis"
                ? `${nodeRecoveryDialog.nodeId}: ${t("Start an explicit retry cycle for this failed Brief synthesis node only. A timeout can mean the provider completed the earlier request; retrying may create another provider request or charge. Successful upstream nodes are reused.")}`
                : `${nodeRecoveryDialog?.nodeId ?? ""}: ${t("Start one new finite cycle of up to four requests for this node only. Successful nodes and upstream audio stages are reused.")}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {nodeRecoveryDialog?.kind === "retry_failed_node" && <label className="grid gap-1 text-xs"><span>{t("Retry reason")}</span><Textarea value={retryReason} maxLength={500} onChange={(event) => setRetryReason(event.target.value)} placeholder={t("Explain what was corrected before retrying this node.")} /></label>}
        {nodeRecoveryDialog?.kind === "retry_brief_synthesis" && <><label className="grid gap-1 text-xs"><span>{t("Maximum attempts for this explicit retry cycle")}</span><select className="h-9 rounded-md border border-input bg-background px-2" value={briefRetryLimit} onChange={(event) => setBriefRetryLimit(Number(event.target.value))}>{[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}</option>)}</select></label><label className="grid gap-1 text-xs"><span>{t("Retry reason")}</span><Textarea value={retryReason} maxLength={500} onChange={(event) => setRetryReason(event.target.value)} placeholder={t("Explain why you are retrying this Brief step.")} /></label></>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
          <Button type="button" disabled={busy || ((nodeRecoveryDialog?.kind === "retry_failed_node" || nodeRecoveryDialog?.kind === "retry_brief_synthesis") && retryReason.trim().length < 10)} onClick={() => void runNodeRecovery()}>{busy ? t("Continuing…") : nodeRecoveryDialog?.kind === "reuse_saved_response" ? t("Use saved response") : t("Start new retry cycle")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={scenarioExportDialogOpen} onOpenChange={(open) => { if (!busy) setScenarioExportDialogOpen(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{scenarioExportKind === "overview" ? t("Export selected scenarios overview JSON") : t("Export multiple scenarios JSON")}</AlertDialogTitle>
          <AlertDialogDescription>{scenarioExportKind === "overview" ? t("Choose scenarios for a read-only analysis summary. This file cannot be imported or restored.") : t("Choose the current definitions to include. Their stage IDs, bindings, settings and editor layout are preserved.")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setScenarioExportIds(orderedScenarios.filter((scenario) => scenario.definition).map((scenario) => scenario.id))}>{t("Select all")}</Button>
          <Button size="sm" variant="outline" onClick={() => setScenarioExportIds([])}>{t("Clear selection")}</Button>
        </div>
        <div className="max-h-72 space-y-1 overflow-auto rounded border border-border p-2" role="group" aria-label={t("Scenarios to export")}>
          {orderedScenarios.filter((scenario) => scenario.definition).map((scenario) => <label key={scenario.id} className="flex items-start gap-2 rounded px-1 py-1 text-xs hover:bg-accent/40"><input type="checkbox" checked={scenarioExportIds.includes(scenario.id)} onChange={(event) => setScenarioExportIds((ids) => event.target.checked ? [...ids, scenario.id] : ids.filter((id) => id !== scenario.id))} /><span>{scenario.title}{SCENARIO_PRIORITY.has(scenario.id) ? " · ЦЕЛЕВОЙ" : ""} · v{scenario.version} · {scenario.origin}</span></label>)}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
          <span className="mr-auto self-center text-xs text-muted-foreground">{t("Selected scenarios")}: {scenarioExportIds.filter((id) => scenarios.some((scenario) => scenario.id === id && scenario.definition)).length}</span>
          <Button type="button" disabled={busy || scenarioExportIds.length === 0} onClick={exportSelectedScenarioDefinitions}>{scenarioExportKind === "overview" ? t("Export overview JSON") : t("Export selected")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
