import type { ActiveParameter } from "@/lib/rag-v3/types";
import { buildMacroExport } from "@/lib/rag-v3/macro-export";
import { buildPriorityTimeline, type AudioTimelineSegment } from "@/lib/audio-segment-timeline";
import { FLOWMUSIC_PRIORITY_TIMELINE_V2, serializeFlowmusicTimelineV2 } from "./flowmusic-timeline-v2";
import { FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM } from "./flowmusic-timeline-v3";
import { FLOWMUSIC_PHANTOM_CHARACTER_LIMIT, countPhantomTimelineCodePoints } from "./flowmusic-timeline-phantom-v3";
import { extractParameterValueRows, hasExplicitCurrentValue, summarizeParameterValues } from "./parameter-value-diagnostics";

export interface ExportSource {
  artifactId?: string;
  actionId?: string;
  outputPort?: string;
  kind?: string;
  bankId?: string;
  modality?: string;
  validity?: string;
  description?: Record<string, unknown>;
  segmentRefs?: Array<{ id: string; startSeconds: number; endSeconds: number }>;
  data?: unknown;
}

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const isPresent = (value: unknown) => value !== undefined && value !== null;

function bankRows(data: unknown): ActiveParameter[] {
  return extractParameterValueRows(data) as unknown as ActiveParameter[];
}

function fileNamePart(value: unknown) {
  return String(value ?? "source").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 80) || "source";
}

function makeFile(name: string, content: string, format: "txt" | "json", sourceIds: string[]) {
  return {
    kind: "automation-export" as const,
    validity: "valid" as const,
    warnings: [] as string[],
    description: { sourceArtifactIds: sourceIds, fileName: name, mediaType: format === "txt" ? "text/plain;charset=utf-8" : "application/json;charset=utf-8" } as Record<string, unknown>,
    data: {
      schema: "automation_export_file_v1" as const,
      fileName: name,
      mediaType: format === "txt" ? "text/plain;charset=utf-8" : "application/json;charset=utf-8",
      format,
      content,
      sourceArtifactIds: sourceIds,
    },
  };
}

function makeWarning(message: string, source: ExportSource, diagnostics?: ReturnType<typeof summarizeParameterValues>, fallbackValidity: "valid" | "partial" = "partial") {
  return {
    kind: "automation-export" as const,
    validity: diagnostics ? diagnostics.missingRequiredValueCount ? "partial" as const : "valid" as const : fallbackValidity,
    warnings: [message],
    description: diagnostics ? { parameterValueDiagnostics: diagnostics } : undefined,
    data: { schema: "automation_export_warning_v1" as const, message, sourceArtifactId: source.artifactId ?? null, sourceActionId: source.actionId ?? null },
  };
}

function sourceBrief(source: ExportSource): string | null {
  const data = object(source.data);
  const value = data?.text ?? data?.brief;
  return typeof value === "string" && value.trim() ? value : null;
}

function isSegmentBank(source: ExportSource) {
  return source.kind === "parameter-bank" && object(source.data)?.schema === "am_stage_segment_bank_v1";
}

function segmentRows(source: ExportSource) {
  const segments = object(source.data)?.segments;
  if (!Array.isArray(segments)) return [] as Array<{ id: string; parameters: ActiveParameter[] }>;
  return segments.flatMap((value) => {
    const item = object(value);
    if (!item || typeof item.id !== "string" || !Array.isArray(item.parameters)) return [];
    return [{ id: item.id, parameters: item.parameters as ActiveParameter[] }];
  });
}

