import type { ActiveParameter } from "@/lib/rag-v3/types";
import { buildPriorityTimeline, type AudioTimelineSegment } from "@/lib/audio-segment-timeline";
import { validateFlowmusicDocument, type FlowmusicInputArtifact } from "./flowmusic-export";

export const FLOWMUSIC_PRIORITY_TIMELINE_V2 = "FLOWMUSIC_PRIORITY_TIMELINE_V2" as const;
export const FLOWMUSIC_TIMELINE_CHARACTER_LIMIT = 32_000;

export type FlowmusicV2SourceFamily = "clap" | "siglip" | "gemma_audio" | "qwen" | "gemma_text";
export type FlowmusicV2SelectionParameter = {
  parameterId: string;
  sourceFamily: FlowmusicV2SourceFamily;
  similarity: number | null;
  sourceActionId: string;
  windowId?: string;
};
export type FlowmusicV2Description = {
  sourcePlanArtifactId: string | null;
  sourceBankArtifactIds: string[];
  sourceSchemaValidation: { schema: "FLOWMUSIC_PRIORITY_TIMELINE_V1"; ok: true; issues: [] };
  schemaValidation: { schema: typeof FLOWMUSIC_PRIORITY_TIMELINE_V2; ok: true; issues: [] };
  serializedCodePointLength: number;
  characterLimit: number;
  duplicatePolicy: string;
  sourceWarnings: string[];
  omittedValueDiagnostics: { total: number; byFamily: Partial<Record<FlowmusicV2SourceFamily, { count: number; byReason: Record<string, number>; parameterIds: string[] }>>; rows: Array<{ parameterId: string; sourceFamily: FlowmusicV2SourceFamily; reason: string; windowId?: string }> };
  selectionParameters: FlowmusicV2SelectionParameter[];
  limiterDiagnostics?: FlowmusicLimitDiagnostics;
};

type TimelineModelIds = Partial<Record<"clap" | "siglip" | "qwen" | "gemma", string>>;
type Window = { id: string; startSeconds: number; endSeconds: number };
type CandidateValue = { parameterId: string; value: unknown; similarity: number | null; actionId: string; artifactId: string };
type FamilyMaps = {
  clap: Map<string, Map<string, CandidateValue>>;
  siglip: Map<string, Map<string, CandidateValue>>;
  gemma_audio: Map<string, Map<string, CandidateValue>>;
  qwen: Map<string, CandidateValue>;
  gemma_text: Map<string, CandidateValue>;
};
const WINDOW_FAMILIES = ["clap", "siglip", "gemma_audio"] as const;
function isWindowFamily(family: FlowmusicV2SourceFamily): family is typeof WINDOW_FAMILIES[number] { return (WINDOW_FAMILIES as readonly string[]).includes(family); }
const FAMILY_PRESERVATION_ORDER: FlowmusicV2SourceFamily[] = ["gemma_audio", "gemma_text", "qwen", "clap", "siglip"];
const FAMILY_DELETION_ORDER: FlowmusicV2SourceFamily[] = ["siglip", "clap", "qwen", "gemma_text", "gemma_audio"];
const ACTION_FAMILY: Record<string, FlowmusicV2SourceFamily> = {
  "audio.clap.resolved": "clap",
  "spec.siglip.resolved": "siglip",
  "audio.gemma.awtd": "gemma_audio",
  "audio.gemma.resolved": "gemma_audio",
  "text.qwen.resolved": "qwen",
  "text.gemma.awtd": "gemma_text",
  "text.gemma.resolved": "gemma_text",
};
const SOURCE_PRIORITY = "Source priority is Gemma audio → Gemma text → Qwen → CLAP → SigLIP. When one parameter_id occurs across families, its pruning family is the highest-retention family containing it; model similarities are never compared across families.";
const SAME_FAMILY_DUPLICATE_POLICY = "Within one family and parameter_id, keep the row with the highest finite similarity; on a tie use lexicographically smallest actionId, then artifactId. Across windows, pruning similarity is the maximum selected similarity across windows. Global text banks use the same rule. Missing finite similarity blocks trimming if needed.";

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const present = (value: unknown) => value !== undefined && value !== null;
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function parameterRows(value: unknown): ActiveParameter[] {
  const data = object(value);
  const candidates = Array.isArray(value) ? value : Array.isArray(data?.parameters) ? data.parameters : Array.isArray(data?.results) ? data.results : [];
  return candidates.filter((item): item is ActiveParameter => Boolean(object(item)?.technical_name));
}

function selectedValue(parameter: ActiveParameter): unknown {
  const value = (parameter as ActiveParameter & { current_value?: unknown }).current_value;
  return present(value) ? value : undefined;
}

function readWindows(artifact: FlowmusicInputArtifact, windows: Window[]): Map<string, ActiveParameter[]> {
  if (!artifact.actionId || !ACTION_FAMILY[artifact.actionId]) throw new Error(`FLOWMUSIC_SOURCE_UNSUPPORTED: ${artifact.actionId ?? "unknown"} is not an allowed Timeline V2 source.`);
  if (artifact.kind !== "parameter-bank" || !["valid", "partial"].includes(String(artifact.validity))) throw new Error(`FLOWMUSIC_BANK_INVALID: ${artifact.actionId} must be a valid or partial parameter-bank artifact.`);
  const data = object(artifact.data);
  if (data?.schema !== "am_stage_segment_bank_v1" || !Array.isArray(data.segments)) throw new Error(`FLOWMUSIC_SEGMENT_BANK_INVALID: ${artifact.actionId} must contain a per-window bank.`);
  const rows = new Map<string, ActiveParameter[]>();
  for (const raw of data.segments) {
    const row = object(raw);
    if (!row || typeof row.id !== "string" || rows.has(row.id) || !Array.isArray(row.parameters)) throw new Error(`FLOWMUSIC_SEGMENT_BANK_INVALID: ${artifact.actionId} needs unique window IDs and parameter arrays.`);
    rows.set(row.id, parameterRows(row.parameters));
  }
  if (rows.size !== windows.length || windows.some((window) => !rows.has(window.id))) throw new Error(`FLOWMUSIC_SEGMENT_COVERAGE_INVALID: ${artifact.actionId} must include exactly one row per SegmentPlan window.`);
  return rows;
}

function readGlobal(artifact: FlowmusicInputArtifact): ActiveParameter[] {
  if (!artifact.actionId || !ACTION_FAMILY[artifact.actionId]) throw new Error(`FLOWMUSIC_SOURCE_UNSUPPORTED: ${artifact.actionId ?? "unknown"} is not an allowed Timeline V2 source.`);
  if (artifact.kind !== "parameter-bank" || !["valid", "partial"].includes(String(artifact.validity))) throw new Error(`FLOWMUSIC_BANK_INVALID: ${artifact.actionId} must be a valid or partial parameter-bank artifact.`);
  if (object(artifact.data)?.schema === "am_stage_segment_bank_v1") throw new Error(`FLOWMUSIC_GLOBAL_BANK_WINDOWED: ${artifact.actionId} must be a non-windowed text bank.`);
  return parameterRows(artifact.data);
}

function similarityOf(parameter: ActiveParameter): number | null {
  // Match the ranking route's normalized score interval before ordering any deletions.
  return typeof parameter.similarity === "number" && Number.isFinite(parameter.similarity)
    ? Math.max(0, Math.min(1, parameter.similarity))
    : null;
}

function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (value && typeof value === "object") return Object.values(value).every(isJsonValue);
  return false;
}

function compareCandidate(a: CandidateValue, b: CandidateValue): CandidateValue {
  const as = a.similarity ?? Number.NEGATIVE_INFINITY;
  const bs = b.similarity ?? Number.NEGATIVE_INFINITY;
  if (as !== bs) return as > bs ? a : b;
  if (a.actionId !== b.actionId) {
    const gemmaFamily = (actionId: string) => actionId.startsWith("audio.gemma.") || actionId.startsWith("text.gemma.");
    if (gemmaFamily(a.actionId) && gemmaFamily(b.actionId)) {
      const resolvedA = a.actionId.endsWith(".resolved");
      const resolvedB = b.actionId.endsWith(".resolved");
      if (resolvedA !== resolvedB) return resolvedA ? a : b;
    }
    return a.actionId.localeCompare(b.actionId) < 0 ? a : b;
  }
  return a.artifactId.localeCompare(b.artifactId) <= 0 ? a : b;
}

function addCandidate(map: Map<string, CandidateValue>, parameter: ActiveParameter, artifact: FlowmusicInputArtifact, family: FlowmusicV2SourceFamily, warningTarget: string[], omitted: FlowmusicV2Description["omittedValueDiagnostics"]["rows"], windowId?: string) {
  if (!/^[a-z0-9_]+$/u.test(parameter.technical_name)) throw new Error(`FLOWMUSIC_PARAMETER_INVALID: ${parameter.technical_name}`);
  const value = selectedValue(parameter);
  if (!isJsonValue(value)) {
    const reason = typeof parameter.value_status === "string" ? parameter.value_status : "missing_status";
    omitted.push({ parameterId: parameter.technical_name, sourceFamily: family, reason, ...(windowId ? { windowId } : {}) });
    warningTarget.push(`${family}:${parameter.technical_name}${windowId ? `@${windowId}` : ""} omitted because it has no JSON-safe explicit current_value (${reason}).`);
    return;
  }
  const next: CandidateValue = { parameterId: parameter.technical_name, value, similarity: similarityOf(parameter), actionId: artifact.actionId!, artifactId: artifact.artifactId ?? "" };
  const prior = map.get(parameter.technical_name);
  map.set(parameter.technical_name, prior ? compareCandidate(prior, next) : next);
}

function blankFamilyMaps(windows: Window[]): FamilyMaps {
  const windowed = () => new Map(windows.map((window) => [window.id, new Map<string, CandidateValue>()]));
  const global = () => new Map<string, CandidateValue>();
  return { clap: windowed(), siglip: windowed(), gemma_audio: windowed(), qwen: global(), gemma_text: global() };
}