function timelineExport(sources: ExportSource[], audioName?: string, audioDurationSeconds?: number, plan?: ExportSource) {
  if (!sources.some(isSegmentBank)) throw new Error("PRIORITY_TIMELINE_NO_WINDOW_BANKS: the selected sources contain no per-window parameter bank.");
  const refById = new Map<string, { id: string; startSeconds: number; endSeconds: number }>();
  const planWindows = object(plan?.data)?.windows;
  if (Array.isArray(planWindows)) for (const value of planWindows) {
    const window = object(value);
    if (typeof window?.id === "string" && typeof window.startSeconds === "number" && Number.isFinite(window.startSeconds) && typeof window.endSeconds === "number" && Number.isFinite(window.endSeconds) && window.endSeconds > window.startSeconds) {
      refById.set(window.id, { id: window.id, startSeconds: window.startSeconds, endSeconds: window.endSeconds });
    }
  }
  for (const source of sources) for (const ref of source.segmentRefs ?? []) {
    if (typeof ref.id === "string" && Number.isFinite(ref.startSeconds) && Number.isFinite(ref.endSeconds) && ref.endSeconds > ref.startSeconds) refById.set(ref.id, ref);
  }
  const ids = [...refById.keys()];
  if (!ids.length) throw new Error("PRIORITY_TIMELINE_MISSING_SEGMENT_BOUNDS: the selected per-window banks do not contain a SegmentPlan or timed segment references.");
  const segments: AudioTimelineSegment[] = ids.map((id) => {
    const ref = refById.get(id)!;
    const modalityRows = (action: string) => {
      const source = sources.find((item) => item.actionId === action && isSegmentBank(item));
      return source ? segmentRows(source).find((item) => item.id === id)?.parameters ?? [] : [];
    };
    return { time: ref.startSeconds, offset: ref.startSeconds, duration: ref.endSeconds - ref.startSeconds, clap: modalityRows("audio.clap.resolved"), siglip: modalityRows("spec.siglip.resolved") };
  });
  const duration = Number(audioDurationSeconds ?? Math.max(...[...refById.values()].map((item) => item.endSeconds)));
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("PRIORITY_TIMELINE_MISSING_AUDIO_DURATION: audio duration is unavailable for the selected windowed bank.");
  const starts = [...refById.values()].map((item) => item.startSeconds);
  const ends = [...refById.values()].map((item) => item.endSeconds);
  const interval = starts.length > 1 ? Math.max(0.01, starts[1]! - starts[0]!) : ends[0]! - starts[0]!;
  const base = buildPriorityTimeline(segments, { audioName: audioName || "audio", audioDuration: duration, rawInterval: interval, nodeInterval: Math.max(interval, ...segments.map((segment) => segment.duration)), blend: false }) as Record<string, unknown>;
  const extraSources = sources.filter((source) => isSegmentBank(source) && !["audio.clap.resolved", "spec.siglip.resolved"].includes(source.actionId ?? ""));
  if (extraSources.length) {
    base.automation_sources = extraSources.map((source) => ({
      artifactId: source.artifactId ?? null,
      actionId: source.actionId ?? null,
      bankId: source.bankId ?? null,
      modality: source.modality ?? null,
      segments: ids.map((id) => ({
        id,
        startSeconds: refById.get(id)!.startSeconds,
        endSeconds: refById.get(id)!.endSeconds,
        parameters: segmentRows(source).find((item) => item.id === id)?.parameters ?? [],
      })),
    }));
  }
  base.sourceArtifacts = sources.map((source) => ({ artifactId: source.artifactId ?? null, actionId: source.actionId ?? null, bankId: source.bankId ?? null, modality: source.modality ?? null }));
  base.segmentPlanArtifactId = plan?.artifactId ?? null;
  return base;
}