function dspTargets(parameterId: string): Array<{ node: string; parameter: string }> {
  const targets: Array<{ node: string; parameter: string }> = [];
  if (/(distortion|drive|overdrive|saturation)/u.test(parameterId)) targets.push({ node: "Distortion", parameter: "drive" });
  if (/(vocal.*scream.*distortion|scream.*drive)/u.test(parameterId)) targets.push({ node: "Compressor", parameter: "threshold" });
  if (/(compress|threshold)/u.test(parameterId)) targets.push({ node: "Compressor", parameter: parameterId.includes("threshold") ? "threshold" : "amount" });
  if (/(reverb|reflection_density)/u.test(parameterId)) targets.push({ node: "Reverb", parameter: parameterId.includes("density") ? "density" : "mix" });
  if (/(stereo_width|spatial_width|pan_)/u.test(parameterId)) targets.push({ node: "Spatial", parameter: parameterId.includes("pan") ? "pan" : "width" });
  if (/(delay|echo)/u.test(parameterId)) targets.push({ node: "Delay", parameter: "time_or_mix" });
  return targets;
}

function buildEvents(windows: Window[], maps: FamilyMaps) {
  const events: Array<Record<string, unknown>> = [];
  let previous = new Map<string, unknown>();
  for (const window of windows) {
    const current = new Map<string, unknown>();
    const families = ["gemma_audio", "clap", "siglip"] as const;
    for (const family of families) for (const [parameterId, candidate] of maps[family].get(window.id) ?? []) {
      if (/^(iso_language_|technique_|fx_chain_)|^vocal_(delivery_archetype|layer_count|layering_count|allocation_)|vocal_spectral_masking|parallel_vocal_spectral/u.test(parameterId)) current.set(parameterId, candidate.value);
    }
    for (const [parameterId, value] of current) {
      if (!previous.has(parameterId) || previous.get(parameterId) !== value) events.push({ t: window.startSeconds, stem: "VOCAL_MAIN", action: previous.has(parameterId) ? (parameterId.includes("layer") || parameterId.includes("language") ? "SET_LAYER_ROUTING" : "SWITCH_FX_CHAIN") : "INITIALIZE_VOCAL_LAYER", parameter: parameterId, value });
    }
    previous = current;
  }
  return events;
}

function pairs(registry: string[], values: Map<string, CandidateValue>): Array<[number, unknown]> {
  const index = new Map(registry.map((parameterId, position) => [parameterId, position]));
  return [...values.entries()].flatMap(([parameterId, candidate]) => {
    const valueIndex = index.get(parameterId);
    return valueIndex === undefined ? [] : [[valueIndex, candidate.value] as [number, unknown]];
  }).sort((a, b) => a[0] - b[0]);
}

function registry(maps: Map<string, CandidateValue>) { return [...maps.keys()].sort((a, b) => a.localeCompare(b)); }

export function countTimelineCodePoints(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) throw new Error("FLOWMUSIC_JSON_SERIALIZATION_FAILED: value is not JSON serializable.");
  return Array.from(text).length;
}

export function serializeFlowmusicTimelineV2(value: Record<string, unknown>) {
  const issues = validateFlowmusicTimelineV2(value);
  if (issues.length) throw new Error(`FLOWMUSIC_V2_VALIDATION_FAILED: ${issues.join("; ")}`);
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error("FLOWMUSIC_JSON_SERIALIZATION_FAILED: V2 value could not be encoded.");
  return text;
}

export function validateFlowmusicTimelineV2(value: unknown): string[] {
  const issues: string[] = [];
  const data = object(value);
  if (!data) return ["$: document must be an object"];
  if (data.schema !== FLOWMUSIC_PRIORITY_TIMELINE_V2) issues.push(`schema: expected ${FLOWMUSIC_PRIORITY_TIMELINE_V2}`);
  const audio = object(data.audio);
  if (typeof audio?.name !== "string" || !audio.name.trim()) issues.push("audio.name: required non-empty string");
  if (typeof audio?.duration_seconds !== "number" || !Number.isFinite(audio.duration_seconds)) issues.push("audio.duration_seconds: required finite number");
  const sampling = object(data.sampling);
  if (!sampling || typeof sampling.interval_seconds !== "number" || !Number.isFinite(sampling.interval_seconds) || typeof sampling.node_interval_seconds !== "number" || !Number.isFinite(sampling.node_interval_seconds) || sampling.smoothing !== "weighted_median") issues.push("sampling: expected finite intervals and weighted_median smoothing");
  if (data.modality_trust !== undefined || data.validation !== undefined || data.sourcePlan !== undefined || data.sourceBanks !== undefined) issues.push("legacy output-only metadata must not appear in V2 data");
  if (!Array.isArray(data.timeline) || data.timeline.length === 0) issues.push("timeline: expected non-empty array");
  else {
    let previous = Number.NEGATIVE_INFINITY;
    for (const [index, raw] of data.timeline.entries()) {
      const point = object(raw);
      if (typeof point?.t !== "number" || !Number.isFinite(point.t) || round2(point.t) !== point.t || point.t <= previous) issues.push(`timeline[${index}].t: expected strictly increasing two-decimal numeric time`);
      else previous = point.t;
    }
  }
  if (!object(data.dsp_graph)) issues.push("dsp_graph: required object");
  if (data.events !== undefined && (!Array.isArray(data.events) || data.events.length === 0)) issues.push("events: omit only when empty; otherwise require a non-empty array");
  const models = object(data.models);
  if (data.models !== undefined && (!models || Object.entries(models).some(([key, model]) => !["clap", "siglip", "qwen", "gemma"].includes(key) || typeof model !== "string" || !model.trim()))) issues.push("models: expected non-empty model IDs for included sources");
  const registryKeys = ["clap_registry", "siglip_registry", "gemma_audio_registry", "qwen_registry", "gemma_text_registry"];
  const registries = new Map<string, string[]>();
  for (const key of registryKeys) {
    const entries = data[key];
    if (entries === undefined) { registries.set(key, []); continue; }
    if (!Array.isArray(entries) || entries.some((item) => typeof item !== "string") || new Set(entries).size !== entries.length) issues.push(`${key}: expected unique string IDs`);
    else registries.set(key, entries as string[]);
  }
  if (Array.isArray(data.timeline)) for (const [index, raw] of data.timeline.entries()) {
    const point = object(raw);
    for (const [family, key] of [["clap", "clap_registry"], ["siglip", "siglip_registry"], ["gemma_audio", "gemma_audio_registry"]] as const) {
      const values = point?.[family];
      if (values === undefined) continue;
      if (!Array.isArray(values) || values.some((pair) => !Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || Number(pair[0]) < 0 || Number(pair[0]) >= (registries.get(key)?.length ?? 0) || !isJsonValue(pair[1]))) issues.push(`timeline[${index}].${family}: invalid registry/value pair`);
    }
  }
  const global = object(data.global);
  if (global) for (const [family, key] of [["qwen", "qwen_registry"], ["gemma_text", "gemma_text_registry"]] as const) {
    const values = global[family];
    if (values === undefined) continue;
    if (!Array.isArray(values) || values.some((pair) => !Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || Number(pair[0]) < 0 || Number(pair[0]) >= (registries.get(key)?.length ?? 0) || !isJsonValue(pair[1]))) issues.push(`global.${family}: invalid registry/value pair`);
  }
  if (data.global !== undefined && (!global || !Object.keys(global).length)) issues.push("global: omit when no global bank values exist");
  return issues;
}