export function buildAutomationResultExports(input: {
  sources: ExportSource[];
  segmentPlan?: ExportSource;
  audioName?: string;
  audioDurationSeconds?: number;
  forceTimeline?: boolean;
  exactShortText?: boolean;
}) {
  const files: ReturnType<typeof makeFile>[] = [];
  const warnings: ReturnType<typeof makeWarning>[] = [];
  const timelineSources = input.sources.filter(isSegmentBank);
  const flatSources = input.sources.filter((source) => source.kind === "parameter-bank" && !isSegmentBank(source));
  const briefSources = input.sources.filter((source) => source.kind === "brief");
  const existingTimelines = input.sources.filter((source) => source.kind === "flowmusic-timeline" || source.kind === "flowmusic-timeline-phantom");
  const v2Timelines = existingTimelines.filter((source) => object(source.data)?.schema === FLOWMUSIC_PRIORITY_TIMELINE_V2);
  const phantomV3Timelines = existingTimelines.filter((source) => source.kind === "flowmusic-timeline-phantom" && object(source.data)?.schema === FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM);

  if (!input.sources.length && !input.forceTimeline) warnings.push(makeWarning("EXPORT_NO_BOUND_RESULTS: no selected branch or bound producer supplied a result artifact; no empty file was created.", {}));

  if (input.forceTimeline || timelineSources.length) {
    const timeline = input.forceTimeline ? input.sources.filter((source) => source.kind === "parameter-bank") : timelineSources;
    const document = timelineExport(timeline, input.audioName, input.audioDurationSeconds, input.segmentPlan);
    files.push(makeFile("priority-timeline.json", `${JSON.stringify(document, null, 2)}\n`, "json", [...timeline.map((source) => source.artifactId ?? ""), input.segmentPlan?.artifactId ?? ""].filter(Boolean)));
  }

  for (const source of flatSources) {
    const rows = bankRows(source.data);
    const family = source.actionId ?? source.bankId ?? "bank";
    const diagnostics = summarizeParameterValues(rows, family);
    const available = rows.filter((row) => hasExplicitCurrentValue(row));
    if (!available.length) {
      const message = `SHORT_TEXT_NO_SELECTED_VALUES: ${family} produced no rows with an explicit current_value; no empty file was created. ${JSON.stringify(diagnostics)}`;
      warnings.push(makeWarning(message, source, diagnostics));
      continue;
    }
    const missing = rows.filter((row) => !hasExplicitCurrentValue(row));
    if (missing.length) warnings.push(makeWarning(`SHORT_TEXT_ROWS_WITHOUT_SELECTED_VALUES: omitted ${missing.length} ${family} row(s) with no JSON-safe explicit current_value: ${missing.map((row) => row.technical_name).join(", ")}. ${JSON.stringify(diagnostics)}`, source, diagnostics));
    const shortText = buildMacroExport(available, "short", []);
    const sourceStep = source.description?.sourceStageId;
    const origin = source.description?.origin === "audio-brief" || source.description?.origin === "audio" ? "audio"
      : source.description?.origin === "user-brief" || source.description?.origin === "user" ? "user"
        : source.description?.origin === "joint-briefs" ? "joint" : "bank";
    const name = sourceStep
      ? `${fileNamePart(sourceStep)}-${origin}-${fileNamePart(source.actionId)}-${fileNamePart(source.bankId)}-${fileNamePart(source.artifactId)}.txt`
      : `${fileNamePart(source.actionId)}-${fileNamePart(source.outputPort)}-${fileNamePart(source.bankId)}-${fileNamePart(source.artifactId)}.txt`;
    const file = makeFile(name, input.exactShortText ? shortText : `${shortText}\n`, "txt", source.artifactId ? [source.artifactId] : []);
    file.description = { ...file.description, parameterValueDiagnostics: diagnostics };
    if (sourceStep) file.description = { ...file.description, sourceStageId: sourceStep, origin: source.description?.origin ?? null };
    files.push(file);
  }

  for (const source of briefSources) {
    const brief = sourceBrief(source);
    if (!brief) warnings.push(makeWarning("BRIEF_EXPORT_EMPTY: the bound final Brief artifact has no text; no empty file was created.", source));
    else {
      const stage = source.description?.sourceStageId;
      const origin = source.description?.origin === "audio-brief" || source.actionId === "brief.combine_segment_texts" ? "audio" : "user";
      const file = makeFile(stage ? `brief-${origin}-${fileNamePart(stage)}-${fileNamePart(source.artifactId)}.txt` : `brief-${fileNamePart(source.artifactId)}.txt`, brief, "txt", source.artifactId ? [source.artifactId] : []);
      if (stage) file.description = { ...file.description, sourceStageId: stage, origin: origin === "audio" ? "audio-brief" : "user-brief" };
      files.push(file);
    }
  }

  for (const source of v2Timelines) {
    const serialized = serializeFlowmusicTimelineV2(source.data as Record<string, unknown>);
    const file = makeFile("priority-timeline-v2.json", serialized, "json", source.artifactId ? [source.artifactId] : []);
    file.description = { ...file.description, serializedCodePointLength: Array.from(serialized).length, schemaValidation: { ok: true, schema: FLOWMUSIC_PRIORITY_TIMELINE_V2 }, ...(source.description ?? {}) };
    files.push(file);
  }
  for (const source of phantomV3Timelines) {
    const serialized = JSON.stringify(source.data);
    const declaredLimit = Number(source.description?.characterLimit ?? FLOWMUSIC_PHANTOM_CHARACTER_LIMIT);
    if (!Number.isInteger(declaredLimit) || declaredLimit < 1 || declaredLimit > FLOWMUSIC_PHANTOM_CHARACTER_LIMIT) throw new Error(`FLOWMUSIC_PHANTOM_EXPORT_LIMIT_INVALID: characterLimit must be an integer from 1 to ${FLOWMUSIC_PHANTOM_CHARACTER_LIMIT}.`);
    if (countPhantomTimelineCodePoints(serialized) > declaredLimit) throw new Error(`FLOWMUSIC_PHANTOM_EXPORT_LIMIT_EXCEEDED: ${countPhantomTimelineCodePoints(serialized)} code points exceed the configured ${declaredLimit} limit.`);
    const file = makeFile("priority-timeline-v3-phantom.json", serialized, "json", source.artifactId ? [source.artifactId] : []);
    file.description = { ...file.description, schemaValidation: { ok: true, schema: FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM }, serializedCodePointLength: countPhantomTimelineCodePoints(serialized), characterLimit: declaredLimit, ...(source.description ?? {}) };
    files.push(file);
  }
  for (const source of existingTimelines.filter((item) => object(item.data)?.schema !== FLOWMUSIC_PRIORITY_TIMELINE_V2)) {
    if (source.kind === "flowmusic-timeline-phantom" && object(source.data)?.schema === FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM) continue;
    const data = source.data;
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    files.push(makeFile(`priority-timeline-${fileNamePart(source.artifactId)}.json`, serialized, "json", source.artifactId ? [source.artifactId] : []));
  }
  return { artifacts: [...files, ...warnings], fileCount: files.length, warningCount: warnings.length };
}