export function buildAutomationFlowmusicTimelineV2(input: {
  plan: FlowmusicInputArtifact;
  banks: FlowmusicInputArtifact[];
  audioName?: string;
  audioDurationSeconds?: number;
  assetId?: string;
  modelIds: TimelineModelIds;
  settings: Record<string, unknown>;
}): { data: Record<string, unknown>; description: FlowmusicV2Description; segmentRefs: Window[] } {
  if (input.plan.kind !== "segment-plan" || input.plan.validity !== "valid") throw new Error("FLOWMUSIC_SEGMENT_PLAN_INVALID: a valid SegmentPlan artifact is required.");
  const planData = object(input.plan.data);
  if (!Array.isArray(planData?.windows) || !planData.windows.length) throw new Error("FLOWMUSIC_SEGMENT_PLAN_INVALID: at least one window is required.");
  const windows: Window[] = [];
  const ids = new Set<string>();
  for (const raw of planData.windows) {
    const row = object(raw);
    if (!row || typeof row.id !== "string" || !row.id || typeof row.startSeconds !== "number" || !Number.isFinite(row.startSeconds) || typeof row.endSeconds !== "number" || !Number.isFinite(row.endSeconds) || row.startSeconds < 0 || row.endSeconds <= row.startSeconds || ids.has(row.id)) throw new Error("FLOWMUSIC_SEGMENT_PLAN_INVALID: windows need unique IDs and finite increasing bounds.");
    ids.add(row.id); windows.push({ id: row.id, startSeconds: row.startSeconds, endSeconds: row.endSeconds });
  }
  const duration = Number(input.audioDurationSeconds ?? windows.at(-1)?.endSeconds ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("FLOWMUSIC_MISSING_AUDIO: audio duration must be positive.");
  if (!input.banks.length) throw new Error("FLOWMUSIC_BANKS_REQUIRED: at least one supported source bank is required.");

  const maps = blankFamilyMaps(windows);
  const warnings: string[] = [];
  const omittedValueRows: FlowmusicV2Description["omittedValueDiagnostics"]["rows"] = [];
  const sourceIds: string[] = [];
  const artifactRefs: Record<string, string> = {};
  const selectedSources: FlowmusicInputArtifact[] = [];
  for (const bank of input.banks) {
    const family = ACTION_FAMILY[String(bank.actionId)];
    if (!family) throw new Error(`FLOWMUSIC_SOURCE_UNSUPPORTED: ${bank.actionId ?? "unknown"} is not an allowed Timeline V2 source.`);
    if (bank.artifactId && sourceIds.includes(bank.artifactId)) throw new Error(`FLOWMUSIC_SOURCE_DUPLICATE: artifact ${bank.artifactId} is bound more than once.`);
    if (bank.artifactId) sourceIds.push(bank.artifactId);
    artifactRefs[bank.artifactId ?? bank.actionId ?? family] = family;
    selectedSources.push(bank);
    if (bank.validity === "partial") warnings.push(`${bank.actionId} artifact ${bank.artifactId ?? "(unidentified)"} is partial; its available rows were included.`);
    if (isWindowFamily(family)) {
      const rows = readWindows(bank, windows);
      for (const window of windows) {
        const values = maps[family].get(window.id)!;
        for (const parameter of rows.get(window.id) ?? []) addCandidate(values, parameter, bank, family, warnings, omittedValueRows, window.id);
      }
    } else {
      const values = maps[family] as Map<string, CandidateValue>;
      for (const parameter of readGlobal(bank)) addCandidate(values, parameter, bank, family, warnings, omittedValueRows);
    }
  }
  if (!selectedSources.some((source) => WINDOW_FAMILIES.includes(ACTION_FAMILY[String(source.actionId)] as typeof WINDOW_FAMILIES[number]))) throw new Error("FLOWMUSIC_WINDOW_SOURCE_REQUIRED: Timeline V2 needs at least one CLAP, SigLIP, or Gemma audio window bank.");

  const clapRegistry = registry(new Map([...maps.clap.values()].flatMap((items) => [...items.entries()])));
  const siglipRegistry = registry(new Map([...maps.siglip.values()].flatMap((items) => [...items.entries()])));
  const gemmaAudioRegistry = registry(new Map([...maps.gemma_audio.values()].flatMap((items) => [...items.entries()])));
  const qwenRegistry = registry(maps.qwen);
  const gemmaTextRegistry = registry(maps.gemma_text);
  const clapRows = windows.map((window) => [...(maps.clap.get(window.id)?.values() ?? [])].map((item) => ({ technical_name: item.parameterId, current_value: item.value, similarity: item.similarity ?? Number.NaN } as ActiveParameter)));
  const siglipRows = windows.map((window) => [...(maps.siglip.get(window.id)?.values() ?? [])].map((item) => ({ technical_name: item.parameterId, current_value: item.value, similarity: item.similarity ?? Number.NaN } as ActiveParameter)));
  const audioSegments: AudioTimelineSegment[] = windows.map((window, index) => ({ time: window.startSeconds, offset: window.startSeconds, duration: window.endSeconds - window.startSeconds, clap: clapRows[index]!, siglip: siglipRows[index]! }));
  const interval = windows.length > 1 ? windows[1]!.startSeconds - windows[0]!.startSeconds : windows[0]!.endSeconds - windows[0]!.startSeconds;
  const nodeInterval = Math.max(interval, ...windows.map((window) => window.endSeconds - window.startSeconds));
  const audioName = String(input.audioName ?? "").trim() || input.assetId || "audio";
  const v1 = buildPriorityTimeline(audioSegments, { audioName, audioDuration: duration, rawInterval: interval, nodeInterval, blend: false, clapWeight: Number(input.settings.clapWeight ?? 0.5), vocalMatrix: input.settings.vocalMatrix === true }) as Record<string, unknown>;
  const v1Issues = validateFlowmusicDocument(v1);
  if (v1Issues.length) throw new Error(`FLOWMUSIC_V1_SOURCE_VALIDATION_FAILED: ${v1Issues.join("; ")}`);
  const roundedTimes = windows.map((window) => round2(window.startSeconds));
  for (let index = 1; index < roundedTimes.length; index += 1) {
    if (roundedTimes[index]! <= roundedTimes[index - 1]!) throw new Error(`FLOWMUSIC_TIME_ROUNDING_COLLISION: windows ${windows[index - 1]!.id} (${windows[index - 1]!.startSeconds}) and ${windows[index]!.id} (${windows[index]!.startSeconds}) become ${roundedTimes[index - 1]!.toFixed(2)}s and ${roundedTimes[index]!.toFixed(2)}s; adjust the plan spacing.`);
  }
  const timeline = windows.map((window, index) => {
    const point: Record<string, unknown> = { t: roundedTimes[index] };
    const clapPairs = pairs(clapRegistry, maps.clap.get(window.id)!); if (clapPairs.length) point.clap = clapPairs;
    const siglipPairs = pairs(siglipRegistry, maps.siglip.get(window.id)!); if (siglipPairs.length) point.siglip = siglipPairs;
    const gemmaPairs = pairs(gemmaAudioRegistry, maps.gemma_audio.get(window.id)!); if (gemmaPairs.length) point.gemma_audio = gemmaPairs;
    return point;
  });
  const sampling = object(v1.sampling)!;
  const modelIds: Record<string, string> = {};
  const safeModelId = (value: string | undefined) => value && !/^(?:[a-z]:[\\/]|\\\\|\/)/iu.test(value) ? value : undefined;
  if (clapRegistry.length && safeModelId(input.modelIds.clap)) modelIds.clap = safeModelId(input.modelIds.clap)!;
  if (siglipRegistry.length && safeModelId(input.modelIds.siglip)) modelIds.siglip = safeModelId(input.modelIds.siglip)!;
  if (qwenRegistry.length && safeModelId(input.modelIds.qwen)) modelIds.qwen = safeModelId(input.modelIds.qwen)!;
  if ((gemmaAudioRegistry.length || gemmaTextRegistry.length) && safeModelId(input.modelIds.gemma)) modelIds.gemma = safeModelId(input.modelIds.gemma)!;
  const data: Record<string, unknown> = {
    schema: FLOWMUSIC_PRIORITY_TIMELINE_V2,
    audio: { name: audioName, duration_seconds: duration },
    sampling: { interval_seconds: round2(Number(sampling.interval_seconds)), node_interval_seconds: round2(Number(sampling.node_interval_seconds)), smoothing: "weighted_median" },
    ...(Object.keys(modelIds).length ? { models: modelIds } : {}),
    ...(clapRegistry.length ? { clap_registry: clapRegistry } : {}),
    ...(siglipRegistry.length ? { siglip_registry: siglipRegistry } : {}),
    ...(gemmaAudioRegistry.length ? { gemma_audio_registry: gemmaAudioRegistry } : {}),
    ...(qwenRegistry.length ? { qwen_registry: qwenRegistry } : {}),
    ...(gemmaTextRegistry.length ? { gemma_text_registry: gemmaTextRegistry } : {}),
    timeline,
    ...(qwenRegistry.length || gemmaTextRegistry.length ? { global: {
      ...(qwenRegistry.length ? { qwen: pairs(qwenRegistry, maps.qwen) } : {}),
      ...(gemmaTextRegistry.length ? { gemma_text: pairs(gemmaTextRegistry, maps.gemma_text) } : {}),
    } } : {}),
    dsp_graph: Object.fromEntries([...new Set([...clapRegistry, ...siglipRegistry, ...gemmaAudioRegistry, ...qwenRegistry, ...gemmaTextRegistry])].map((parameterId) => [parameterId, dspTargets(parameterId)]).filter(([, targets]) => targets.length)),
  };
  const events = buildEvents(windows, maps);
  if (events.length) data.events = events;
  if (input.settings.vocalMatrix === true) data.vocal_allocation_matrix = true;
  const validationIssues = validateFlowmusicTimelineV2(data);
  if (validationIssues.length) throw new Error(`FLOWMUSIC_V2_VALIDATION_FAILED: ${validationIssues.join("; ")}`);
  const serialized = JSON.stringify(data);
  if (serialized === undefined) throw new Error("FLOWMUSIC_JSON_SERIALIZATION_FAILED: V2 could not be encoded.");
  const selectionParameters: FlowmusicV2SelectionParameter[] = [];
  for (const family of FAMILY_PRESERVATION_ORDER) {
    if (isWindowFamily(family)) {
      const familyMaps = maps[family];
      const ids = new Set([...familyMaps.values()].flatMap((items) => [...items.keys()]));
      for (const parameterId of [...ids].sort()) {
        const candidates = [...familyMaps.entries()].flatMap(([windowId, items]) => items.has(parameterId) ? [{ ...items.get(parameterId)!, windowId }] : []);
        const top = candidates.reduce<(CandidateValue & { windowId: string })>((best, item) => compareCandidate(best, item) === item ? item : best, candidates[0]!);
        selectionParameters.push({ parameterId, sourceFamily: family, similarity: top.similarity, sourceActionId: top.actionId, windowId: top.windowId });
      }
    } else {
      const values = maps[family];
      for (const candidate of [...values.values()].sort((a, b) => a.parameterId.localeCompare(b.parameterId))) selectionParameters.push({ parameterId: candidate.parameterId, sourceFamily: family, similarity: candidate.similarity, sourceActionId: candidate.actionId });
    }
  }
  const description: FlowmusicV2Description = {
    sourcePlanArtifactId: input.plan.artifactId ?? null,
    sourceBankArtifactIds: sourceIds,
    sourceSchemaValidation: { schema: "FLOWMUSIC_PRIORITY_TIMELINE_V1", ok: true, issues: [] },
    schemaValidation: { schema: FLOWMUSIC_PRIORITY_TIMELINE_V2, ok: true, issues: [] },
    serializedCodePointLength: countTimelineCodePoints(serialized),
    characterLimit: FLOWMUSIC_TIMELINE_CHARACTER_LIMIT,
    duplicatePolicy: `${SAME_FAMILY_DUPLICATE_POLICY} ${SOURCE_PRIORITY}`,
    sourceWarnings: [...new Set(warnings)],
    omittedValueDiagnostics: {
      total: omittedValueRows.length,
      byFamily: Object.fromEntries([...new Set(omittedValueRows.map((row) => row.sourceFamily))].map((family) => {
        const rows = omittedValueRows.filter((row) => row.sourceFamily === family);
        const byReason = Object.fromEntries([...new Set(rows.map((row) => row.reason))].map((reason) => [reason, rows.filter((row) => row.reason === reason).length]));
        return [family, { count: rows.length, byReason, parameterIds: [...new Set(rows.map((row) => row.parameterId))].sort() }];
      })),
      rows: omittedValueRows,
    },
    selectionParameters,
  };
  return { data, description, segmentRefs: windows };
}

export interface FlowmusicLimitDiagnostics {
  originalLength: number;
  finalLength: number;
  limit: number;
  removedCount: number;
  removedParameters: Array<{ parameterId: string; sourceFamily: FlowmusicV2SourceFamily; similarity: number }>;
  reason: string;
  iterations: number;
  estimatedRemovalCount: number;
  kMinusOneLength: number | null;
  minimalityVerified: boolean;
}

function serializeUnchecked(data: Record<string, unknown>) { return JSON.stringify(data); }

export function removeFlowmusicParameterIds(data: Record<string, unknown>, removedIds: Set<string>) {
  const result = structuredClone(data);
  const pairsByFamily = [
    ["clap_registry", "clap"], ["siglip_registry", "siglip"], ["gemma_audio_registry", "gemma_audio"],
  ] as const;
  const indexMaps = new Map<string, Map<number, number>>();
  for (const [registryKey, family] of pairsByFamily) {
    const oldRegistry = Array.isArray(result[registryKey]) ? result[registryKey] as string[] : [];
    const kept = oldRegistry.filter((parameterId) => !removedIds.has(parameterId));
    const newIndex = new Map(kept.map((parameterId, index) => [parameterId, index]));
    indexMaps.set(family, new Map(oldRegistry.flatMap((parameterId, oldIndex) => newIndex.has(parameterId) ? [[oldIndex, newIndex.get(parameterId)!] as [number, number]] : [])));
    if (kept.length) result[registryKey] = kept;
    else delete result[registryKey];
  }
  const globalRegistry: Record<string, string> = { qwen_registry: "qwen", gemma_text_registry: "gemma_text" };
  const global = object(result.global);
  if (global) {
    for (const [registryKey, family] of Object.entries(globalRegistry)) {
      const oldRegistry = Array.isArray(result[registryKey]) ? result[registryKey] as string[] : [];
      const kept = oldRegistry.filter((parameterId) => !removedIds.has(parameterId));
      const newIndex = new Map(kept.map((parameterId, index) => [parameterId, index]));
      indexMaps.set(family, new Map(oldRegistry.flatMap((parameterId, oldIndex) => newIndex.has(parameterId) ? [[oldIndex, newIndex.get(parameterId)!] as [number, number]] : [])));
      if (kept.length) result[registryKey] = kept;
      else delete result[registryKey];
      const field = global[family];
      if (Array.isArray(field)) {
        const next = field.flatMap((pair) => {
          if (!Array.isArray(pair) || !Number.isInteger(pair[0])) return [];
          const index = indexMaps.get(family)?.get(Number(pair[0]));
          return index === undefined ? [] : [[index, pair[1]]];
        });
        if (next.length) global[family] = next;
        else delete global[family];
      }
    }
    if (!Object.keys(global).length) delete result.global;
  }
  if (Array.isArray(result.timeline)) result.timeline = (result.timeline as Array<Record<string, unknown>>).map((point) => {
    const next = { ...point };
    for (const family of WINDOW_FAMILIES) {
      const field = next[family];
      if (!Array.isArray(field)) continue;
      const pairs = field.flatMap((pair) => {
        if (!Array.isArray(pair) || !Number.isInteger(pair[0])) return [];
        const index = indexMaps.get(family)?.get(Number(pair[0]));
        return index === undefined ? [] : [[index, pair[1]]];
      });
      if (pairs.length) next[family] = pairs;
      else delete next[family];
    }
    return next;
  });
  const graph = object(result.dsp_graph);
  if (graph) for (const parameterId of removedIds) delete graph[parameterId];
  if (Array.isArray(result.events)) {
    const events = (result.events as Array<Record<string, unknown>>).filter((event) => !removedIds.has(String(event.parameter ?? "")));
    if (events.length) result.events = events;
    else delete result.events;
  }
  const models = object(result.models);
  if (models) {
    if (!Array.isArray(result.clap_registry)) delete models.clap;
    if (!Array.isArray(result.siglip_registry)) delete models.siglip;
    if (!Array.isArray(result.qwen_registry)) delete models.qwen;
    if (!Array.isArray(result.gemma_audio_registry) && !Array.isArray(result.gemma_text_registry)) delete models.gemma;
    if (Object.keys(models).length) result.models = models;
    else delete result.models;
  }
  if (Object.keys(result).includes("clap_registry") && !Array.isArray(result.clap_registry)) delete result.clap_registry;
  if (Object.keys(result).includes("siglip_registry") && !Array.isArray(result.siglip_registry)) delete result.siglip_registry;
  if (!Array.isArray(result.events)) delete result.events;
  if (!Array.isArray(result.timeline)) delete result.timeline;
  const remainingFamilies = ["clap_registry", "siglip_registry", "qwen_registry", "gemma_audio_registry", "gemma_text_registry"];
  if (!remainingFamilies.some((key) => Array.isArray(result[key]))) delete result.models;
  return result;
}

function candidateDeletionOrder(selection: FlowmusicV2SelectionParameter[]): Array<FlowmusicV2SelectionParameter & { similarity: number }> {
  const grouped = new Map<string, FlowmusicV2SelectionParameter[]>();
  for (const entry of selection) grouped.set(entry.parameterId, [...(grouped.get(entry.parameterId) ?? []), entry]);
  const result: Array<FlowmusicV2SelectionParameter & { similarity: number }> = [];
  for (const family of FAMILY_DELETION_ORDER) {
    const items = [...grouped.values()].flatMap((entries) => {
      const highestRetentionFamily = FAMILY_PRESERVATION_ORDER.find((sourceFamily) => entries.some((entry) => entry.sourceFamily === sourceFamily));
      if (highestRetentionFamily !== family) return [];
      const sourceEntries = entries.filter((entry) => entry.sourceFamily === family);
      const scores = sourceEntries.map((entry) => entry.similarity).filter((score): score is number => typeof score === "number" && Number.isFinite(score));
      if (!scores.length) throw new Error(`FLOWMUSIC_SIMILARITY_MISSING: ${entries[0]!.parameterId} in ${family} has no finite source similarity; no removal order was inferred.`);
      return [{ ...sourceEntries[0]!, similarity: Math.max(...scores) }];
    });
    items.sort((a, b) => a.similarity - b.similarity || a.parameterId.localeCompare(b.parameterId));
    result.push(...items);
  }
  return result;
}

export function limitFlowmusicTimelineV2(input: {
  data: Record<string, unknown>;
  description: FlowmusicV2Description | Record<string, unknown>;
  limit?: number;
  selectionOverride?: FlowmusicV2SelectionParameter[];
}) {
  const limit = input.limit ?? FLOWMUSIC_TIMELINE_CHARACTER_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("FLOWMUSIC_CHARACTER_LIMIT_INVALID: limit must be a positive integer.");
  const originalData = structuredClone(input.data);
  const originalText = serializeFlowmusicTimelineV2(originalData);
  const originalLength = countTimelineCodePoints(originalText);
  const description = input.description as Record<string, unknown>;
  const selection = input.selectionOverride ?? (Array.isArray(description.selectionParameters) ? description.selectionParameters as FlowmusicV2SelectionParameter[] : []);
  if (originalLength <= limit) return {
    originalData, intermediateData: null, data: originalData, originalLength, finalLength: originalLength, removedParameters: [] as FlowmusicLimitDiagnostics["removedParameters"], kMinusOneLength: null,
    diagnostics: { originalLength, finalLength: originalLength, limit, removedCount: 0, removedParameters: [], reason: "The minified V2 payload was within the character limit.", iterations: 0, estimatedRemovalCount: 0, kMinusOneLength: null, minimalityVerified: true } satisfies FlowmusicLimitDiagnostics,
  };
  const ordered = candidateDeletionOrder(selection);
  if (!ordered.length) throw new Error(`FLOWMUSIC_CHARACTER_LIMIT_EXCEEDED: serialized length ${originalLength} exceeds ${limit}; no selected parameters are eligible for removal.`);
  const allIds = ordered.map((item) => item.parameterId);
  const baselineDrops = allIds.map((parameterId) => originalLength - countTimelineCodePoints(serializeUnchecked(removeFlowmusicParameterIds(originalData, new Set([parameterId]))))).filter((size) => size > 0);
  const averageRemovalSize = baselineDrops.length ? baselineDrops.reduce((sum, size) => sum + size, 0) / baselineDrops.length : 0;
  if (!Number.isFinite(averageRemovalSize) || averageRemovalSize <= 0) throw new Error(`FLOWMUSIC_CHARACTER_LIMIT_EXCEEDED: serialized length ${originalLength} exceeds ${limit}, but parameter removal does not reduce the payload.`);
  const estimatedRemovalCount = Math.min(ordered.length, Math.max(1, Math.ceil((originalLength - limit) / averageRemovalSize)));
  const makeAttempt = (count: number) => {
    const selected = ordered.slice(0, count);
    const removedIds = new Set(selected.map((item) => item.parameterId));
    const data = removeFlowmusicParameterIds(originalData, removedIds);
    const length = countTimelineCodePoints(serializeUnchecked(data));
    return { selected, data, length };
  };
  let count = estimatedRemovalCount;
  let attempt = makeAttempt(count);
  let intermediateData = structuredClone(attempt.data);
  let iterations = 1;
  if (attempt.length > limit) {
    while (attempt.length > limit && count < ordered.length) {
      count += 1;
      attempt = makeAttempt(count);
      iterations += 1;
    }
  } else {
    while (count > 1) {
      const smaller = makeAttempt(count - 1);
      iterations += 1;
      if (smaller.length > limit) { attempt = makeAttempt(count); iterations += 1; break; }
      count -= 1; attempt = smaller;
    }
  }
  if (attempt.length > limit) throw new Error(`FLOWMUSIC_CHARACTER_LIMIT_EXCEEDED: after removing all ${ordered.length} eligible parameter IDs, serialized length ${attempt.length} remains above ${limit}; JSON was not truncated.`);
  const kMinusOneLength = count > 0 ? countTimelineCodePoints(serializeUnchecked(makeAttempt(count - 1).data)) : null;
  const minimalityVerified = count > 0 && kMinusOneLength !== null && kMinusOneLength > limit;
  if (!minimalityVerified) throw new Error(`FLOWMUSIC_MINIMALITY_CHECK_FAILED: removed ${count} parameter IDs but k-1 length ${kMinusOneLength} does not prove minimality under ${limit}.`);
  const removedParameters = attempt.selected.map(({ parameterId, sourceFamily, similarity }) => ({ parameterId, sourceFamily, similarity }));
  const diagnostics: FlowmusicLimitDiagnostics = {
    originalLength, finalLength: attempt.length, limit, removedCount: removedParameters.length, removedParameters,
    reason: `Reduced by ${removedParameters.length} globally unique parameter_id values in the documented source-priority order.`,
    iterations, estimatedRemovalCount, kMinusOneLength, minimalityVerified,
  };
  return { originalData, intermediateData, data: attempt.data, originalLength, finalLength: attempt.length, removedParameters, kMinusOneLength, diagnostics };
}
