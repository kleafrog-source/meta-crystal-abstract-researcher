"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  CheckCircle2,
  Download,
  Eye,
  Save,
  ChevronDown,
  Loader2,
  Pin,
  PinOff,
  RefreshCw,
  Scissors,
  Square,
  Upload,
  Zap,
} from "lucide-react";

import { AudioWaveformEditor } from "@/components/audio/AudioWaveformEditor";
import { SemanticSearch } from "@/components/rag-v3/SemanticSearch";
import { V3InfoTip } from "@/components/rag-v3/V3Tooltip";
import { useModelAliases, useUiText } from "@/lib/ui-i18n";
import { modelRoleGlyph } from "@/lib/capability-registry";
import { useCapabilityEnabled } from "@/hooks/use-capability-registry";
import { JournalDraftButton } from "@/components/cross-modal/JournalDraftButton";
import { ParamToTextWorkbench } from "@/components/am-stage/ParamToTextWorkbench";
import { GemmaMultimodalParameterSearch, type GemmaAudioParameter, type GemmaMultimodalParameterSearchHandle } from "@/components/am-stage/GemmaMultimodalParameterSearch";
import { AmStageMacroRunner } from "@/components/am-stage/AmStageMacroRunner";
import { AutomationStageHandoff } from "@/components/am-stage/AutomationStageHandoff";
import { PhantomTimelineStageResult } from "@/components/am-stage/PhantomTimelineStageResult";
import { AutomationPage, type AutomationStageInputs } from "@/components/pages/AutomationPage";
import { GEMMA_AUDIO_DEFAULT_SETTINGS, type GemmaAudioSettings } from "@/lib/gemma-audio-settings";
import { AutomationViewLoadingStatus } from "@/components/am-stage/AutomationViewLoadingStatus";
import { AutomationBriefResult, type BriefApplyRequest, type BriefViewArtifact } from "@/components/am-stage/AutomationBriefResult";
import { BriefLlmAssistant } from "@/components/am-stage/BriefLlmAssistant";
import { HistoricalAudioDescriptionsView, HistoricalAudioTextView } from "@/components/am-stage/HistoricalAudioResults";
import { HistoricalClientStage2Results } from "@/components/am-stage/HistoricalClientStage2Results";
import { collectHistoricalSegmentResults, extractStageBankParameters, projectHistoricalAudioText, type HistoricalSegmentResult } from "@/lib/am-stage-automation/historical-segment-results";
import { toInstructionContext } from "@/lib/rag-v3/instruction-support";

const ACTIVE_AM_STAGE_SESSION_KEY = "am-stage-active-session-v1";
const AM_STAGE_DISCLOSURES_KEY = "am-stage-disclosures-v1";
import type { AmStageAutomationOutput } from "@/components/am-stage/AmStageMacroRunner";
import { SegmentSideMetadataPanel } from "@/components/am-stage/SegmentSideMetadataPanel";
import { saveVocalMatrixFormants } from "@/lib/acoustic-feature-bridge";
import type { AmStageSessionData, AmStageSessionSummary, ParamTextWorkbenchSessionState } from "@/lib/am-stage-session";
import { runAmStageMacroQueue, type AmStageMacroId, type AmStageMacroStep } from "@/lib/am-stage-macros";
import { MacroGenerator } from "@/components/rag-v3/MacroGenerator";
import { VirtualizedParamList } from "@/components/rag-v3/VirtualizedParamList";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FieldLabel } from "@/components/ui/field-hint";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AMIcon } from "@/components/ui/am-icon";
import {
  blendParameterFrames,
  buildAudioAnalysisPoints,
  buildPriorityTimeline,
  interpolateParameterFrames,
  smoothTimelineSegments,
} from "@/lib/audio-segment-timeline";
import {
  applySegmentSideMeta,
  applySuccessfulSegmentResult,
  applySuccessfulSegmentResultPreservingManualEdits,
  getIncompleteSegmentIndexes,
  prepareSegmentRun,
  type AudioAnalysisStatus,
  type AudioEngine,
  type AudioSegmentResultPoint,
} from "@/lib/audio-segment-result";
import {
  buildAlignedAudioAnalysisPoints,
  collectStage7WindowEvents,
  loadStage7RhythmSources,
  resetSegmentsForWindowMode,
  stage7FeaturesCoverRange,
  type AudioWindowMode,
  type Stage7RhythmSource,
} from "@/lib/audio-window-modes";
import type { ActiveParameter } from "@/lib/rag-v3/types";
import { ACOUSTIC_DOMAIN_LAYERS, GLOBAL_CONSENSUS_LAYER } from "@/lib/domain-layers";
import { useRagV3Store } from "@/store/rag-v3-store";
import { classifyDomainLayer } from "@/lib/am-parameters-catalogue/domain-layer-config";
import { buildLayerTimelineLanes, LAYER_TIMELINE_SERIES_LIMIT, UNCLASSIFIED_TIMELINE_LAYER } from "@/lib/am-stage-layer-timeline";
import { applyConsensusSmooth, averageParameterFrames, interpolateStageFrames, parameterMatchesLayers, type BlendCurve } from "@/lib/am-stage-blend";
import { applyQwenArtifact, isCurrentQwenSelection, markQwenManual, qwenSessionMetadataForSnapshot, qwenSourceKey, removeQwenParameter, replaceQwenBank, restoreQwenMetadataFromSnapshot, restoreQwenSessionState, validateQwenArtifact, type QwenSessionState, type QwenSourceIdentity } from "@/lib/am-stage-automation/qwen-stage-apply";
import { applyBriefArtifact, briefArtifactContractConsistent, briefImportStateForSnapshot, isCurrentBriefSelection, markBriefManualEdit, restoreBriefImportState, validateBriefArtifact, type BriefImportState, type BriefSelectionIdentity, type BriefSourceIdentity } from "@/lib/am-stage-automation/brief-stage-apply";
import { isStageApplyAction, restoreMergeImportState, stageArtifactMetadataConsistent, type MergeImportState } from "@/lib/am-stage-automation/merge-stage-metadata";
import { computeModalityTrust, DEFAULT_MODALITY_TRUST_CONFIG } from "@/lib/modality-trust";
import { buildAutomationFlowmusicTimelineV2, FLOWMUSIC_TIMELINE_CHARACTER_LIMIT, limitFlowmusicTimelineV2, serializeFlowmusicTimelineV2 } from "@/lib/am-stage-automation/flowmusic-timeline-v2";
import { getPlaybackTimeSnapshot, setPlaybackTime, subscribePlaybackTime } from "@/lib/am-stage-playback";
import { projectPhantomTimelineStageView, type PhantomTimelineStageView, type PhantomTimelineStageWindow } from "@/lib/am-stage-automation/phantom-timeline-stage-view";

type Engine = AudioEngine;
type AnalysisStatus = AudioAnalysisStatus;
type SpectrogramDetail = "low" | "medium" | "high";
type SpectrogramScale = "linear" | "logarithmic" | "mel" | "bark" | "erb";
type SpectrogramRenderer = "standard" | "windowed";
type SiglipSpectrogramLayout = "mel" | "composite" | "rgb_delta";

type SegmentPoint = AudioSegmentResultPoint;
const TEST_PRESET_BRIEF = "Vocal formant and glottal articulation over granular wavetable synthesis; spectral filtering and distortion; binaural spatial motion and room reflections; dynamics envelope, compression and transient control; evolving polyrhythmic tempo and syncopation; chaotic stochastic modulation and attractor variation; compositional omega state-vector transitions; LFO performance expression and MIDI velocity.";

interface SegmentResponse {
  parameters?: ActiveParameter[];
  error?: string;
  spectrogram?: Record<string, unknown> & { image_base64?: string };
}

interface MorphoStatus {
  ready: boolean;
  status: string;
  stale_reasons?: string[];
  manifest?: { source_snapshot_sha256?: string } | null;
  source_snapshot_sha256?: string;
  index_job?: {
    running?: boolean;
    progress?: { current?: number; total?: number };
  };
}

type AutomationViewResult = {
  runId: string;
  runTitle: string;
  scenarioId: string;
  scenarioVersion: number;
  stageId: string;
  attemptId: string;
  successfulAttemptId: string;
  artifactId: string;
  inputRefs: string[];
  schemaVersion: number;
  kind: string;
  bankId?: string;
  outputPort?: string;
  modality?: string;
  pass?: string;
  validity?: string;
  effectiveSettings?: Record<string, unknown>;
  artifactContractConsistent: boolean;
  actionId: string;
  status: string;
  data: unknown;
  audio?: { assetId: string; name?: string; durationSeconds?: number; range?: { startSeconds: number; endSeconds: number; durationSeconds: number } };
  segmentWindows?: Array<{ id: string; startSeconds: number; endSeconds: number }>;
  fragments?: HistoricalSegmentResult[];
  brief?: string;
};

type MergeApplyPreview = { target: string; counts: { added: number; updated: number; skipped: number }; changes: Array<{ technicalName: string; status: string; reason?: string; source: { sourceArtifactId: string; sourceActionId: string } }>; conflicts: Array<{ technicalName: string; reason: string }> };

function HistoricalParameterBank({ title, parameters, open = false }: { title: string; parameters: ActiveParameter[]; open?: boolean }) {
  const t = useUiText();
  return <details open={open} className="rounded border border-border/70 p-2">
    <summary className="flex cursor-pointer items-center justify-between gap-2 text-[10px]"><span>{t(title)}</span><span>{parameters.length}</span></summary>
    {parameters.length ? <div className="mt-2 max-h-52 space-y-1 overflow-auto" aria-label={`${title} ${t("parameter graph")}`}>
      {parameters.slice(0, 40).map((parameter, index) => {
        const score = Math.max(0, Math.min(1, Number(parameter.similarity ?? 0)));
        const value = parameter.current_value ?? parameter.suggested_value;
        return <div key={`${parameter.technical_name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_3rem_auto] items-center gap-2 text-[9px]">
          <span className="truncate font-mono" title={parameter.technical_name}>{parameter.technical_name}</span>
          <span className="h-1.5 overflow-hidden rounded bg-muted" aria-label={`${t("Parameter relevance (similarity)")} ${Math.round(score * 100)}%`}><span className="block h-full bg-cyan-400" style={{ width: `${score * 100}%` }} /></span>
          <span className="font-mono text-muted-foreground">{value === undefined || value === null ? "—" : String(value)}</span>
        </div>;
      })}
      {parameters.length > 40 && <p className="text-[9px] text-muted-foreground">{t("Showing first 40 stored parameters")}</p>}
    </div> : <p className="mt-1 text-[9px] text-muted-foreground">{t("No results for this fragment")}</p>}
  </details>;
}

interface GraphSeries {
  key: string;
  label: string;
  source: Engine | "gemmaAudioAwtd" | "gemmaValues" | "phantomQwen" | "phantomGemmaText";
  values: Array<{ time: number; value: number; min: number; max: number }>;
  movement: number;
}

interface ServerStage2Run {
  fingerprint: string;
  results: ActiveParameter[];
  meta: { text_index: "qwen3" | "embeddinggemma2"; model: string; dimensions: number; query_method: string; seed_names: string[]; excluded_stage1_names: number };
}

const COLORS = [
  "#22d3ee",
  "#a78bfa",
  "#f472b6",
  "#34d399",
  "#fbbf24",
  "#60a5fa",
  "#fb7185",
  "#c084fc",
];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function mergeFrames(...frames: ActiveParameter[][]): ActiveParameter[] {
  const merged = new Map<string, ActiveParameter>();
  for (const frame of frames) for (const parameter of frame)
    if (!merged.has(parameter.technical_name)) merged.set(parameter.technical_name, parameter);
  return [...merged.values()];
}

function currentFrame(
  segments: Array<{ time: number; clap: ActiveParameter[]; siglip: ActiveParameter[] }>,
  time: number,
  engine: Engine,
  interpolate: boolean,
): ActiveParameter[] {
  if (!segments.length) return [];
  let index = 0;
  for (let i = 0; i < segments.length; i += 1)
    if (segments[i].time <= time) index = i;
  const field = engine === "clap" ? "clap" : "siglip";
  const current = segments[index][field];
  const next = segments[index + 1];
  if (!interpolate || !next || next.time <= segments[index].time)
    return current;
  const progress =
    (time - segments[index].time) / (next.time - segments[index].time);
  return interpolateParameterFrames(current, next[field], progress);
}

function statusClass(status: AnalysisStatus): string {
  if (status === "complete")
    return "border-emerald-400/50 bg-emerald-950/30 text-emerald-200";
  if (status === "processing")
    return "border-amber-400/50 bg-amber-950/30 text-amber-200";
  if (status === "error") return "border-red-400/50 bg-red-950/30 text-red-200";
  return "border-white/15 bg-zinc-950 text-zinc-400";
}

export function AMStagePage({ active = true }: { active?: boolean } = {}) {
  const searchParams = useSearchParams();
  const automationRunId = searchParams.get("automationRun");
  const automationStageId = searchParams.get("stage");
  const automationAttemptId = searchParams.get("attempt");
  const automationArtifactId = searchParams.get("artifact");
  const automationApply = searchParams.get("automationApply") === "1";
  const t = useUiText();
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const modelAliases = useModelAliases();
  const gemmaResolvedEnabled = useCapabilityEnabled("text.gemma.resolved");
  const stageRootRef = useRef<HTMLDivElement>(null);
  const v3Parameters = useRagV3Store((state) => state.activeParameters);
  const v3Query = useRagV3Store((state) => state.query);
  const setV3Query = useRagV3Store((state) => state.setQuery);
  const v3Session = useRagV3Store(useShallow((state) => ({ queryB: state.queryB, topK: state.topK, textIndex: state.textIndex, sources: state.sources, scopes: state.scopes, searchMode: state.searchMode, transitionRatio: state.transitionRatio, searchResults: state.searchResults, secondaryResults: state.secondaryResults, activeParameters: state.activeParameters, macro: state.macro })));
  const updateV3ParameterValue = useRagV3Store((state) => state.updateParameterValue);
  const removeV3Parameter = useRagV3Store((state) => state.removeParameter);
  const [selectedLayers, setSelectedLayers] = useState<string[]>(ACOUSTIC_DOMAIN_LAYERS.map((layer) => layer.id));
  const [isAxisPinned, setIsAxisPinned] = useState(false);
  const [showGlobalConsensus, setShowGlobalConsensus] = useState(false);
  const [consensusTopK, setConsensusTopK] = useState(64);
  const [consensusCentroidPercent, setConsensusCentroidPercent] = useState(35);
  const [serverStage2TopK, setServerStage2TopK] = useState(10);
  const [serverStage2Run, setServerStage2Run] = useState<ServerStage2Run | null>(null);
  const [serverStage2Busy, setServerStage2Busy] = useState(false);
  const [serverStage2Error, setServerStage2Error] = useState("");
  const [includeServerStage2InMacro, setIncludeServerStage2InMacro] = useState(false);
  const [titleOrder, setTitleOrder] = useState<"en-ru" | "ru-en">("en-ru");
  const [textBanks, setTextBanks] = useState<Record<"qwen3" | "embeddinggemma2", ActiveParameter[]>>(() => ({
    qwen3: v3Session.textIndex === "qwen3" ? v3Session.activeParameters : [],
    embeddinggemma2: v3Session.textIndex === "embeddinggemma2" ? v3Session.activeParameters : [],
  }));
  const [qwenImportState, setQwenImportState] = useState<QwenSessionState>(() => restoreQwenSessionState(textBanks.qwen3));
  const qwenImportStateRef = useRef(qwenImportState);
  const [briefImportState, setBriefImportState] = useState<BriefImportState | null>(null);
  const briefImportStateRef = useRef<BriefImportState | null>(briefImportState);
  const suppressBriefManualEditRef = useRef(false);
  const updateBriefImportState = useCallback((next: BriefImportState | null) => {
    briefImportStateRef.current = next;
    setBriefImportState(next);
  }, []);
  const [gemmaTextResolved, setGemmaTextResolved] = useState<ActiveParameter[]>([]);
  const [gemmaAudioAwtd, setGemmaAudioAwtd] = useState<GemmaAudioParameter[]>([]);
  const [gemmaAudioResolved, setGemmaAudioResolved] = useState<ActiveParameter[]>([]);
  const [gemmaSpectrogramBank, setGemmaSpectrogramBank] = useState<GemmaAudioParameter[]>([]);
  const gemmaBanksDisclosureRef = useRef<HTMLDetailsElement>(null);
  const gemmaSearchRef = useRef<GemmaMultimodalParameterSearchHandle>(null);
  const [automationPanelOpen, setAutomationPanelOpen] = useState(false);
  const [stageDisclosures, setStageDisclosures] = useState<Record<string, boolean>>({});
  const [gemmaAudioSettings, setGemmaAudioSettings] = useState<GemmaAudioSettings>(GEMMA_AUDIO_DEFAULT_SETTINGS);
  const updateGemmaAudioSettings = useCallback((next: GemmaAudioSettings) => setGemmaAudioSettings((current) => current.topK === next.topK && current.chunkSeconds === next.chunkSeconds && current.overlapSeconds === next.overlapSeconds ? current : next), []);
  const [macroProfile, setMacroProfile] = useState<AmStageMacroId>("full_core");
  const [requireGemmaResolution, setRequireGemmaResolution] = useState(false);
  const [macroIncludeStage2, setMacroIncludeStage2] = useState(false);
  const [customMacroSteps, setCustomMacroSteps] = useState<AmStageMacroStep[]>([]);
  const [macroSourceBank, setMacroSourceBank] = useState("audio.core");
  const [macroRunning, setMacroRunning] = useState(false);
  const [macroCurrentStep, setMacroCurrentStep] = useState("");
  const [macroError, setMacroError] = useState("");
  const [macroOutputs, setMacroOutputs] = useState<AmStageAutomationOutput[]>([]);
  const [automationViewResult, setAutomationViewResult] = useState<AutomationViewResult | null>(null);
  const automationViewResultRef = useRef<AutomationViewResult | null>(automationViewResult);
  const updateAutomationViewResult = useCallback((next: AutomationViewResult | null) => {
    automationViewResultRef.current = next;
    setAutomationViewResult(next);
  }, []);
  const [automationViewLoading, setAutomationViewLoading] = useState(false);
  const [historicalFragmentId, setHistoricalFragmentId] = useState("");
  const [phantomWindowSelection, setPhantomWindowSelection] = useState<{ artifactId: string; windowId: string } | null>(null);
  const [automationApplyAudioOpen, setAutomationApplyAudioOpen] = useState(false);
  const [automationApplyAudioBusy, setAutomationApplyAudioBusy] = useState(false);
  const [mergeImportState, setMergeImportState] = useState<MergeImportState | null>(null);
  const mergeImportStateRef = useRef<MergeImportState | null>(null);
  const pendingMergeDeletesRef = useRef(new Set<string>());
  const [mergeApplyPreview, setMergeApplyPreview] = useState<{ preview: MergeApplyPreview; token: string; operationId: string; source: { artifactId: string } } | null>(null);
  const [mergeApplyBusy, setMergeApplyBusy] = useState(false);
  const [mergeApplyError, setMergeApplyError] = useState("");
  const macroAbortRef = useRef<AbortController | null>(null);
  const updateTextBank = useCallback((index: "qwen3" | "embeddinggemma2", name: string, value: number | string) => {
    setTextBanks((banks) => ({ ...banks, [index]: banks[index].map((parameter) => parameter.technical_name === name ? { ...parameter, current_value: value, suggested_value: value } : parameter) }));
    if (index === "qwen3") {
      const next = markQwenManual(qwenImportStateRef.current, name, value);
      qwenImportStateRef.current = next;
      setQwenImportState(next);
    }
    if (v3Session.textIndex === index) useRagV3Store.getState().updateParameterValue(name, value);
  }, [v3Session.textIndex]);
  const removeTextBankParameter = useCallback((index: "qwen3" | "embeddinggemma2", name: string) => {
    setTextBanks((banks) => ({ ...banks, [index]: banks[index].filter((parameter) => parameter.technical_name !== name) }));
    if (mergeImportStateRef.current?.provenance[name]) pendingMergeDeletesRef.current.add(name);
    if (index === "qwen3") {
      const next = removeQwenParameter(qwenImportStateRef.current, name);
      qwenImportStateRef.current = next;
      setQwenImportState(next);
    }
    if (v3Session.textIndex === index) useRagV3Store.getState().removeParameter(name);
  }, [v3Session.textIndex]);
  useEffect(() => useRagV3Store.subscribe((state, previous) => {
    if (state.query === previous.query || suppressBriefManualEditRef.current) return;
    const current = briefImportStateRef.current;
    const next = markBriefManualEdit(current);
    if (next !== current) updateBriefImportState(next);
  }), [updateBriefImportState]);
  const handleTextSearchResults = useCallback((index: "qwen3" | "embeddinggemma2", parameters: ActiveParameter[]) => {
    setTextBanks((banks) => ({ ...banks, [index]: parameters }));
  }, []);
  const selectTextBank = useCallback((index: "qwen3" | "embeddinggemma2") => {
    const parameters = textBanks[index];
    useRagV3Store.setState({ searchResults: parameters, secondaryResults: [], activeParameters: parameters, macro: "", searchError: null });
  }, [textBanks]);
  const [blendPair, setBlendPair] = useState("text-clap");
  const [blendPercent, setBlendPercent] = useState(50);
  const [blendCurve, setBlendCurve] = useState<BlendCurve>("linear");
  const [trustThreshold, setTrustThreshold] = useState(DEFAULT_MODALITY_TRUST_CONFIG.lowTrustThreshold);
  const [trustFloor, setTrustFloor] = useState(DEFAULT_MODALITY_TRUST_CONFIG.floorWeight);
  const [file, setFile] = useState<File | null>(null);
  const [audioAssetId, setAudioAssetId] = useState<string | null>(null);
  const [audioReferenceName, setAudioReferenceName] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const lastPlaybackSegmentRef = useRef(-1);
  const lastPlaybackStoreUpdateRef = useRef(0);
  const lastPlaybackUiUpdateRef = useRef(0);
  const handlePlaybackTime = useCallback((time: number) => {
    const now = performance.now();
    if (now - lastPlaybackStoreUpdateRef.current >= 100) {
      setPlaybackTime(time);
      lastPlaybackStoreUpdateRef.current = now;
    }
    const points = segmentsRef.current;
    let activeIndex = -1;
    for (let index = 0; index < points.length; index += 1) {
      if (points[index].time <= time) activeIndex = index;
      else break;
    }
    if (activeIndex !== lastPlaybackSegmentRef.current || now - lastPlaybackUiUpdateRef.current >= 400) {
      lastPlaybackSegmentRef.current = activeIndex;
      setCurrentTime(time);
      lastPlaybackUiUpdateRef.current = now;
    }
  }, []);
  const handlePlaybackState = useCallback((playing: boolean) => {
    if (!playing) setCurrentTime(getPlaybackTimeSnapshot());
  }, []);
  const [seekRequest, setSeekRequest] = useState({ time: 0, token: 0 });
  const [regionOffset, setRegionOffset] = useState(0);
  const [regionDuration, setRegionDuration] = useState(10);
  const [analysisStart, setAnalysisStart] = useState(0);
  const [analysisEnd, setAnalysisEnd] = useState(0);
  const [gateNeedsResplit, setGateNeedsResplit] = useState(false);
  const [segmentInterval, setSegmentInterval] = useState(2);
  const [windowMode, setWindowMode] = useState<AudioWindowMode>("uniform");
  const [windowSourceSegments, setWindowSourceSegments] = useState<Stage7RhythmSource[]>([]);
  const [windowModeBusy, setWindowModeBusy] = useState(false);
  const [nodeInterval, setNodeInterval] = useState(20);
  const [segments, setSegments] = useState<SegmentPoint[]>([]);
  const segmentsRef = useRef<SegmentPoint[]>([]);
  const updateSegmentsFromLatest = (update: (current: SegmentPoint[]) => SegmentPoint[]) => {
    const next = update(segmentsRef.current);
    // This helper is called only by user event handlers to keep in-flight requests on current edits.
    // eslint-disable-next-line react-hooks/immutability
    segmentsRef.current = next;
    setSegments(next);
  };
  useEffect(() => { segmentsRef.current = segments; }, [segments]);
  const [clapTopK, setClapTopK] = useState(20);
  const [siglipTopK, setSiglipTopK] = useState(20);
  const [busy, setBusy] = useState<Engine | null>(null);
  const [stoppedEngine, setStoppedEngine] = useState<Engine | null>(null);
  const [textBankViewMode, setTextBankViewMode] = useState<"compact" | "standard" | "expanded">("standard");
  const [clapBankViewMode, setClapBankViewMode] = useState<"compact" | "standard" | "expanded">("standard");
  const [siglipBankViewMode, setSiglipBankViewMode] = useState<"compact" | "standard" | "expanded">("standard");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showClap, setShowClap] = useState(true);
  const [showSiglip, setShowSiglip] = useState(true);
  const [timelineView, setTimelineView] = useState<"modality" | "layer">("modality");
  const [interpolateClap, setInterpolateClap] = useState(true);
  const [interpolateSiglip, setInterpolateSiglip] = useState(true);
  const [showSpectrogram, setShowSpectrogram] = useState(true);
  const [spectrogramScale, setSpectrogramScale] =
    useState<SpectrogramScale>("mel");
  const [spectrogramDetail, setSpectrogramDetail] =
    useState<SpectrogramDetail>("medium");
  const [spectrogramColor, setSpectrogramColor] = useState<
    "gray" | "igray" | "roseus"
  >("roseus");
  const [spectrogramRenderer, setSpectrogramRenderer] =
    useState<SpectrogramRenderer>("windowed");
  const [siglipSpectrogramLayout, setSiglipSpectrogramLayout] =
    useState<SiglipSpectrogramLayout>("rgb_delta");
  const [blendMode, setBlendMode] = useState(false);
  const [clapWeight, setClapWeight] = useState(0.5);
  const [vocalMatrixMode, setVocalMatrixMode] = useState(false);
  const [morphoStatus, setMorphoStatus] = useState<MorphoStatus | null>(null);
  const [paramTextSessionState, setParamTextSessionState] = useState<ParamTextWorkbenchSessionState | null>(null);
  const [workbenchSessionKey, setWorkbenchSessionKey] = useState(0);
  const [activeSession, setActiveSession] = useState<{ id: string; title: string; revision: string } | null>(null);
  const activeSessionRef = useRef(activeSession);
  const updateActiveSession = useCallback((next: typeof activeSession) => {
    activeSessionRef.current = next;
    setActiveSession(next);
  }, []);
  const [sessionDirty, setSessionDirty] = useState(false);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [sessionSaveChoiceOpen, setSessionSaveChoiceOpen] = useState(false);
  const [sessionResetConfirmOpen, setSessionResetConfirmOpen] = useState(false);
  const [sessionRows, setSessionRows] = useState<AmStageSessionSummary[]>([]);
  const [sessionError, setSessionError] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionTitleDraft, setSessionTitleDraft] = useState("");
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [pendingSessionAction, setPendingSessionAction] = useState<null | { type: "open"; id: string } | { type: "new" }>(null);
  const fingerprintRef = useRef("");
  const importedAutomationKeysRef = useRef(new Set<string>());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    for (const [key, setter] of [["text", setTextBankViewMode], ["clap", setClapBankViewMode], ["siglip", setSiglipBankViewMode]] as const) {
      const saved = window.sessionStorage.getItem(`am-stage-${key}-bank-view`);
      if (saved === "compact" || saved === "standard" || saved === "expanded") setter(saved);
    }
  }, []);
  useEffect(() => {
    if (automationApply) return;
    let current = true;
    const controller = new AbortController();
    setAutomationViewLoading(false);
    const acceptImport = (value: unknown) => {
      const imported = value as { runId?: string; stageId?: string; actionId?: string; parameters?: ActiveParameter[] } | null;
      const allowed = new Set<AmStageMacroStep>(["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.server"]);
      if (imported?.actionId && allowed.has(imported.actionId as AmStageMacroStep) && Array.isArray(imported.parameters)) {
        const importKey = `${imported.runId ?? "unknown"}:${imported.stageId ?? imported.actionId}`;
        if (importedAutomationKeysRef.current.has(importKey)) return;
        importedAutomationKeysRef.current.add(importKey);
        setMacroOutputs((current) => [...current, { step: imported.actionId as AmStageMacroStep, generatedAt: new Date().toISOString(), parameters: imported.parameters! }]);
        setNotice(`Результат Automation ${imported.runId?.slice(0, 8) ?? ""} добавлен в банк AM-Stage.`);
      }
    };
    const onImport = (event: Event) => acceptImport((event as CustomEvent).detail);
    window.addEventListener("am-stage-automation-import", onImport);
    if (automationRunId) {
      if (!automationApply) {
        updateAutomationViewResult(null);
      }
      const runId = automationRunId;
      const stageId = automationStageId ?? "";
      let importedFromSession = false;
      try {
        const value = JSON.parse(sessionStorage.getItem("am-stage-automation-import") ?? "null") as { runId?: string; stageId?: string; parameters?: ActiveParameter[] } | null;
        if (automationApply && value?.runId === runId && value.stageId === stageId && Array.isArray(value.parameters)) { acceptImport(value); importedFromSession = true; }
        if (value?.runId === runId && value.stageId === stageId) sessionStorage.removeItem("am-stage-automation-import");
      } catch { /* Fetch the durable run artifact below. */ }
      if (automationApply && !importedFromSession && runId && stageId) {
        void fetch(`/api/am-stage/automation/runs/${encodeURIComponent(runId)}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("Run result could not be loaded.");
          const result = await response.json() as { run?: { stages?: Array<{ stageId: string; actionId: string; artifacts?: Array<{ payload?: { data?: unknown } }> }> } };
          const stage = result.run?.stages?.find((item) => item.stageId === stageId);
          const data = stage?.artifacts?.[0]?.payload?.data;
          const parameters = stage ? extractStageBankParameters(data) : [];
          if (stage && parameters.length) acceptImport({ runId, stageId, actionId: stage.actionId, parameters });
          else setError("Automation run has no parameter bank to import.");
        }).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
      } else if (!automationApply && runId && stageId) {
        setAutomationViewLoading(true);
        void fetch(`/api/am-stage/automation/runs/${encodeURIComponent(runId)}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("Run result could not be loaded.");
          const result = await response.json() as { run?: { id: string; title: string; status: string; plan?: { scenarioRef?: { id: string; version: number }; externalInputs?: { assetId?: string; audioName?: string; audioDurationSeconds?: number; audioRange?: { startSeconds: number; endSeconds: number; durationSeconds: number }; brief?: string } }; stages?: Array<{ stageId: string; actionId: string; status: string; successfulAttemptId: string | null; artifacts?: Array<{ id: string; attemptId: string; kind: string; bankId?: string; modality?: string; pass?: string; validity?: string; payload?: { schemaVersion: number; kind: string; actionId: string; bankId?: string; outputPort?: string; modality?: string; pass?: string; validity?: string; inputRefs?: string[]; effectiveSettings?: Record<string, unknown>; data?: unknown } }> }> } };
          const run = result.run;
          const stage = run?.stages?.find((item) => item.stageId === stageId);
          const artifact = stage?.artifacts?.find((item) => item.id === automationArtifactId && item.attemptId === automationAttemptId);
          const currentParams = new URLSearchParams(window.location.search);
          const expectedSelection = { runId, stageId, attemptId: automationAttemptId ?? "", artifactId: automationArtifactId ?? "" };
          const currentSelection = { runId: currentParams.get("automationRun") ?? "", stageId: currentParams.get("stage") ?? "", attemptId: currentParams.get("attempt") ?? "", artifactId: currentParams.get("artifact") ?? "" };
          const selectionCurrent = isCurrentQwenSelection(expectedSelection, currentSelection);
          const accepted = current && Boolean(run && run.id === runId && stage && artifact && selectionCurrent);
          if (accepted && run && stage && artifact) {
            const external = run.plan?.externalInputs;
            const segmentStage = run.stages?.find((item) => item.actionId === "audio.segment");
            const segmentPayload = segmentStage?.artifacts?.[0]?.payload?.data as { windows?: Array<{ id?: string; startSeconds?: number; endSeconds?: number }> } | undefined;
            const segmentWindows = Array.isArray(segmentPayload?.windows) ? segmentPayload.windows.flatMap((window, index) => Number.isFinite(window.startSeconds) && Number.isFinite(window.endSeconds) ? [{ id: window.id ?? `segment-${index + 1}`, startSeconds: window.startSeconds!, endSeconds: window.endSeconds! }] : []) : [];
            const fragments = collectHistoricalSegmentResults(run.stages ?? []);
            const artifactContractConsistent = ["brief.combine_segment_texts", "text.assemble"].includes(stage.actionId)
              ? briefArtifactContractConsistent({ artifactKind: artifact.kind, payloadKind: artifact.payload?.kind ?? "", payloadActionId: artifact.payload?.actionId ?? "", stageActionId: stage.actionId, artifactBankId: artifact.bankId, payloadBankId: artifact.payload?.bankId, artifactModality: artifact.modality, payloadModality: artifact.payload?.modality, artifactPass: artifact.pass, payloadPass: artifact.payload?.pass, artifactValidity: artifact.validity, payloadValidity: artifact.payload?.validity })
              : stageArtifactMetadataConsistent({ artifactKind: artifact.kind, payloadKind: artifact.payload?.kind, payloadActionId: artifact.payload?.actionId, stageActionId: stage.actionId, artifactBankId: artifact.bankId, payloadBankId: artifact.payload?.bankId, artifactModality: artifact.modality, payloadModality: artifact.payload?.modality, artifactPass: artifact.pass, payloadPass: artifact.payload?.pass, artifactValidity: artifact.validity, payloadValidity: artifact.payload?.validity });
            updateAutomationViewResult({ runId: run.id, runTitle: run.title, scenarioId: run.plan?.scenarioRef?.id ?? "unknown", scenarioVersion: run.plan?.scenarioRef?.version ?? 0, stageId, attemptId: artifact.attemptId, successfulAttemptId: stage.successfulAttemptId ?? "", artifactId: artifact.id, inputRefs: artifact.payload?.inputRefs ?? [], schemaVersion: artifact.payload?.schemaVersion ?? 0, kind: artifact.payload?.kind ?? artifact.kind, bankId: artifact.payload?.bankId, outputPort: artifact.payload?.outputPort, modality: artifact.payload?.modality ?? artifact.modality, pass: artifact.payload?.pass, validity: artifact.payload?.validity, effectiveSettings: artifact.payload?.effectiveSettings, artifactContractConsistent, actionId: stage.actionId, status: stage.status, data: artifact.payload?.data, audio: external?.assetId ? { assetId: external.assetId, name: external.audioName, durationSeconds: external.audioDurationSeconds, range: external.audioRange } : undefined, segmentWindows, fragments, brief: external?.brief });
            setHistoricalFragmentId((current) => fragments.some((item) => item.id === current) ? current : fragments[0]?.id ?? "");
          }
          else {
            const reason = !current ? "effect-stale" : !run ? "run-missing" : !stage ? "stage-missing" : !artifact ? "artifact-or-attempt-mismatch" : "selection-stale";
            setError("Selected Automation stage has no saved result to view.");
          }
        }).catch((cause) => { if (current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }).finally(() => { if (current) setAutomationViewLoading(false); });
      }
    }
    return () => { current = false; controller.abort(); window.removeEventListener("am-stage-automation-import", onImport); };
  }, [automationRunId, automationStageId, automationAttemptId, automationArtifactId, automationApply, updateAutomationViewResult]);
  useEffect(() => {
    const load = () => void fetch("/api/ui-preferences", { cache: "no-store" }).then((response) => response.json()).then((data: { parameterTitleOrder?: string }) => {
      if (data.parameterTitleOrder === "en-ru" || data.parameterTitleOrder === "ru-en") setTitleOrder(data.parameterTitleOrder);
    }).catch(() => undefined);
    const onPreferenceChange = (event: Event) => {
      const order = (event as CustomEvent<{ parameterTitleOrder?: string }>).detail?.parameterTitleOrder;
      if (order === "en-ru" || order === "ru-en") setTitleOrder(order);
    };
    load();
    window.addEventListener("ui-preferences:changed", onPreferenceChange);
    return () => window.removeEventListener("ui-preferences:changed", onPreferenceChange);
  }, []);
  useEffect(() => { window.sessionStorage.setItem("am-stage-text-bank-view", textBankViewMode); }, [textBankViewMode]);
  useEffect(() => { window.sessionStorage.setItem("am-stage-clap-bank-view", clapBankViewMode); }, [clapBankViewMode]);
  useEffect(() => { window.sessionStorage.setItem("am-stage-siglip-bank-view", siglipBankViewMode); }, [siglipBankViewMode]);
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(AM_STAGE_DISCLOSURES_KEY);
      if (saved) setStageDisclosures(JSON.parse(saved) as Record<string, boolean>);
    } catch { /* Ignore unavailable or malformed per-tab presentation preferences. */ }
  }, []);
  const disclosureOpen = (id: string, initial = false) => stageDisclosures[id] ?? initial;
  const setDisclosureOpen = (id: string, open: boolean) => {
    setStageDisclosures((current) => {
      const next = { ...current, [id]: open };
      try { window.sessionStorage.setItem(AM_STAGE_DISCLOSURES_KEY, JSON.stringify(next)); } catch { /* Keep the current view usable when storage is unavailable. */ }
      return next;
    });
  };

  const refreshMorphoStatus = useCallback(async () => {
    const response = await fetch("/api/morpho/status", { cache: "no-store" });
    if (response.ok) setMorphoStatus((await response.json()) as MorphoStatus);
  }, []);
  useEffect(() => {
    if (active) void refreshMorphoStatus();
  }, [active, refreshMorphoStatus]);
  useEffect(() => {
    if (!active || !morphoStatus?.index_job?.running) return;
    let wasRunning = true;
    let disposed = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetch("/api/morpho/status?view=job", { cache: "no-store" }).then((response) => response.json()).then((payload: { job?: { running?: boolean } }) => {
        if (disposed) return;
        if (wasRunning && !payload.job?.running) { wasRunning = false; void refreshMorphoStatus(); }
      }).catch(() => undefined);
    }, 2_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [active, morphoStatus?.index_job?.running, refreshMorphoStatus]);

  const filteredV3Parameters = useMemo(() => v3Parameters.filter((parameter) => {
    const noLayerRestriction = selectedLayers.length === 0 || selectedLayers.length === ACOUSTIC_DOMAIN_LAYERS.length;
    const storedLayer = (parameter as ActiveParameter & { domain_layer?: string }).domain_layer;
    const layer = storedLayer ?? classifyDomainLayer(parameter.technical_name, parameter.category);
    const retrievalGroup = (parameter as ActiveParameter & { retrieval_group?: string }).retrieval_group;
    return layer !== GLOBAL_CONSENSUS_LAYER.id && (noLayerRestriction || !layer || selectedLayers.includes(layer) || retrievalGroup === "global_fill");
  }), [v3Parameters, selectedLayers]);
  const stage1SeedParameters = useMemo(() => {
    const primaryAndSecondary = [...v3Session.searchResults, ...(v3Session.searchMode === "transition" ? v3Session.secondaryResults : [])];
    const unique = new Map<string, ActiveParameter>();
    for (const parameter of primaryAndSecondary) {
      const existing = unique.get(parameter.technical_name);
      if (!existing || parameter.similarity > existing.similarity) unique.set(parameter.technical_name, parameter);
    }
    return [...unique.values()].sort((left, right) => right.similarity - left.similarity || left.technical_name.localeCompare(right.technical_name));
  }, [v3Session.searchMode, v3Session.searchResults, v3Session.secondaryResults]);
  const stage2Fingerprint = useMemo(() => JSON.stringify({
    textIndex: v3Session.textIndex,
    topK: serverStage2TopK,
    query: v3Query,
    layers: selectedLayers,
    scopes: v3Session.scopes,
    sources: v3Session.sources,
    seeds: stage1SeedParameters.map(({ technical_name, similarity }) => [technical_name, similarity]),
  }), [selectedLayers, serverStage2TopK, stage1SeedParameters, v3Query, v3Session.scopes, v3Session.sources, v3Session.textIndex]);
  const currentServerStage2Run = serverStage2Run?.fingerprint === stage2Fingerprint ? serverStage2Run : null;
  const serverStage2Results = currentServerStage2Run?.results ?? [];
  const layerCounts = useMemo(() => {
    const names = new Map(ACOUSTIC_DOMAIN_LAYERS.map((layer) => [layer.id, new Set<string>()]));
    for (const parameter of [...v3Parameters, ...segments.flatMap((segment) => [...segment.clap, ...segment.siglip])]) {
      const layer = (parameter as ActiveParameter & { domain_layer?: string }).domain_layer ?? classifyDomainLayer(parameter.technical_name, parameter.category);
      const acousticLayer = ACOUSTIC_DOMAIN_LAYERS.find((item) => item.id === layer);
      if (acousticLayer) names.get(acousticLayer.id)?.add(parameter.technical_name);
    }
    return names;
  }, [segments, v3Parameters]);

  const saveTitleOrder = async (order: "en-ru" | "ru-en") => {
    const previous = titleOrder;
    setTitleOrder(order);
    try {
      const response = await fetch("/api/ui-preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parameterTitleOrder: order }) });
      if (!response.ok) throw new Error("Не удалось сохранить порядок заголовков.");
      window.dispatchEvent(new CustomEvent("ui-preferences:changed", { detail: { parameterTitleOrder: order } }));
    } catch (cause) {
      setTitleOrder(previous);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const selectFile = useCallback((nextFile: File, options: { preservePin?: boolean } = {}) => {
    const replacingAudio = Boolean(audioUrl || file || segmentsRef.current.length);
    if (!options.preservePin) setIsAxisPinned(true);
    setAudioUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(nextFile);
    });
    setFile(nextFile);
    setAudioAssetId(null);
    void (async () => {
      try {
        const form = new FormData(); form.set("audio", nextFile); form.set("ownerType", "am-stage-work-axis"); form.set("ownerId", activeSession?.id ?? "draft");
        const response = await fetch("/api/am-stage/automation/assets", { method: "POST", body: form });
        const result = await response.json() as { asset?: { id: string }; error?: string };
        if (!response.ok || !result.asset) throw new Error(result.error || `HTTP ${response.status}`);
        setAudioAssetId(result.asset.id);
      } catch (cause) { setError(`Не удалось сохранить исходное аудио для восстановления и Automation: ${cause instanceof Error ? cause.message : String(cause)}`); }
    })();
    setAudioReferenceName(nextFile.name);
    setAudioDuration(0);
    setPlaybackTime(0);
    lastPlaybackSegmentRef.current = -1;
    setAnalysisStart(0);
    setAnalysisEnd(0);
    setGateNeedsResplit(false);
    setCurrentTime(0);
    setRegionOffset(0);
    setSegments([]);
    setWindowMode("uniform");
    setWindowSourceSegments([]);
    setStoppedEngine(null);
    setError("");
    setPlaybackTime(0);
    setNotice(
      replacingAudio
        ? tRef.current("Audio replaced. Audio-derived segment results were cleared; Brief, text banks, and Automation history were preserved.")
        : "Файл загружен. Нажмите «Авто-разбивка» после появления длительности.",
    );
  }, [activeSession, audioUrl, file]);

  const applyAutomationAudioContext = async () => {
    const context = automationViewResult;
    if (!context?.audio?.assetId) return;
    setAutomationApplyAudioBusy(true);
    try {
      const response = await fetch(`/api/am-stage/automation/assets/${encodeURIComponent(context.audio.assetId)}`);
      if (!response.ok) throw new Error("The historical run audio asset is unavailable.");
      const audio = new File([await response.blob()], context.audio.name ?? "automation-run-audio", { type: response.headers.get("content-type") ?? "application/octet-stream" });
      selectFile(audio, { preservePin: true });
      const windows = context.segmentWindows ?? [];
      const fragments = context.fragments ?? [];
      const fragmentById = new Map(fragments.map((fragment) => [fragment.id, fragment]));
      const restoredSegments: SegmentPoint[] = windows.map((window) => {
        const fragment = fragmentById.get(window.id);
        const clap = fragment?.banks.clap ?? [];
        const siglip = fragment?.banks.siglip ?? [];
        return {
          time: (window.startSeconds + window.endSeconds) / 2,
          offset: window.startSeconds,
          duration: window.endSeconds - window.startSeconds,
          clap,
          siglip,
          clapStatus: clap.length ? "complete" : "pending",
          siglipStatus: siglip.length ? "complete" : "pending",
        };
      });
      segmentsRef.current = restoredSegments;
      setSegments(restoredSegments);
      setWindowMode("uniform");
      setWindowSourceSegments([]);
      setGemmaAudioAwtd(fragments.flatMap((fragment) => fragment.banks.gemmaAudioAwtd.map((parameter) => ({
        ...parameter,
        source_window: { offset_seconds: fragment.startSeconds, duration_seconds: fragment.endSeconds - fragment.startSeconds },
      }))));
      setGemmaAudioResolved(fragments.flatMap((fragment) => fragment.banks.gemmaAudioResolved.map((parameter) => ({
        ...parameter,
        source_window: { offset_seconds: fragment.startSeconds, duration_seconds: fragment.endSeconds - fragment.startSeconds },
      }))));
      const firstWindow = windows[0];
      if (firstWindow) {
        setPlaybackTime((firstWindow.startSeconds + firstWindow.endSeconds) / 2);
        setCurrentTime((firstWindow.startSeconds + firstWindow.endSeconds) / 2);
        lastPlaybackSegmentRef.current = 0;
      }
      const range = context.audio.range;
      if (range) {
        setAnalysisStart(range.startSeconds);
        setAnalysisEnd(range.endSeconds);
        setRegionOffset(range.startSeconds);
        setRegionDuration(Math.max(0.1, range.durationSeconds));
      } else if (windows.length) {
        const startSeconds = Math.min(...windows.map((window) => window.startSeconds));
        const endSeconds = Math.max(...windows.map((window) => window.endSeconds));
        setAnalysisStart(startSeconds);
        setAnalysisEnd(endSeconds);
        setRegionOffset(startSeconds);
        setRegionDuration(Math.max(0.1, endSeconds - startSeconds));
      }
      if (context.brief !== undefined) setV3Query(context.brief);
      setAutomationApplyAudioOpen(false);
      const importedParameters = restoredSegments.reduce((count, segment) => count + segment.clap.length + segment.siglip.length, 0)
        + fragments.reduce((count, fragment) => count + fragment.banks.gemmaAudioAwtd.length + fragment.banks.gemmaAudioResolved.length, 0);
      setNotice(`Historical audio context applied to Work Axis: ${restoredSegments.length} windows and ${importedParameters} bank results. The saved Run was not changed.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setAutomationApplyAudioBusy(false); }
  };

  const removeWorkAxisAudio = useCallback(() => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    setFile(null);
    setAudioAssetId(null);
    setAudioReferenceName(null);
    setAudioDuration(0);
    setPlaybackTime(0);
    lastPlaybackSegmentRef.current = -1;
    lastPlaybackStoreUpdateRef.current = 0;
    lastPlaybackUiUpdateRef.current = 0;
    setCurrentTime(0);
    setSeekRequest({ time: 0, token: 0 });
    setAnalysisStart(0);
    setAnalysisEnd(0);
    setGateNeedsResplit(false);
    setRegionOffset(0);
    setRegionDuration(10);
    setSegments([]);
    setWindowSourceSegments([]);
    setWindowMode("uniform");
    setError("");
    setNotice(tRef.current("Audio removed from Work Axis. Brief, text banks, and saved Automation history were preserved; audio-derived segment results were cleared."));
  }, [audioUrl]);

  const regenerateWindowMode = useCallback(async (
    mode: AudioWindowMode,
    overrides?: { duration?: number; interval?: number; start?: number; end?: number },
  ): Promise<SegmentPoint[] | null> => {
    const duration = overrides?.duration ?? audioDuration;
    const interval = overrides?.interval ?? segmentInterval;
    const start = overrides?.start ?? analysisStart;
    const end = overrides?.end ?? (analysisEnd || duration);
    const uniformPoints = buildAudioAnalysisPoints(duration, interval, start, end);
    if (!uniformPoints.length) { setError(t("Укажите корректный временной диапазон: конец должен быть позже начала минимум на 0,1 секунды.")); return null; }
    setError("");

    if (mode === "uniform") {
      setWindowMode(mode);
      segmentsRef.current = resetSegmentsForWindowMode(uniformPoints);
      setSegments(segmentsRef.current);
      setGateNeedsResplit(false);
      setPlaybackTime(uniformPoints[0].time);
      lastPlaybackSegmentRef.current = 0;
      setCurrentTime(uniformPoints[0].time);
      setStoppedEngine(null);
      setNotice(`${t("Uniform windows prepared")}: ${uniformPoints.length}.`);
      return segmentsRef.current;
    }
    if (windowModeBusy || busy) return null;
    setWindowModeBusy(true);
    try {
      let sources = windowSourceSegments;
      if (!stage7FeaturesCoverRange(sources, start, end)) {
        sources = stage7FeaturesCoverRange(segments, start, end) ? segments : resetSegmentsForWindowMode(uniformPoints);
      }
      if (!file && !stage7FeaturesCoverRange(sources, start, end)) throw new Error(t("Load the audio file to compute Stage 7 beat/onset events."));
      if (file) sources = await loadStage7RhythmSources(file, start, end, sources, (progress) => {
        if (progress === "start") setNotice(t("Preparing Stage 7 rhythm events"));
      });
      setWindowSourceSegments(sources);
      const events = collectStage7WindowEvents(sources, mode);
      const points = buildAlignedAudioAnalysisPoints(duration, interval, start, end, events);
      if (!points.length) throw new Error(t(mode === "beat" ? "No beat events found in this time range." : "No onset events found in this time range."));
      setWindowMode(mode);
      segmentsRef.current = resetSegmentsForWindowMode(points);
      setSegments(segmentsRef.current);
      setGateNeedsResplit(false);
      setPlaybackTime(points[0].time);
      lastPlaybackSegmentRef.current = 0;
      setCurrentTime(points[0].time);
      setStoppedEngine(null);
      setNotice(`${t(mode === "beat" ? "Beat-aligned windows ready" : "Transient-aligned windows ready")}: ${points.length}. ${t("Previous CLAP/SigLIP results were cleared for the new node list.")}`);
      return segmentsRef.current;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setWindowModeBusy(false);
    }
  }, [analysisEnd, analysisStart, audioDuration, busy, file, segmentInterval, segments, t, windowModeBusy, windowSourceSegments]);

  const splitTrack = useCallback((overrides?: { duration?: number; interval?: number; start?: number; end?: number }, mode = windowMode) => {
    void regenerateWindowMode(mode, overrides);
  }, [regenerateWindowMode, windowMode]);
  const applyTestPreset = useCallback(async () => {
    setError("");
    setNotice("Загружаю проверочный аудиофайл…");
    try {
      const response = await fetch("/test-fixtures/SPEZ.mp3");
      if (!response.ok) throw new Error(`Не удалось загрузить SPEZ.mp3: HTTP ${response.status}`);
      const audioFile = new File([await response.blob()], "SPEZ.mp3", { type: "audio/mpeg" });
      const metadataUrl = URL.createObjectURL(audioFile);
      let duration: number;
      try {
        duration = await new Promise<number>((resolve, reject) => {
          const audio = new Audio();
          audio.preload = "metadata";
          audio.onloadedmetadata = () => resolve(audio.duration);
          audio.onerror = () => reject(new Error("Не удалось прочитать длительность SPEZ.mp3."));
          audio.src = metadataUrl;
        });
      } finally {
        URL.revokeObjectURL(metadataUrl);
      }
      selectFile(audioFile);
      setSegmentInterval(5);
      setNodeInterval(5);
      setAnalysisStart(0);
      setAnalysisEnd(duration);
      setWindowMode("uniform");
      setWindowSourceSegments([]);
      setV3Query(TEST_PRESET_BRIEF);
      splitTrack({ duration, interval: 5, start: 0, end: duration }, "uniform");
      setNotice(`Проверочный preset готов: SPEZ.mp3 · ${formatTime(duration)} · raw/node 5 s · авторазбивка создана. Модели не запущены.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setNotice("");
    }
  }, [selectFile, setV3Query, splitTrack]);
  const handleWaveDuration = useCallback(
    (duration: number) => {
      setAudioDuration(duration);
      setAnalysisEnd((current) => current > 0 ? Math.min(current, duration) : duration);
      setRegionDuration(duration);
    },
    [],
  );
  const updateAnalysisGate = useCallback((startValue: number, endValue: number) => {
    if (!audioDuration) return;
    const start = Math.max(0, Math.min(audioDuration - 0.1, Number.isFinite(startValue) ? startValue : 0));
    const end = Math.max(start + 0.1, Math.min(audioDuration, Number.isFinite(endValue) ? endValue : audioDuration));
    setAnalysisStart(start);
    setAnalysisEnd(end);
    setGateNeedsResplit(segments.length > 0);
    setRegionOffset(start);
    setRegionDuration(end - start);
  }, [audioDuration, segments.length]);
  const handleRegion = useCallback((offset: number, duration: number) => {
    updateAnalysisGate(offset, offset + duration);
  }, [updateAnalysisGate]);

  const analyze = useCallback(
    async (engine: Engine, resume = false, initialSegments?: SegmentPoint[]) => {
      const currentSegments = initialSegments ?? segmentsRef.current;
      if (!file || !currentSegments.length || busy || windowModeBusy) return false;
      if (gateNeedsResplit) { setError(t("The time gate changed. Run Auto-split before analyzing these nodes.")); return false; }
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(engine);
      setStoppedEngine(null);
      setError("");
      setNotice("");
      const statusField = engine === "clap" ? "clapStatus" : "siglipStatus";
      let working = prepareSegmentRun(currentSegments, engine, resume);
      let completed = true;
      try {
        for (const index of getIncompleteSegmentIndexes(working, engine)) {
          if (controller.signal.aborted) throw new DOMException("Analysis stopped", "AbortError");
          working[index][statusField] = "processing";
          segmentsRef.current = [...working];
          setSegments(segmentsRef.current);
          const form = new FormData();
          form.append("audio", file, file.name);
          form.append("engine", engine);
          form.append("offset", String(working[index].offset));
          form.append("duration", String(working[index].duration));
          form.append(
            "top_k",
            String(engine === "clap" ? clapTopK : siglipTopK),
          );
          form.append("spectrogram_detail", spectrogramDetail);
          form.append("spectrogram_layout", siglipSpectrogramLayout);
          form.append("vocal_matrix", String(vocalMatrixMode));
          const response = await fetch("/api/audio-to-parameter/segment", {
            method: "POST",
            body: form,
            signal: controller.signal,
          });
          const payload = (await response.json()) as SegmentResponse;
          if (!response.ok)
            throw new Error(payload.error ?? `HTTP ${response.status}`);
          const parameters = Array.isArray(payload.parameters)
            ? payload.parameters
            : [];
          const latestSegments = segmentsRef.current;
          const nextWorking = applySuccessfulSegmentResultPreservingManualEdits(
            latestSegments,
            working,
            index,
            engine,
            parameters,
          );
          if (engine === "siglip" && payload.spectrogram?.image_base64) {
            const { image_base64, ...metadata } = payload.spectrogram;
            nextWorking[index].siglipPreview = {
              dataUrl: `data:image/png;base64,${image_base64}`,
              metadata,
            };
          }
          working = nextWorking;
          segmentsRef.current = nextWorking;
          setSegments(nextWorking);
          const completed = nextWorking.filter((segment) => segment[statusField] === "complete").length;
          setNotice(`${engine === "clap" ? "CLAP" : "SigLIP2"}: обработано ${completed} / ${working.length}.`);
        }
      } catch (caught) {
        completed = false;
        const latestSegments = segmentsRef.current;
        const nextSegments = latestSegments.map((segment) =>
          segment[statusField] === "processing"
            ? { ...segment, [statusField]: "error" }
            : segment,
        );
        segmentsRef.current = nextSegments;
        setSegments(nextSegments);
        if (controller.signal.aborted) {
          setStoppedEngine(engine);
          setNotice("Пакетный анализ остановлен. Готовые точки сохранены; продолжить можно со следующей незавершённой.");
        }
        else
          setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(null);
      }
      return completed;
    },
    [
      busy,
      clapTopK,
      file,
      gateNeedsResplit,
      segments,
      siglipTopK,
      siglipSpectrogramLayout,
      spectrogramDetail,
      t,
      vocalMatrixMode,
      windowModeBusy,
    ],
  );

  const stop = useCallback(async () => {
    if (busy) setStoppedEngine(busy);
    abortRef.current?.abort();
    await fetch("/api/audio-to-parameter/segment", { method: "DELETE" }).catch(
      () => undefined,
    );
    setNotice("Остановка анализа запрошена; текущий запрос завершает отмену.");
  }, [busy]);

  const nodeSegments = useMemo(
    () => smoothTimelineSegments(segments, nodeInterval),
    [nodeInterval, segments],
  );
  const gemmaTimelineSegments = useMemo(() => {
    const result = nodeSegments.map((segment) => ({ ...segment, gemmaAudioAwtd: [] as ActiveParameter[], gemmaValues: [] as ActiveParameter[] }));
    const place = (parameters: ActiveParameter[], key: "gemmaAudioAwtd" | "gemmaValues") => {
      for (const parameter of parameters) {
        const window = (parameter as ActiveParameter & { source_window?: { offset_seconds: number; duration_seconds: number } }).source_window;
        const time = window ? window.offset_seconds + window.duration_seconds / 2 : 0;
        let target = 0;
        for (let index = 0; index < result.length; index += 1) if (result[index].time <= time) target = index;
        result[target]?.[key].push(parameter);
      }
    };
    place(gemmaAudioAwtd, "gemmaAudioAwtd");
    place(gemmaAudioResolved, "gemmaValues");
    return result;
  }, [gemmaAudioAwtd, gemmaAudioResolved, nodeSegments]);
  const clapCompleted = segments.filter((segment) => segment.clapStatus === "complete").length;
  const siglipCompleted = segments.filter((segment) => segment.siglipStatus === "complete").length;
  const activeSegmentIndex = useMemo(() => {
    if (!segments.length) return -1;
    let index = 0;
    for (let current = 0; current < segments.length; current += 1) if (segments[current].time <= currentTime) index = current;
    return index;
  }, [currentTime, segments]);
  const activeSideMetaWindow = useMemo(() => activeSegmentIndex >= 0
    ? { offset: segments[activeSegmentIndex].offset, duration: segments[activeSegmentIndex].duration }
    : { offset: regionOffset, duration: regionDuration }, [activeSegmentIndex, regionDuration, regionOffset, segments]);
  const canContinueClap = stoppedEngine === "clap" && clapCompleted > 0 && clapCompleted < segments.length;
  const canContinueSiglip = stoppedEngine === "siglip" && siglipCompleted > 0 && siglipCompleted < segments.length;
  const activeSiglipSegment = useMemo(() => {
    const withPreview = segments.filter((segment) => segment.siglipPreview);
    return withPreview.reduce<SegmentPoint | null>((nearest, segment) =>
      !nearest || Math.abs(segment.time - currentTime) < Math.abs(nearest.time - currentTime) ? segment : nearest, null)
      ?? withPreview.at(-1)
      ?? null;
  }, [currentTime, segments]);
  const clapFrame = useMemo(
    () => currentFrame(nodeSegments, currentTime, "clap", interpolateClap),
    [currentTime, interpolateClap, nodeSegments],
  );
  const siglipFrame = useMemo(
    () => currentFrame(nodeSegments, currentTime, "siglip", interpolateSiglip),
    [currentTime, interpolateSiglip, nodeSegments],
  );
  const layerClap = useMemo(() => clapFrame.filter((parameter) => parameterMatchesLayers(parameter, selectedLayers)), [clapFrame, selectedLayers]);
  const layerSiglip = useMemo(() => siglipFrame.filter((parameter) => parameterMatchesLayers(parameter, selectedLayers)), [siglipFrame, selectedLayers]);
  const modalityTrustConfig = useMemo(() => ({ ...DEFAULT_MODALITY_TRUST_CONFIG, lowTrustThreshold: trustThreshold, floorWeight: trustFloor }), [trustFloor, trustThreshold]);
  const textTrust = useMemo(() => computeModalityTrust(filteredV3Parameters.map((parameter) => parameter.similarity)), [filteredV3Parameters]);
  const clapTrust = useMemo(() => computeModalityTrust(layerClap.map((parameter) => parameter.similarity)), [layerClap]);
  const siglipTrust = useMemo(() => computeModalityTrust(layerSiglip.map((parameter) => parameter.similarity)), [layerSiglip]);
  const matchesSelectedLayer = useCallback((parameter: ActiveParameter) => parameterMatchesLayers(parameter, selectedLayers), [selectedLayers]);
  const consensusFrames = useMemo(() => showGlobalConsensus
    ? applyConsensusSmooth([filteredV3Parameters, showClap ? layerClap : [], showSiglip ? layerSiglip : []], selectedLayers, consensusTopK, consensusCentroidPercent, modalityTrustConfig)
    : [filteredV3Parameters, showClap ? layerClap : [], showSiglip ? layerSiglip : []],
  [consensusCentroidPercent, consensusTopK, filteredV3Parameters, layerClap, layerSiglip, modalityTrustConfig, selectedLayers, showClap, showGlobalConsensus, showSiglip]);
  const [textStageParameters, visibleClap, visibleSiglip] = consensusFrames;
  const audioMacroParameters = useMemo(
    () => blendMode ? blendParameterFrames(visibleClap, visibleSiglip, clapWeight, modalityTrustConfig) : mergeFrames(visibleClap, visibleSiglip),
    [blendMode, clapWeight, modalityTrustConfig, visibleClap, visibleSiglip],
  );
  const macroParameters = useMemo(
    () => includeServerStage2InMacro ? mergeFrames(audioMacroParameters, serverStage2Results) : audioMacroParameters,
    [audioMacroParameters, includeServerStage2InMacro, serverStage2Results],
  );
  const macroBankOptions = useMemo(() => ({
    "text.qwen.resolved": textBanks.qwen3,
    "text.gemma.awtd": textBanks.embeddinggemma2,
    "text.gemma.resolved": gemmaTextResolved,
    "audio.gemma.awtd": gemmaAudioAwtd,
    "audio.gemma.resolved": gemmaAudioResolved,
    "audio.clap.resolved": mergeFrames(...segments.map((segment) => segment.clap)),
    "spec.siglip.resolved": mergeFrames(...segments.map((segment) => segment.siglip)),
    "audio.core": macroParameters,
  }), [gemmaAudioAwtd, gemmaAudioResolved, gemmaTextResolved, macroParameters, segments, textBanks]);
  const selectedMacroParameters = macroBankOptions[macroSourceBank as keyof typeof macroBankOptions] ?? macroParameters;
  const lfmJournalParameters = useMemo(() => mergeFrames(macroParameters, v3Parameters), [macroParameters, v3Parameters]);
  const bridgeFrames = useMemo(() => {
    const pairs: Record<string, [ActiveParameter[], ActiveParameter[]]> = {
      "text-clap": [textStageParameters, visibleClap],
      "clap-siglip": [visibleClap, visibleSiglip],
      "text-siglip": [textStageParameters, visibleSiglip],
      "tri-modal": [textStageParameters, averageParameterFrames(visibleClap, visibleSiglip)],
    };
    const [first, second] = pairs[blendPair] ?? pairs["text-clap"];
    return interpolateStageFrames(first, second, blendPercent, blendCurve).filter((parameter) => parameterMatchesLayers(parameter, selectedLayers));
  }, [blendCurve, blendPair, blendPercent, selectedLayers, textStageParameters, visibleClap, visibleSiglip]);
  const capturedSessionData = useMemo<AmStageSessionData>(() => ({
    schema: "am_stage_session_v1",
    audio: { name: file?.name ?? audioReferenceName, duration_seconds: audioDuration, path: null, asset_id: audioAssetId, missing_on_restore: Boolean((audioReferenceName || file) && !audioAssetId), warning: (audioReferenceName || file) && !audioAssetId ? "Исходный файл ещё не сохранён в локальном хранилище приложения." : null },
    analysis_settings: { region_offset: regionOffset, region_duration: regionDuration, analysis_start: analysisStart, analysis_end: analysisEnd, segment_interval: segmentInterval, node_interval: nodeInterval, clap_top_k: clapTopK, siglip_top_k: siglipTopK, spectrogram_scale: spectrogramScale, spectrogram_detail: spectrogramDetail, spectrogram_color: spectrogramColor, spectrogram_renderer: spectrogramRenderer, siglip_spectrogram_layout: siglipSpectrogramLayout, show_spectrogram: showSpectrogram, window_mode: windowMode },
    timeline: { segments: segments.map(({ siglipPreview: _preview, ...segment }) => segment), window_source_segments: windowSourceSegments },
    banks: { text_parameters: v3Session.activeParameters, text_parameters_qwen3: textBanks.qwen3, qwen_import: qwenSessionMetadataForSnapshot(qwenImportState), text_parameters_gemma: textBanks.embeddinggemma2, text_parameters_gemma_resolved: gemmaTextResolved, audio_parameters_gemma: gemmaAudioAwtd, audio_parameters_gemma_resolved: gemmaAudioResolved, spectrogram_parameters_gemma: gemmaSpectrogramBank, clap_parameters: [...new Map(segments.flatMap((segment) => segment.clap).map((parameter) => [parameter.technical_name, parameter])).values()], siglip_parameters: [...new Map(segments.flatMap((segment) => segment.siglip).map((parameter) => [parameter.technical_name, parameter])).values()], text_view: textBankViewMode, clap_view: clapBankViewMode, siglip_view: siglipBankViewMode, show_clap: showClap, show_siglip: showSiglip, interpolate_clap: interpolateClap, interpolate_siglip: interpolateSiglip },
    layers: { selected: selectedLayers, timeline_view: timelineView, stage2_visible: showGlobalConsensus, stage2_top_k: consensusTopK, stage2_centroid_percent: consensusCentroidPercent },
    interpolation: { pair: blendPair, percent: blendPercent, curve: blendCurve, blend_enabled: blendMode, clap_weight: clapWeight, trust_threshold: trustThreshold, trust_floor: trustFloor },
    vocal_matrix_mode: vocalMatrixMode,
    param_to_text: paramTextSessionState,
    v3: { query: v3Query, query_b: v3Session.queryB, top_k: v3Session.topK, sources: v3Session.sources, scopes: v3Session.scopes, search_mode: v3Session.searchMode, transition_ratio: v3Session.transitionRatio, text_index: v3Session.textIndex, search_results: v3Session.searchResults, secondary_results: v3Session.secondaryResults, active_parameters: v3Session.activeParameters, macro: v3Session.macro, ...(briefImportState ? { brief_import: briefImportStateForSnapshot(briefImportState) } : {}), ...(mergeImportState ? { merge_import: mergeImportState } : {}) },
    workflow: { macro_profile: macroProfile, require_gemma_resolution: requireGemmaResolution, include_stage2: macroIncludeStage2, custom_steps: customMacroSteps, macro_source_bank: macroSourceBank },
  }), [audioAssetId, audioDuration, audioReferenceName, analysisEnd, analysisStart, blendCurve, blendMode, blendPair, blendPercent, briefImportState, clapTopK, clapWeight, consensusCentroidPercent, consensusTopK, customMacroSteps, file, gemmaAudioAwtd, gemmaAudioResolved, gemmaSpectrogramBank, gemmaTextResolved, interpolateClap, interpolateSiglip, macroIncludeStage2, macroProfile, macroSourceBank, mergeImportState, nodeInterval, paramTextSessionState, qwenImportState, regionDuration, regionOffset, requireGemmaResolution, selectedLayers, segments, segmentInterval, showClap, showGlobalConsensus, showSiglip, showSpectrogram, siglipSpectrogramLayout, siglipTopK, spectrogramColor, spectrogramDetail, spectrogramRenderer, textBankViewMode, textBanks, timelineView, trustFloor, trustThreshold, v3Query, v3Session, vocalMatrixMode, windowMode, windowSourceSegments]);
  useEffect(() => {
    const fingerprint = JSON.stringify(capturedSessionData);
    setSessionDirty(Boolean(activeSession) && fingerprint !== fingerprintRef.current);
  }, [activeSession, capturedSessionData]);
  const onParamTextStateChange = useCallback((state: ParamTextWorkbenchSessionState) => setParamTextSessionState(state), []);
  const searchReverseBrief = useCallback((query: string) => {
    useRagV3Store.setState({ searchMode: "single", queryB: "", secondaryResults: [] });
    setV3Query(query);
    void useRagV3Store.getState().proposeParameters(query);
  }, [setV3Query]);
  const seedLfm3ReverseQuery = useCallback((text: string) => {
    setV3Query(text);
    stageRootRef.current?.querySelector<HTMLElement>('[data-am-stage-zone="reverse-query"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [setV3Query]);
  const handleSegmentSideMetaResult = useCallback((patch: Partial<import("@/lib/segment-side-meta").SegmentSideMeta>) => {
    if (activeSegmentIndex < 0) return;
    if (patch.acoustic_features) {
      const features = patch.acoustic_features;
      const formants = features.formants;
      saveVocalMatrixFormants(formants ? {
        schema: "am_stage_formants_v1", f1_hz: formants.f1_hz, f2_hz: formants.f2_hz,
        confidence: formants.confidence, segment_index: activeSegmentIndex,
        offset_seconds: segments[activeSegmentIndex]?.offset ?? 0,
        duration_seconds: features.duration_seconds, extracted_at: features.ran_at,
      } : null);
    }
    setSegments((current) => applySegmentSideMeta(current, activeSegmentIndex, patch));
  }, [activeSegmentIndex, segments]);
  const runServerStage2 = useCallback(async (signal?: AbortSignal) => {
    if (!stage1SeedParameters.length || serverStage2Busy) return null;
    setServerStage2Busy(true);
    setServerStage2Error("");
    try {
      const response = await fetch("/api/rag-v3/stage2-retrieval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          stage1_hits: stage1SeedParameters.map(({ technical_name, similarity }) => ({ technical_name, similarity })),
          source_query: v3Query,
          top_k: serverStage2TopK,
          text_index: v3Session.textIndex,
          sources: v3Session.sources,
          scopes: v3Session.scopes,
          domain_layers: selectedLayers,
          domain_layer_weights: Object.fromEntries(ACOUSTIC_DOMAIN_LAYERS.map((layer) => [layer.id, Number(selectedLayers.includes(layer.id))])),
        }),
      });
      const payload = await response.json() as { stage2_hits?: ActiveParameter[]; stage2_meta?: ServerStage2Run["meta"]; error?: string };
      if (!response.ok || !Array.isArray(payload.stage2_hits) || !payload.stage2_meta) throw new Error(payload.error || `Stage-2 retrieval failed (HTTP ${response.status}).`);
      setServerStage2Run({ fingerprint: stage2Fingerprint, results: payload.stage2_hits, meta: payload.stage2_meta });
      return payload.stage2_hits;
    } catch (cause) {
      if (!signal?.aborted) setServerStage2Error(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setServerStage2Busy(false);
    }
  }, [selectedLayers, serverStage2Busy, serverStage2TopK, stage1SeedParameters, stage2Fingerprint, v3Query, v3Session.scopes, v3Session.sources, v3Session.textIndex]);

  const resolveGemmaBank = useCallback(async (kind: "text" | "audio", parameters: ActiveParameter[], query: string, signal?: AbortSignal) => {
    if (!parameters.length) throw new Error(t("Run Gemma identity search before value resolution."));
    const clapValues: Record<string, ActiveParameter> = {};
    if (kind === "audio") for (const parameter of parameters as GemmaAudioParameter[]) {
      const window = parameter.source_window;
      if (!window) continue;
      const sameWindow = segments.find((segment) => Math.abs(segment.offset - window.offset_seconds) <= 0.05 && Math.abs(segment.duration - window.duration_seconds) <= 0.1);
      const clap = sameWindow?.clap.find((item) => item.technical_name === parameter.technical_name);
      if (clap) clapValues[parameter.technical_name] = clap;
    }
    const response = await fetch("/api/am-stage/resolve-values", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, parameters, clap_values: clapValues }),
      signal,
    });
    const payload = await response.json() as { results?: ActiveParameter[]; error?: string };
    if (!response.ok || !Array.isArray(payload.results)) throw new Error(payload.error || `Value resolution failed (HTTP ${response.status}).`);
    return payload.results;
  }, [segments, t]);

  const promoteGemmaText = useCallback(async () => {
    setMacroError("");
    try { setGemmaTextResolved(await resolveGemmaBank("text", textBanks.embeddinggemma2, v3Query)); setMacroSourceBank("text.gemma.resolved"); }
    catch (cause) { setMacroError(cause instanceof Error ? cause.message : String(cause)); }
  }, [resolveGemmaBank, textBanks.embeddinggemma2, v3Query]);
  const promoteGemmaAudio = useCallback(async () => {
    setMacroError("");
    try { setGemmaAudioResolved(await resolveGemmaBank("audio", gemmaAudioAwtd, v3Query)); setMacroSourceBank("audio.gemma.resolved"); }
    catch (cause) { setMacroError(cause instanceof Error ? cause.message : String(cause)); }
  }, [gemmaAudioAwtd, resolveGemmaBank, v3Query]);

  const runMacro = useCallback(async (selectedSteps?: AmStageMacroStep[], _presetId?: string) => {
    if (macroRunning || busy || windowModeBusy) return;
    const planIds: AmStageMacroStep[] = selectedSteps ?? (macroProfile === "text_gemma"
      ? ["text.gemma.awtd", ...(requireGemmaResolution ? ["text.gemma.resolved" as const] : [])]
      : macroProfile === "audio_core"
        ? ["audio.clap.resolved", "spec.siglip.resolved"]
        : macroProfile === "gemma_audio_then_resolve"
          ? ["audio.gemma.awtd", "audio.gemma.resolved"]
          : macroProfile === "custom"
            ? customMacroSteps
            : ["text.gemma.awtd", ...(requireGemmaResolution ? ["text.gemma.resolved" as const] : []), "audio.clap.resolved", "spec.siglip.resolved", ...(macroIncludeStage2 ? ["stage2.server" as const] : [])]);
    if (!planIds.length) return;
    const needsAudioNodes = planIds.some((id) => id === "audio.clap.resolved" || id === "spec.siglip.resolved" || id === "audio.gemma.awtd");
    if (planIds.includes("spec.siglip.resolved") && !morphoStatus?.ready) {
      setMacroError(`${t("SigLIP index")}: ${t(morphoStatus?.status ?? "unavailable")} · ${(morphoStatus?.stale_reasons ?? []).join("; ")}. ${t("Rebuild it from Service Bay before running this macro.")}`);
      return;
    }
    let analysisNodes = segmentsRef.current.length ? segmentsRef.current : segments;
    if (needsAudioNodes && !analysisNodes.length) {
      if (!file || !audioDuration) { setMacroError(t("Load audio and wait for its duration before running this macro.")); return; }
      const generatedNodes = await regenerateWindowMode(windowMode);
      if (!generatedNodes?.length) { setMacroError(t("Auto-split did not produce analysis nodes.")); return; }
      analysisNodes = generatedNodes;
    }
    const controller = new AbortController();
    macroAbortRef.current = controller;
    setMacroRunning(true); setMacroError(""); setMacroCurrentStep(""); setMacroOutputs([]);
    let textGemmaCurrent = textBanks.embeddinggemma2;
    let audioGemmaCurrent = gemmaAudioAwtd;
    const actions: Record<AmStageMacroStep, (signal: AbortSignal) => Promise<ActiveParameter[] | void>> = {
      "text.qwen.resolved": async (signal) => {
        const query = v3Query.trim();
        if (!query) throw new Error(t("Enter a Brief before running text retrieval."));
        useRagV3Store.getState().setTextIndex("qwen3");
        const found = await useRagV3Store.getState().proposeParameters(query, "primary", { selectedDomainLayers: selectedLayers, textIndex: "qwen3", signal });
        if (signal.aborted) throw new DOMException("Macro cancelled", "AbortError");
        if (!found?.length) throw new Error(useRagV3Store.getState().searchError || t("Qwen3 returned no parameters."));
        setTextBanks((banks) => ({ ...banks, qwen3: found })); setMacroSourceBank("text.qwen.resolved"); return found;
      },
      "text.gemma.awtd": async (signal) => {
        const query = v3Query.trim();
        if (!query) throw new Error(t("Enter a Brief before running text retrieval."));
        useRagV3Store.getState().setTextIndex("embeddinggemma2");
        const found = await useRagV3Store.getState().proposeParameters(query, "primary", { selectedDomainLayers: selectedLayers, textIndex: "embeddinggemma2", signal });
        if (signal.aborted) throw new DOMException("Macro cancelled", "AbortError");
        if (!found?.length) throw new Error(useRagV3Store.getState().searchError || t("EmbeddingGemma 2 returned no parameters."));
        textGemmaCurrent = found; setTextBanks((banks) => ({ ...banks, embeddinggemma2: found })); setMacroSourceBank("text.gemma.awtd"); return found;
      },
      "text.gemma.resolved": async (signal) => {
        const resolved = await resolveGemmaBank("text", textGemmaCurrent, v3Query, signal);
        if (signal.aborted) throw new DOMException("Macro cancelled", "AbortError");
        if (!resolved.length) throw new Error(t("Gemma text value resolution returned no parameters."));
        setGemmaTextResolved(resolved); setMacroSourceBank("text.gemma.resolved"); return resolved;
      },
      "audio.clap.resolved": async () => { if (!(await analyze("clap", true, analysisNodes))) throw new Error(error || t("CLAP analysis did not complete.")); analysisNodes = segmentsRef.current; const found = [...new Map(segmentsRef.current.flatMap((segment) => segment.clap).map((parameter) => [parameter.technical_name, parameter])).values()]; if (!found.length) throw new Error(t("CLAP completed without any parameters.")); setMacroSourceBank("audio.clap.resolved"); return found; },
      "spec.siglip.resolved": async () => { if (!(await analyze("siglip", true, analysisNodes))) throw new Error(error || t("SigLIP2 analysis did not complete.")); analysisNodes = segmentsRef.current; const found = [...new Map(segmentsRef.current.flatMap((segment) => segment.siglip).map((parameter) => [parameter.technical_name, parameter])).values()]; if (!found.length) throw new Error(t("SigLIP2 completed without any parameters.")); setMacroSourceBank("spec.siglip.resolved"); return found; },
      "audio.gemma.awtd": async (signal) => {
        const audioInput = file;
        if (!audioInput) throw new Error(t("Choose an audio file for Gemma audio search."));
        const found = await gemmaSearchRef.current?.searchAudio(audioInput);
        if (signal.aborted) throw new DOMException("Macro cancelled", "AbortError");
        if (!found?.length) throw new Error(t("Gemma audio search returned no parameters."));
        audioGemmaCurrent = found; setGemmaAudioAwtd(found); setMacroSourceBank("audio.gemma.awtd"); return found;
      },
      "audio.gemma.resolved": async (signal) => {
        const resolved = await resolveGemmaBank("audio", audioGemmaCurrent, v3Query, signal);
        if (signal.aborted) throw new DOMException("Macro cancelled", "AbortError");
        if (!resolved.length) throw new Error(t("Gemma audio value resolution returned no parameters."));
        setGemmaAudioResolved(resolved); setMacroSourceBank("audio.gemma.resolved"); return resolved;
      },
      "stage2.client": async () => { const source = mergeFrames(textStageParameters, visibleClap, visibleSiglip); if (!source.length) throw new Error(t("Client Stage-2 has no source parameters yet.")); setShowGlobalConsensus(true); return source; },
      "stage2.server": async (signal) => { const results = await runServerStage2(signal); if (!results?.length) throw new Error(serverStage2Error || t("Server Stage-2 returned no parameters.")); return results; },
    };
    try {
      await runAmStageMacroQueue(planIds.map((id) => ({ id, run: actions[id] })), controller.signal, (id, index, total) => setMacroCurrentStep(`${index}/${total} · ${id}`), (step, parameters) => setMacroOutputs((outputs) => [...outputs, { step, parameters, generatedAt: new Date().toISOString() }]));
    } catch (cause) {
      if (!controller.signal.aborted) setMacroError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (macroAbortRef.current === controller) macroAbortRef.current = null;
      setMacroRunning(false); setMacroCurrentStep("");
    }
  }, [analyze, audioDuration, audioReferenceName, busy, customMacroSteps, error, file, gemmaAudioAwtd, macroIncludeStage2, macroProfile, macroRunning, morphoStatus, regenerateWindowMode, requireGemmaResolution, resolveGemmaBank, runServerStage2, segments, selectedLayers, serverStage2Error, t, textBanks.embeddinggemma2, v3Query, windowMode, windowModeBusy]);

  const prepareAutomationPreset = useCallback(async (presetId: string) => {
    if (presetId !== "bounded-beat-segments") return;
    if (!file || !audioDuration) { setMacroError(t("Load audio before preparing beat-aligned nodes.")); return; }
    let interval = Math.max(segmentInterval, audioDuration / 14);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prepared = await regenerateWindowMode("beat", { interval });
      if (!prepared?.length) { setMacroError(t("Beat-aligned preparation failed; check Stage 7 events.")); return; }
      if (prepared.length <= 15) { setSegmentInterval(interval); setMacroError(""); return; }
      interval *= prepared.length / 14;
    }
    setMacroError(t("Beat windows still exceed the 15-node limit; increase the raw interval and prepare again."));
  }, [audioDuration, file, regenerateWindowMode, segmentInterval, t]);

  const cancelMacro = useCallback(() => {
    macroAbortRef.current?.abort();
    gemmaSearchRef.current?.cancel();
    if (busy) void stop();
  }, [busy, stop]);

  const seekToSegment = (segment: SegmentPoint) => {
    setPlaybackTime(segment.time);
    lastPlaybackSegmentRef.current = segmentsRef.current.reduce((result, item, index) => item.time <= segment.time ? index : result, -1);
    setCurrentTime(segment.time);
    setSeekRequest((current) => ({
      time: segment.time,
      token: current.token + 1,
    }));
  };

  const updateValue = (
    engine: Engine,
    name: string,
    value: number | string,
  ) => {
    updateSegmentsFromLatest((current) => {
      let activeIndex = 0;
      for (let index = 0; index < current.length; index += 1)
        if (current[index].time <= getPlaybackTimeSnapshot()) activeIndex = index;
      const next = current.map((segment, index) => {
        if (index !== activeIndex) return segment;
        const field = engine === "clap" ? "clap" : "siglip";
        return {
          ...segment,
          [field]: segment[field].map((parameter) =>
            parameter.technical_name === name
              ? { ...parameter, current_value: value, suggested_value: value }
              : parameter,
          ),
        };
      });
      segmentsRef.current = next;
      return next;
    });
  };

  const removeValue = (engine: Engine, name: string) => {
    updateSegmentsFromLatest((current) => {
      let activeIndex = 0;
      for (let index = 0; index < current.length; index += 1)
        if (current[index].time <= getPlaybackTimeSnapshot()) activeIndex = index;
      const next = current.map((segment, index) => {
        if (index !== activeIndex) return segment;
        const field = engine === "clap" ? "clap" : "siglip";
        return {
          ...segment,
          [field]: segment[field].filter(
            (parameter) => parameter.technical_name !== name,
          ),
        };
      });
      segmentsRef.current = next;
      return next;
    });
  };

  const downloadJson = (payload: unknown, suffix: string) => {
    const name = file?.name ?? audioReferenceName;
    if (!name) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${name.replace(/\.[^.]+$/, "")}-${suffix}.json`; anchor.click(); URL.revokeObjectURL(url);
  };

  const exportHumanReadableTimelineV1 = () => {
    const audioName = file?.name ?? audioReferenceName ?? "am-stage";
    if (!segments.length && !serverStage2Results.length) return;
    downloadJson(buildPriorityTimeline(nodeSegments, { audioName, audioDuration, rawInterval: segmentInterval, nodeInterval, blend: blendMode, clapWeight, trustConfig: modalityTrustConfig, textScores: filteredV3Parameters.map((parameter) => parameter.similarity), vocalMatrix: vocalMatrixMode, ...(currentServerStage2Run ? { serverStage2: { index: currentServerStage2Run.meta.text_index, results: serverStage2Results } } : {}) }), "priority-timeline");
  };

  const exportTimeline = () => {
    const audioName = file?.name ?? audioReferenceName ?? "am-stage";
    if (!audioName || !segments.length) return;
    const windows = segments.map((segment, index) => ({ id: `window-${index + 1}`, startSeconds: segment.offset, endSeconds: segment.offset + segment.duration }));
    const bank = (actionId: string, rows: ActiveParameter[][]) => ({ kind: "parameter-bank", actionId, validity: "valid", data: { schema: "am_stage_segment_bank_v1", segments: windows.map((window, index) => ({ id: window.id, parameters: rows[index] ?? [] })) } });
    const windowed = (parameters: ActiveParameter[]) => windows.map((window, index) => parameters.filter((parameter) => {
      const sourceWindow = (parameter as ActiveParameter & { source_window?: { offset_seconds?: number; duration_seconds?: number } }).source_window;
      if (!sourceWindow || typeof sourceWindow.offset_seconds !== "number" || typeof sourceWindow.duration_seconds !== "number") return index === 0;
      const center = sourceWindow.offset_seconds + sourceWindow.duration_seconds / 2;
      return center >= window.startSeconds && (center < window.endSeconds || (index === windows.length - 1 && center <= window.endSeconds));
    }));
    const banks = [
      bank("audio.clap.resolved", segments.map((segment) => segment.clap)),
      bank("spec.siglip.resolved", segments.map((segment) => segment.siglip)),
      bank("audio.gemma.awtd", windowed(gemmaAudioAwtd)),
      bank("audio.gemma.resolved", windowed(gemmaAudioResolved)),
      { kind: "parameter-bank", actionId: "text.qwen.resolved", validity: "valid", data: textBanks.qwen3 },
      { kind: "parameter-bank", actionId: "text.gemma.awtd", validity: "valid", data: textBanks.embeddinggemma2 },
      { kind: "parameter-bank", actionId: "text.gemma.resolved", validity: "valid", data: gemmaTextResolved },
    ].filter((source) => {
      const data = source.data as { segments?: Array<{ parameters?: ActiveParameter[] }> } | ActiveParameter[];
      return Array.isArray(data) ? data.length > 0 : Boolean(data.segments?.some((segment) => segment.parameters?.length));
    });
    const result = buildAutomationFlowmusicTimelineV2({
      plan: { kind: "segment-plan", actionId: "audio.segment", validity: "valid", data: { windows } },
      banks,
      audioName,
      audioDurationSeconds: audioDuration,
      modelIds: { clap: modelAliases.modelSlots.clap.modelId, siglip: modelAliases.modelSlots.siglip2.modelId, qwen: modelAliases.modelSlots.textEmbedding.modelId, gemma: modelAliases.modelSlots.multimodalEmbedding.modelId },
      settings: { clapWeight, vocalMatrix: vocalMatrixMode },
    });
    const limited = limitFlowmusicTimelineV2({ data: result.data, description: result.description, limit: FLOWMUSIC_TIMELINE_CHARACTER_LIMIT });
    const baseName = audioName.replace(/\.[^.]+$/u, "");
    const text = serializeFlowmusicTimelineV2(limited.data);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${baseName}-priority-timeline-v2.json`; anchor.click(); URL.revokeObjectURL(url);
    if (limited.removedParameters.length) downloadJson(limited.originalData, "priority-timeline-v2-original");
  };

  const exportLegacyTimeline = () => {
    const audioName = file?.name ?? audioReferenceName;
    if (!audioName || !segments.length) return;
    downloadJson({
      schema_version: "FLOWMUSIC_AUDIO_PARAMETER_TIMELINE_V1",
      audio: { name: audioName, duration_seconds: audioDuration },
      sampling: {
        interval_seconds: segmentInterval,
        spectrogram_detail: spectrogramDetail,
        analysis_range_seconds: { start: analysisStart, end: analysisEnd || audioDuration },
        timestamp_origin: "original audio file start (0 seconds)",
      },
      interpolation: {
        clap: interpolateClap,
        siglip: interpolateSiglip,
        cross_engine: false,
      },
      points: nodeSegments.map((segment) => ({
        time_seconds: segment.time,
        analysis_window: {
          offset_seconds: segment.offset,
          duration_seconds: segment.duration,
        },
        clap: segment.clap.map((parameter) => ({
          technical_name: parameter.technical_name,
          value: parameter.current_value,
        })),
        siglip: segment.siglip.map((parameter) => ({
          technical_name: parameter.technical_name,
          value: parameter.current_value,
        })),
      })),
    }, "legacy-timeline");
  };

  useEffect(() => {
    const handleStageShortcut = (event: KeyboardEvent) => {
      const root = stageRootRef.current;
      if (!root || event.repeat || !root.contains(event.target as Node) || !event.altKey || !event.shiftKey || !event.ctrlKey || event.metaKey) return;
      const target = event.target;
      const actionByKey: Record<string, string> = {
        KeyC: "clap-start",
        KeyX: "analysis-stop",
        KeyR: "clap-continue",
        KeyS: "siglip2-start",
        KeyT: "siglip2-continue",
        KeyP: "export-priority-timeline",
        KeyL: "export-legacy-timeline",
        KeyB: "search-a",
        KeyQ: "test-preset",
        KeyV: "voice-append",
        KeyW: "voice-replace",
      };
      const actionId = actionByKey[event.code];
      if (!actionId) return;
      const allowedFromTextarea = actionId.startsWith("voice-") || actionId === "search-a";
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input,select,[role=combobox],[contenteditable='true']") || (target.closest("textarea") && !allowedFromTextarea))) return;
      event.preventDefault();
      const actionButton = root.querySelector<HTMLButtonElement>(`[data-am-stage-action="${actionId}"]`);
      if (!actionButton) return;
      for (let ancestor = actionButton.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
      }
      actionButton.click();
    };
    window.addEventListener("keydown", handleStageShortcut);
    return () => window.removeEventListener("keydown", handleStageShortcut);
  }, []);

  const refreshSessionRows = useCallback(async () => {
    const response = await fetch("/api/am-stage/sessions", { cache: "no-store" });
    const result = await response.json() as { sessions?: AmStageSessionSummary[]; error?: string };
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    setSessionRows(result.sessions ?? []);
  }, []);

  const requestMergePreview = async () => {
    if (!activeSession || !automationViewResult || sessionDirty) { setMergeApplyError("Откройте сохранённую сессию и сохраните её изменения перед preview."); return; }
    setMergeApplyBusy(true); setMergeApplyError("");
    try {
      const response = await fetch(`/api/am-stage/sessions/${encodeURIComponent(activeSession.id)}/merge-apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preview", artifactId: automationViewResult.artifactId, expectedRevision: activeSession.revision }) });
      const result = await response.json() as { preview?: MergeApplyPreview; previewToken?: string; operationId?: string; source?: { artifactId: string }; error?: string };
      if (!response.ok || !result.preview || !result.previewToken || !result.operationId || !result.source) throw new Error(result.error || `HTTP ${response.status}`);
      setMergeApplyPreview({ preview: result.preview, token: result.previewToken, operationId: result.operationId, source: result.source });
    } catch (cause) { setMergeApplyError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setMergeApplyBusy(false); }
  };

  const confirmMergeApply = async () => {
    if (!activeSession || !mergeApplyPreview) return;
    setMergeApplyBusy(true); setMergeApplyError("");
    try {
      const response = await fetch(`/api/am-stage/sessions/${encodeURIComponent(activeSession.id)}/merge-apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", artifactId: mergeApplyPreview.source.artifactId, expectedRevision: activeSession.revision, previewToken: mergeApplyPreview.token }) });
      const result = await response.json() as { error?: string; code?: string; revision?: string; snapshot?: unknown; replayed?: boolean };
      if (!response.ok) throw new Error(result.code === "STALE_PREVIEW" || result.code === "STALE_SESSION_REVISION" ? "Сессия изменилась. Обновите preview вручную." : result.error || `HTTP ${response.status}`);
      setMergeApplyPreview(null);
      await openSession(activeSession.id);
      setNotice(result.replayed ? "Результат Apply уже был сохранён; повторно не изменён." : "Параметры Automation применены к сохранённой Stage-сессии.");
    } catch (cause) { setMergeApplyError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setMergeApplyBusy(false); }
  };

  const saveSession = async (asNew: boolean): Promise<string | null> => {
    setSessionBusy(true); setSessionError("");
    try {
      const title = (asNew || !activeSession ? sessionTitleDraft : activeSession.title).trim() || audioReferenceName || "Сессия AM-Stage";
      const response = await fetch("/api/am-stage/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(!asNew && activeSession ? { id: activeSession.id } : {}), ...(activeSession ? { sourceId: activeSession.id, expectedRevision: activeSession.revision } : {}), mergeDeletedNames: [...pendingMergeDeletesRef.current], title, data: capturedSessionData }) });
      const result = await response.json() as { snapshot?: { meta: { id: string; title: string; updated_at: string } }; mergeImportState?: MergeImportState; error?: string };
      if (!response.ok || !result.snapshot) throw new Error(result.error || `HTTP ${response.status}`);
      const current = { id: result.snapshot.meta.id, title: result.snapshot.meta.title, revision: result.snapshot.meta.updated_at };
      mergeImportStateRef.current = result.mergeImportState ?? null;
      setMergeImportState(result.mergeImportState ?? null);
      pendingMergeDeletesRef.current.clear();
      window.localStorage.setItem(ACTIVE_AM_STAGE_SESSION_KEY, current.id);
      const persistedData = { ...capturedSessionData, v3: { ...capturedSessionData.v3, ...(result.mergeImportState ? { merge_import: result.mergeImportState } : {}) } };
      updateActiveSession(current); setSessionTitleDraft(current.title); fingerprintRef.current = JSON.stringify(persistedData); setSessionDirty(false); setSessionSaveChoiceOpen(false); setSessionModalOpen(false);
      await refreshSessionRows().catch(() => undefined);
      return current.id;
    } catch (cause) { setSessionError(cause instanceof Error ? cause.message : String(cause)); return null; }
    finally { setSessionBusy(false); }
  };

  const openSession = async (id: string) => {
    setSessionBusy(true); setSessionError("");
    try {
      const response = await fetch(`/api/am-stage/sessions/${encodeURIComponent(id)}`, { cache: "no-store" });
      const result = await response.json() as { snapshot?: { meta: { id: string; title: string; updated_at: string }; data: AmStageSessionData }; error?: string };
      if (!response.ok || !result.snapshot) throw new Error(result.error || `HTTP ${response.status}`);
      const { meta, data } = result.snapshot;
      const restoredBriefImport = restoreBriefImportState(data.v3.brief_import);
      const restoredMergeImport = restoreMergeImportState(data.v3.merge_import);
      mergeImportStateRef.current = restoredMergeImport;
      setMergeImportState(restoredMergeImport);
      pendingMergeDeletesRef.current.clear();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(null); setFile(null); setAudioAssetId(data.audio.asset_id ?? null); setAudioReferenceName(data.audio.name); setAudioDuration(data.audio.duration_seconds);
      if (data.audio.asset_id) {
        const assetResponse = await fetch(`/api/am-stage/automation/assets/${encodeURIComponent(data.audio.asset_id)}`);
        if (!assetResponse.ok) throw new Error("Сохранённый аудиофайл недоступен. Выберите его повторно.");
        const restored = new File([await assetResponse.blob()], data.audio.name ?? "restored-audio", { type: assetResponse.headers.get("content-type") ?? "application/octet-stream" });
        setFile(restored); setAudioUrl(URL.createObjectURL(restored));
      }
      setRegionOffset(data.analysis_settings.region_offset); setRegionDuration(data.analysis_settings.region_duration); setAnalysisStart(data.analysis_settings.analysis_start); setAnalysisEnd(data.analysis_settings.analysis_end); setGateNeedsResplit(false);
      setSegmentInterval(data.analysis_settings.segment_interval); setNodeInterval(data.analysis_settings.node_interval); setClapTopK(data.analysis_settings.clap_top_k); setSiglipTopK(data.analysis_settings.siglip_top_k);
      setWindowMode(data.analysis_settings.window_mode ?? "uniform"); setWindowSourceSegments(data.timeline.window_source_segments ?? []);
      setSpectrogramScale(data.analysis_settings.spectrogram_scale as SpectrogramScale); setSpectrogramDetail(data.analysis_settings.spectrogram_detail as SpectrogramDetail); setSpectrogramColor(data.analysis_settings.spectrogram_color as "gray" | "igray" | "roseus"); setSpectrogramRenderer(data.analysis_settings.spectrogram_renderer as SpectrogramRenderer); setSiglipSpectrogramLayout(data.analysis_settings.siglip_spectrogram_layout as SiglipSpectrogramLayout); setShowSpectrogram(data.analysis_settings.show_spectrogram);
      setSegments(data.timeline.segments); setPlaybackTime(0); lastPlaybackSegmentRef.current = -1; setCurrentTime(0);
      setTextBanks({ qwen3: data.banks.text_parameters_qwen3 ?? (data.v3.text_index === "qwen3" ? data.banks.text_parameters : []), embeddinggemma2: data.banks.text_parameters_gemma ?? (data.v3.text_index === "embeddinggemma2" ? data.banks.text_parameters : []) });
      const restoredQwen = restoreQwenMetadataFromSnapshot(data.banks.text_parameters_qwen3 ?? (data.v3.text_index === "qwen3" ? data.banks.text_parameters : []), data.banks.qwen_import);
      qwenImportStateRef.current = restoredQwen; setQwenImportState(restoredQwen);
      setGemmaTextResolved(data.banks.text_parameters_gemma_resolved ?? []);
      setGemmaAudioAwtd(data.banks.audio_parameters_gemma ?? []);
      setGemmaAudioResolved(data.banks.audio_parameters_gemma_resolved ?? []);
      setGemmaSpectrogramBank(data.banks.spectrogram_parameters_gemma ?? []);
      setMacroProfile(data.workflow?.macro_profile ?? "full_core");
      setRequireGemmaResolution(data.workflow?.require_gemma_resolution ?? false);
      setMacroIncludeStage2(data.workflow?.include_stage2 ?? false);
      setCustomMacroSteps(data.workflow?.custom_steps ?? []);
      setMacroSourceBank(data.workflow?.macro_source_bank ?? "audio.core");
      setTextBankViewMode(data.banks.text_view); setClapBankViewMode(data.banks.clap_view); setSiglipBankViewMode(data.banks.siglip_view); setShowClap(data.banks.show_clap); setShowSiglip(data.banks.show_siglip); setInterpolateClap(data.banks.interpolate_clap); setInterpolateSiglip(data.banks.interpolate_siglip);
      setSelectedLayers(data.layers.selected); setTimelineView(data.layers.timeline_view); setShowGlobalConsensus(data.layers.stage2_visible); setConsensusTopK(data.layers.stage2_top_k); setConsensusCentroidPercent(data.layers.stage2_centroid_percent);
      setBlendPair(data.interpolation.pair); setBlendPercent(data.interpolation.percent); setBlendCurve(data.interpolation.curve); setBlendMode(data.interpolation.blend_enabled); setClapWeight(data.interpolation.clap_weight); setTrustThreshold(data.interpolation.trust_threshold ?? DEFAULT_MODALITY_TRUST_CONFIG.lowTrustThreshold); setTrustFloor(data.interpolation.trust_floor ?? DEFAULT_MODALITY_TRUST_CONFIG.floorWeight); setVocalMatrixMode(data.vocal_matrix_mode);
      setParamTextSessionState(data.param_to_text); setWorkbenchSessionKey((key) => key + 1);
      suppressBriefManualEditRef.current = true;
      useRagV3Store.setState({ query: data.v3.query, queryB: data.v3.query_b, topK: data.v3.top_k, sources: data.v3.sources, scopes: data.v3.scopes, searchMode: data.v3.search_mode as "single" | "transition", transitionRatio: data.v3.transition_ratio, textIndex: data.v3.text_index ?? "qwen3", searchResults: data.v3.search_results, secondaryResults: data.v3.secondary_results, activeParameters: data.v3.active_parameters, macro: data.v3.macro, isSearching: false, isGeneratingMacro: false, searchError: null, macroError: null });
      suppressBriefManualEditRef.current = false;
      updateBriefImportState(restoredBriefImport);
      const normalizedRestoredData = { ...data, banks: { ...data.banks, qwen_import: qwenSessionMetadataForSnapshot(restoredQwen) }, v3: { ...data.v3, ...(restoredBriefImport ? { brief_import: briefImportStateForSnapshot(restoredBriefImport) } : { brief_import: undefined }), ...(restoredMergeImport ? { merge_import: restoredMergeImport } : { merge_import: undefined }) }, interpolation: { ...data.interpolation, trust_threshold: data.interpolation.trust_threshold ?? DEFAULT_MODALITY_TRUST_CONFIG.lowTrustThreshold, trust_floor: data.interpolation.trust_floor ?? DEFAULT_MODALITY_TRUST_CONFIG.floorWeight } };
      updateActiveSession({ id: meta.id, title: meta.title, revision: meta.updated_at }); setSessionTitleDraft(meta.title); fingerprintRef.current = JSON.stringify(normalizedRestoredData); setSessionDirty(false); setSessionModalOpen(false); setPendingSessionAction(null);
      window.localStorage.setItem(ACTIVE_AM_STAGE_SESSION_KEY, meta.id);
      setNotice(data.audio.missing_on_restore ? `Сессия открыта. Результаты и таймлайн восстановлены; для воспроизведения или продолжения анализа повторно выберите ${data.audio.name ?? "исходный аудиофайл"}.` : "Сессия AM-Stage восстановлена.");
    } catch (cause) { setSessionError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSessionBusy(false); }
  };

  const activeSessionRestoreAttempted = useRef(false);
  useEffect(() => {
    if (!active || activeSessionRestoreAttempted.current) return;
    activeSessionRestoreAttempted.current = true;
    if (automationApply) return;
    const savedSessionId = window.localStorage.getItem(ACTIVE_AM_STAGE_SESSION_KEY);
    if (!savedSessionId) return;
    setSessionModalOpen(true);
    void openSession(savedSessionId);
  }, [active, automationApply]);

  const clearSessionState = () => {
    abortRef.current?.abort();
    mergeImportStateRef.current = null; setMergeImportState(null); pendingMergeDeletesRef.current.clear();
    updateBriefImportState(null);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null); setFile(null); setAudioAssetId(null); setAudioReferenceName(null); setAudioDuration(0); setPlaybackTime(0); lastPlaybackSegmentRef.current = -1; setCurrentTime(0); setSeekRequest({ time: 0, token: 0 });
    setIsAxisPinned(false);
    setRegionOffset(0); setRegionDuration(10); setAnalysisStart(0); setAnalysisEnd(0); setGateNeedsResplit(false); setSegmentInterval(2); setNodeInterval(20); setWindowMode("uniform"); setWindowSourceSegments([]); setSegments([]); setClapTopK(20); setSiglipTopK(20);
    setTextBankViewMode("standard"); setClapBankViewMode("standard"); setSiglipBankViewMode("standard"); setShowClap(true); setShowSiglip(true); setInterpolateClap(true); setInterpolateSiglip(true); setShowSpectrogram(true);
    setTextBanks({ qwen3: [], embeddinggemma2: [] }); const emptyQwen = restoreQwenSessionState([]); qwenImportStateRef.current = emptyQwen; setQwenImportState(emptyQwen); setGemmaTextResolved([]); setGemmaAudioAwtd([]); setGemmaAudioResolved([]); setGemmaSpectrogramBank([]); setMacroProfile("full_core"); setRequireGemmaResolution(false); setMacroIncludeStage2(false); setCustomMacroSteps([]); setMacroSourceBank("audio.core");
    setSpectrogramScale("mel"); setSpectrogramDetail("medium"); setSpectrogramColor("roseus"); setSpectrogramRenderer("windowed"); setSiglipSpectrogramLayout("rgb_delta"); setBlendMode(false); setClapWeight(.5); setTrustThreshold(DEFAULT_MODALITY_TRUST_CONFIG.lowTrustThreshold); setTrustFloor(DEFAULT_MODALITY_TRUST_CONFIG.floorWeight); setVocalMatrixMode(false);
    setSelectedLayers(ACOUSTIC_DOMAIN_LAYERS.map((layer) => layer.id)); setShowGlobalConsensus(false); setConsensusTopK(64); setConsensusCentroidPercent(35); setTimelineView("modality"); setBlendPair("text-clap"); setBlendPercent(50); setBlendCurve("linear");
    window.localStorage.removeItem(ACTIVE_AM_STAGE_SESSION_KEY);
    setParamTextSessionState(null); setWorkbenchSessionKey((key) => key + 1); updateActiveSession(null); setSessionDirty(false); fingerprintRef.current = ""; setSessionResetConfirmOpen(false); setPendingSessionAction(null); setSessionModalOpen(false);
    suppressBriefManualEditRef.current = true;
    useRagV3Store.setState({ query: "", queryB: "", topK: 50, sources: { library: true, frozen: true, atoms: true, generated: true }, scopes: { sound: true, structure: true, metadata: false, provenance: false, administrative: false }, vocalMatrixMode: false, searchMode: "single", transitionRatio: 50, searchResults: [], secondaryResults: [], activeParameters: [], macro: "", isSearching: false, isGeneratingMacro: false, searchError: null, macroError: null });
    suppressBriefManualEditRef.current = false;
    setNotice("Создана новая пустая сессия AM-Stage. Сохранённые снимки не удалены."); setError("");
  };

  const requestNewSession = () => sessionDirty ? setSessionResetConfirmOpen(true) : clearSessionState();
  const requestOpenSession = (id: string) => sessionDirty ? setPendingSessionAction({ type: "open", id }) : void openSession(id);
  const saveForPendingAction = async () => {
    const id = await saveSession(false);
    if (!id || !pendingSessionAction) return;
    if (pendingSessionAction.type === "open") await openSession(pendingSessionAction.id);
    else clearSessionState();
  };

  const renameSession = async (id: string) => {
    const title = sessionTitleDraft.trim(); if (!title) return;
    const expectedRevision = activeSession?.id === id ? activeSession.revision : sessionRows.find((row) => row.id === id)?.updated_at;
    const response = await fetch(`/api/am-stage/sessions/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, expectedRevision }) });
    const result = await response.json() as { snapshot?: { meta: { title: string; updated_at: string } }; error?: string };
    if (!response.ok) { setSessionError(result.error || `HTTP ${response.status}`); return; }
    if (activeSession?.id === id) updateActiveSession({ id, title: result.snapshot?.meta.title ?? title, revision: result.snapshot?.meta.updated_at ?? activeSession.revision });
    setRenamingSessionId(null); await refreshSessionRows();
  };

  const deleteSession = async (id: string) => {
    const row = sessionRows.find((item) => item.id === id);
    if (!window.confirm(`Удалить сохранённый снимок «${row?.title ?? id}»? Это удалит его папку и JSON-файл.`)) return;
    const expectedRevision = activeSession?.id === id ? activeSession.revision : sessionRows.find((item) => item.id === id)?.updated_at;
    const response = await fetch(`/api/am-stage/sessions/${encodeURIComponent(id)}?expectedRevision=${encodeURIComponent(expectedRevision ?? "")}`, { method: "DELETE" });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setSessionError(result.error || `HTTP ${response.status}`); return; }
    if (activeSession?.id === id) { updateActiveSession(null); setSessionDirty(false); fingerprintRef.current = ""; }
    await refreshSessionRows();
  };

  const startSessionManager = async () => {
    setSessionError(""); setSessionModalOpen(true);
    try { await refreshSessionRows(); } catch (cause) { setSessionError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const requestSaveSession = () => {
    if (activeSession && sessionDirty) { setSessionTitleDraft(`${activeSession.title} — копия`); setSessionSaveChoiceOpen(true); return; }
    if (!activeSession) setSessionTitleDraft(audioReferenceName ? `${audioReferenceName.replace(/\.[^.]+$/, "")} · AM-Stage` : "Сессия AM-Stage");
    if (!activeSession) setSessionSaveChoiceOpen(true); else void saveSession(false);
  };

  const activeHistoricalFragment = automationViewResult?.fragments?.find((fragment) => fragment.id === historicalFragmentId);
  const briefSelection: BriefSelectionIdentity = {
    runId: searchParams.get("automationRun") ?? "",
    stageId: searchParams.get("stage") ?? "",
    attemptId: searchParams.get("attempt") ?? "",
    artifactId: searchParams.get("artifact") ?? "",
  };
  const briefViewArtifact = automationViewResult && ["brief.combine_segment_texts", "text.assemble"].includes(automationViewResult.actionId) ? automationViewResult as BriefViewArtifact : null;
  const briefSelectionCurrent = Boolean(briefViewArtifact && isCurrentBriefSelection(briefSelection, briefViewArtifact));
  const historicalQwenParameters = automationViewResult?.actionId === "text.qwen.resolved" && Array.isArray(automationViewResult.data)
    ? automationViewResult.data as ActiveParameter[]
    : null;
  const historicalBankParameters = automationViewResult
    ? extractStageBankParameters(automationViewResult.data, historicalFragmentId)
    : [];
  const phantomTimelineView: PhantomTimelineStageView | null = useMemo(() => {
    const result = automationViewResult;
    if (!result || !result.artifactContractConsistent || result.status !== "succeeded" || !result.attemptId || result.attemptId !== result.successfulAttemptId) return null;
    return projectPhantomTimelineStageView(result.data);
  }, [automationViewResult]);
  const selectedPhantomWindow = phantomTimelineView?.windows.find((window) => window.id === phantomWindowSelection?.windowId && automationViewResult?.artifactId === phantomWindowSelection.artifactId) ?? phantomTimelineView?.windows[0] ?? null;
  const selectPhantomWindow = (id: string) => {
    setPhantomWindowSelection(automationViewResult ? { artifactId: automationViewResult.artifactId, windowId: id } : null);
    const window = phantomTimelineView?.windows.find((item) => item.id === id);
    if (window) {
      const time = (window.startSeconds + window.endSeconds) / 2;
      setPlaybackTime(time);
      setCurrentTime(time);
    }
  };
  const toPhantomStageParameters = (rows: unknown[] | undefined): ActiveParameter[] => (rows ?? []).flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const row = value as Record<string, unknown>;
    if (typeof row.technical_name !== "string") return [];
    const validElement = ["Range", "Select", "Toggle", "Text", "Array", "String"].includes(String(row.ui_element));
    const finiteNumber = (item: unknown) => typeof item === "number" && Number.isFinite(item);
    const valueOrUndefined = (item: unknown) => typeof item === "string" || finiteNumber(item) ? item : undefined;
    const source = ["numeric", "value_anchor", "morpho_value_anchor", "embedding_candidate", "lexical", "relation", "axis", "retrieval", "not_generated", "unselected", "default", "neutral", "audio_similarity", "consensus", "transition", "stage2", "manual"].includes(String(row.source)) ? row.source as ActiveParameter["source"] : "embedding_candidate";
    return [{ ...row, technical_name: row.technical_name, category: typeof row.category === "string" ? row.category : "Unclassified", sub_category: typeof row.sub_category === "string" ? row.sub_category : "", ui_element: validElement ? row.ui_element as ActiveParameter["ui_element"] : "Text", default: valueOrUndefined(row.default), suggested_value: valueOrUndefined(row.suggested_value ?? row.selected_value), current_value: valueOrUndefined(row.current_value ?? row.selected_value ?? row.suggested_value), source, detail: typeof row.detail === "string" ? row.detail : "Phantom Timeline artifact", lyria_prompt_tags: Array.isArray(row.lyria_prompt_tags) ? row.lyria_prompt_tags.filter((item): item is string => typeof item === "string") : [], semantic_keywords: Array.isArray(row.semantic_keywords) ? row.semantic_keywords.filter((item): item is string => typeof item === "string") : [], similarity: finiteNumber(row.similarity) ? row.similarity : 0, axes: Array.isArray(row.axes) ? row.axes.filter((item): item is string => typeof item === "string") : [], retrieval_scope: typeof row.retrieval_scope === "string" ? row.retrieval_scope as ActiveParameter["retrieval_scope"] : "sound" } as ActiveParameter];
  });
  const phantomQwenParameters = selectedPhantomWindow ? toPhantomStageParameters(selectedPhantomWindow.qwen) : [];
  const phantomGemmaTextParameters = selectedPhantomWindow ? toPhantomStageParameters(selectedPhantomWindow.gemmaText) : [];
  const historicalAudioText = automationViewResult
    ? projectHistoricalAudioText(automationViewResult.actionId, automationViewResult.data)
    : null;
  const applyViewedQwenArtifact = () => {
    const viewed = automationViewResult;
    if (!viewed || !viewed.artifactContractConsistent || viewed.actionId !== "text.qwen.resolved" || viewed.kind !== "parameter-bank" || viewed.schemaVersion !== 1 || viewed.bankId !== "qwen-text" || viewed.pass !== "resolved" || viewed.validity !== "valid" || viewed.attemptId !== viewed.successfulAttemptId || !isCurrentQwenSelection({ runId: viewed.runId, stageId: viewed.stageId, attemptId: viewed.attemptId, artifactId: viewed.artifactId }, { runId: searchParams.get("automationRun") ?? "", stageId: searchParams.get("stage") ?? "", attemptId: searchParams.get("attempt") ?? "", artifactId: searchParams.get("artifact") ?? "" }) || !Array.isArray(viewed.data)) return;
    const source: QwenSourceIdentity = { runId: viewed.runId, stageId: viewed.stageId, attemptId: viewed.attemptId, artifactId: viewed.artifactId, bankId: "qwen-text", pass: "resolved" };
    const validation = validateQwenArtifact({ ...source, selectedArtifactId: viewed.artifactId, successfulAttemptId: viewed.successfulAttemptId, artifactOwner: { runId: viewed.runId, stageId: viewed.stageId, attemptId: viewed.attemptId, artifactId: viewed.artifactId }, artifact: { schemaVersion: viewed.schemaVersion, kind: viewed.kind, actionId: viewed.actionId, bankId: viewed.bankId, pass: viewed.pass, validity: viewed.validity, data: viewed.data } });
    if (!validation.ok) { setError(validation.reason); return; }
    const next = applyQwenArtifact(qwenImportStateRef.current, viewed.data as ActiveParameter[], source, searchParams.get("operation") ?? crypto.randomUUID());
    qwenImportStateRef.current = next; setQwenImportState(next);
    setTextBanks((banks) => replaceQwenBank(banks, next));
    if (v3Session.textIndex === "qwen3") useRagV3Store.setState({ searchResults: next.parameters as ActiveParameter[], activeParameters: next.parameters as ActiveParameter[] });
    setNotice("Qwen parameters applied to Qwen3 ParameterBank. Save the session to persist the change.");
  };
  const applyViewedBriefArtifact = (request: BriefApplyRequest) => {
    const viewed = automationViewResultRef.current;
    const url = new URLSearchParams(window.location.search);
    const currentSelection = { runId: url.get("automationRun") ?? "", stageId: url.get("stage") ?? "", attemptId: url.get("attempt") ?? "", artifactId: url.get("artifact") ?? "" };
    const currentText = useRagV3Store.getState().query;
    if (activeSessionRef.current?.id !== request.expectedSessionId || currentText !== request.expectedText || !isCurrentBriefSelection(request.selection, currentSelection)) {
      setNotice("Brief target or artifact selection changed. Review the current proposal and try again.");
      return;
    }
    if (!viewed || !viewed.artifactContractConsistent || !["brief.combine_segment_texts", "text.assemble"].includes(viewed.actionId) || !isCurrentBriefSelection(request.selection, viewed)) {
      setError("The selected Brief artifact is no longer available. Select and view it again.");
      return;
    }
    const data = viewed.data && typeof viewed.data === "object" && !Array.isArray(viewed.data) ? viewed.data as { text?: unknown } : null;
    const source: BriefSourceIdentity = { runId: viewed.runId, stageId: viewed.stageId, attemptId: viewed.attemptId, artifactId: viewed.artifactId, actionId: viewed.actionId as BriefSourceIdentity["actionId"], schemaVersion: 1, modality: "text" };
    const validation = validateBriefArtifact({
      ...source,
      runOwnerId: viewed.runId,
      stageOwnerId: viewed.stageId,
      successfulAttemptId: viewed.successfulAttemptId,
      artifactOwner: { runId: viewed.runId, stageId: viewed.stageId, attemptId: viewed.attemptId, artifactId: viewed.artifactId },
      kind: viewed.kind,
      schemaVersion: viewed.schemaVersion,
      actionId: viewed.actionId,
      modality: viewed.modality,
      validity: viewed.validity ?? "",
      data: viewed.data,
    });
    if (!validation.ok || !data || typeof data.text !== "string") { setError(validation.ok ? "Selected Brief has no text." : validation.reason); return; }
    try {
      const result = applyBriefArtifact(briefImportStateRef.current, currentText, data.text, source, request.operationId, request.mode);
      if (result.kind === "confirmation-required") { setNotice("Brief changed while the confirmation was open. Review the latest current and incoming text."); return; }
      if (result.kind === "noop") { setNotice("This Brief artifact was already applied. Later manual edits were kept."); return; }
      updateBriefImportState(result.metadata);
      if (result.textChanged) {
        suppressBriefManualEditRef.current = true;
        useRagV3Store.getState().setQuery(result.text);
        suppressBriefManualEditRef.current = false;
      }
      setNotice(result.textChanged ? "Brief applied to the working session. Save the session to persist it." : "Brief source recorded without changing the current text. Save the session to persist provenance.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  return (
    <div ref={stageRootRef} data-am-stage className="flowmusic-console flex h-full min-w-0 flex-col text-zinc-100">
      <header className="border-b border-white/15 bg-black/70 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[10px]">
            <div data-am-stage-header-group="status" className="flex min-w-0 flex-wrap items-center gap-1 rounded-md border border-white/10 bg-black/20 p-1">
              <Badge variant="outline" className="h-7 px-2">{formatTime(audioDuration)}</Badge>
              <Badge variant="outline" className="h-7 px-2">{t("points")}: {segments.length}</Badge>
              <Badge variant="outline" className="h-7 px-2 border-cyan-400/40 text-cyan-300">CLAP {clapCompleted}/{segments.length} · K{clapTopK}</Badge>
              <Badge variant="outline" className="h-7 px-2 border-fuchsia-400/40 text-fuchsia-300">SigLIP2 {siglipCompleted}/{segments.length} · K{siglipTopK}</Badge>
              <Link href="/service-bay#siglip" title="Open Service Bay status and rebuild controls" className="inline-flex">
                <Badge variant="outline" className={`h-7 px-2 whitespace-nowrap ${morphoStatus?.ready ? "border-emerald-400/40 text-emerald-300" : "border-amber-400/40 text-amber-300"}`}>SigLIP index: {morphoStatus?.status ?? "checking"}</Badge>
              </Link>
            </div>
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5 text-[10px]">
            <div data-am-stage-header-group="session" className="flex items-center gap-1 rounded-md border border-white/10 bg-black/20 p-1">
              <Tooltip><TooltipTrigger asChild><Button size="sm" className="h-7 px-2" variant="outline" onClick={requestSaveSession} disabled={sessionBusy}>{sessionBusy ? t("Saving…") : `${t("Save")}${sessionDirty ? " · *" : ""}`}</Button></TooltipTrigger><TooltipContent>{t("Сохранить текущее состояние анализа и настроек в снимок проекта.")}</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild><Button size="sm" className="h-7 px-2" variant="outline" onClick={() => void startSessionManager()} disabled={sessionBusy}>{t("Open")}</Button></TooltipTrigger><TooltipContent>{t("Открыть, переименовать или удалить ранее сохранённый снимок AM-Stage.")}</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild><Button size="sm" className="h-7 px-2" variant="secondary" onClick={requestNewSession} disabled={Boolean(busy) || windowModeBusy}>{t("New")}</Button></TooltipTrigger><TooltipContent>{t("Сбросить рабочее состояние и начать новый анализ.")}</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild><Link href="/automation" aria-disabled={!audioAssetId} className={`inline-flex h-7 items-center rounded-md border border-input bg-background px-2 text-xs font-medium ${audioAssetId ? "hover:bg-accent" : "pointer-events-none opacity-50"}`} onClick={(event) => { if (!audioAssetId) { event.preventDefault(); return; } sessionStorage.setItem("am-automation-workbench-inputs", JSON.stringify({ assetId: audioAssetId, audioName: file?.name ?? audioReferenceName, durationSeconds: audioDuration, rangeStart: analysisStart, rangeEnd: analysisEnd || audioDuration, brief: v3Query, textIndex: v3Session.textIndex, topK: v3Session.topK, sources: v3Session.sources, scopes: v3Session.scopes, domainLayers: selectedLayers, vocalMatrixMode, searchMode: v3Session.searchMode, queryB: v3Session.queryB, transitionRatio: v3Session.transitionRatio, instructionContext: toInstructionContext(useRagV3Store.getState().instructionSlots) })); }}>{t("Open Automation")}</Link></TooltipTrigger><TooltipContent>{t("Open Automation with the Work Axis audio, range and current Brief.")}</TooltipContent></Tooltip>
            </div>
            <Tooltip><TooltipTrigger asChild><Button data-am-stage-action="toggle-work-axis-pin" size="sm" className="h-7 px-2" variant={isAxisPinned ? "secondary" : "outline"} aria-pressed={isAxisPinned} onClick={() => setIsAxisPinned((value) => !value)}>{isAxisPinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}{isAxisPinned ? t("Pinned") : t("Pin")}</Button></TooltipTrigger><TooltipContent>{isAxisPinned ? t("Unpin work axis") : t("Pin work axis")}</TooltipContent></Tooltip>
            <Button data-am-stage-action="test-preset" size="sm" className="h-7 px-2" variant="outline" onClick={() => void applyTestPreset()} disabled={Boolean(busy) || windowModeBusy}>{t("Проверочный preset")}</Button>
          </div>
        </div>
        <nav className="am-stage-pipeline-rail am-stage-header-pipeline" aria-label={t("AM-Stage pipeline")}>
          {([
            ["am-stage-media", "01", "Work axis"],
            ["am-stage-extract", "02", "Extract"],
            ["am-stage-reconcile", "03", "Reconcile"],
            ["am-stage-project", "04", "Project"],
          ] as const).map(([target, rank, label]) => <a key={target} href={`#${target}`}><span>{rank}</span>{t(label)}</a>)}
        </nav>
      </header>

      <div className={`flex-1 min-h-0 p-3 ${isAxisPinned ? "overflow-hidden" : "overflow-auto"}`}>
        <div data-pinned={isAxisPinned ? "true" : "false"} className={`am-stage-main-split flex min-h-0 flex-col ${isAxisPinned ? "h-[calc(100%-2.5rem)]" : "h-auto"}`}>
          <div id="am-stage-work-axis-panel" className={isAxisPinned ? "min-h-0 flex-[38] overflow-y-auto" : "flex-none overflow-visible"}>
            <div className={isAxisPinned ? "min-h-0" : "h-auto overflow-visible"}>
              <div className="am-stage-axis-column min-w-0 space-y-3 pr-3">
                <section id="am-stage-media" data-am-stage-layer="L0" data-am-stage-zone="media" className="am-stage-media-column min-w-0 rounded-lg border border-cyan-400/20 bg-black/30 p-2">
                  <div className="min-w-0">
                    <h2 className="am-stage-module-heading mb-2"><span>01</span>{t("Work axis")} · {t("Waveform · Spectrogram")}</h2>
                    {!audioUrl ? (
                        <label className="flex min-h-32 cursor-pointer items-center justify-center rounded border border-dashed border-cyan-400/30 bg-black/40">
                        <span className="flex items-center gap-2 text-sm text-zinc-400"><Upload className="size-5" />{t("Выбрать аудиофайл")}</span>
                        <input className="hidden" type="file" accept="audio/*" onChange={(event) => { const selected = event.target.files?.[0]; if (selected) selectFile(selected); }} />
                      </label>
                    ) : (
                      <AudioWaveformEditor instanceId="audio-segments" url={audioUrl} offset={regionOffset} duration={regionDuration} totalDuration={audioDuration} onDuration={handleWaveDuration} onRegion={handleRegion} onFile={selectFile} onTime={handlePlaybackTime} onPlayingChange={handlePlaybackState} seekRequest={seekRequest} loopRegion={false} minimap spectrogram={{ visible: showSpectrogram, scale: spectrogramScale, detail: spectrogramDetail, colorMap: spectrogramColor, renderer: spectrogramRenderer }} />
                    )}
                    {file ? <div className="mt-2 flex min-w-0 items-center gap-2"><div className="min-w-0 flex-1 truncate text-xs text-zinc-500">{file.name}</div><Button size="sm" variant="outline" className="h-7 shrink-0 px-2" onClick={removeWorkAxisAudio} disabled={Boolean(busy) || windowModeBusy}>{t("Remove audio")}</Button></div> : null}
                  </div>
                </section>
                <details data-am-stage-layer="L0" data-am-stage-zone="node-seek" className="am-stage-node-seek-column min-w-0 rounded-lg border border-white/10 bg-black/30 p-2" aria-label="Parameter timeline node seek">
                  <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400 [&::-webkit-details-marker]:hidden"><AMIcon name="audioToParameter" size="sm" bright />Node seek · Parameter Timeline · {formatTime(currentTime)}<ChevronDown className="am-stage-disclosure-chevron ml-auto size-3.5" /></summary>
                  <div className="mt-1 flex w-full min-w-0 flex-nowrap gap-1 overflow-x-auto pb-1">{segments.map((segment, index) => { const atWindow = (parameter: ActiveParameter) => { const window = (parameter as ActiveParameter & { source_window?: { offset_seconds: number; duration_seconds: number } }).source_window; return window ? window.offset_seconds < segment.offset + segment.duration && window.offset_seconds + window.duration_seconds > segment.offset : index === 0; }; const awtdCount = gemmaAudioAwtd.filter(atWindow).length; const valueCount = gemmaAudioResolved.filter(atWindow).length; return <button key={`${segment.time}-${index}`} type="button" onClick={() => seekToSegment(segment)} aria-current={Math.abs(currentTime - segment.time) < 0.05 ? "time" : undefined} className={`min-w-28 shrink-0 rounded border px-2 py-1.5 text-left text-[10px] ${Math.abs(currentTime - segment.time) < 0.05 ? "border-white bg-white/10 text-white" : "border-white/10 bg-black/40 text-zinc-400"}`}><div className="font-mono">{formatTime(segment.time)}</div><div className="mt-1 flex gap-1"><span className={`rounded border px-1 ${statusClass(segment.clapStatus)}`}>{modelRoleGlyph(modelAliases, "clap")} {segment.clap.length}</span><span className={`rounded border px-1 ${statusClass(segment.siglipStatus)}`}>{modelRoleGlyph(modelAliases, "siglip2")} {segment.siglip.length}</span>{awtdCount ? <span className="rounded border border-fuchsia-400/30 px-1 text-fuchsia-200">{modelRoleGlyph(modelAliases, "multimodalEmbedding", "A")} {awtdCount}</span> : null}{valueCount ? <span className="rounded border border-cyan-400/30 px-1 text-cyan-200">{modelRoleGlyph(modelAliases, "multimodalEmbedding", "V")} {valueCount}</span> : null}</div></button>; })}</div>
                  {phantomTimelineView ? <div className="mt-2 border-t border-violet-400/20 pt-2" aria-label="Phantom windows node seek"><div className="mb-1 font-mono text-[9px] uppercase tracking-wider text-violet-300">Phantom windows · read-only result</div><div className="flex w-full min-w-0 flex-nowrap gap-1 overflow-x-auto pb-1">{phantomTimelineView.windows.map((window) => <button key={window.id} type="button" onClick={() => selectPhantomWindow(window.id)} aria-pressed={selectedPhantomWindow?.id === window.id} className={`min-w-36 shrink-0 rounded border px-2 py-1.5 text-left text-[10px] ${selectedPhantomWindow?.id === window.id ? "border-violet-300 bg-violet-950/50 text-violet-100" : "border-violet-400/20 bg-black/40 text-zinc-400"}`}><div className="font-mono">{formatTime(window.startSeconds)}–{formatTime(window.endSeconds)}</div><div className="mt-1 flex gap-1"><span className="rounded border border-cyan-400/30 px-1 text-cyan-200">Q {window.qwen.length}</span><span className="rounded border border-violet-400/30 px-1 text-violet-200">G {window.gemmaText.length}</span></div></button>)}</div></div> : null}
                </details>
              </div>
            </div>
          </div>
          <div id="am-stage-analysis-panel" className={isAxisPinned ? "min-h-0 flex-[62] overflow-y-auto" : "flex-none overflow-visible"}>
            <div className={isAxisPinned ? "min-h-0" : "h-auto overflow-visible"}>
        <div className="am-stage-workspace flex w-full min-w-0 flex-col gap-3">
          <section data-am-stage-zone="top-row" className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
            <section id="am-stage-extract" data-am-stage-layer="L1" className="am-stage-extract-column min-w-0 space-y-3">
              <h2 className="am-stage-module-heading"><span>02</span>{t("Extract")}</h2>
              <BriefLlmAssistant onApply={setV3Query} />
              <SemanticSearch primaryLabel="Brief" secondaryLabel="Transition" collapsible dataScope="am-stage" selectedDomainLayers={selectedLayers} onSearchResults={handleTextSearchResults} onTextIndexChange={selectTextBank} primaryValueOverride={selectedPhantomWindow?.brief} primaryReadOnly={Boolean(selectedPhantomWindow)} />
              <GemmaMultimodalParameterSearch ref={gemmaSearchRef} audioFile={file} selectedLayers={selectedLayers} selectedRange={{ startSeconds: analysisStart, endSeconds: analysisEnd || audioDuration }} onSettingsChange={updateGemmaAudioSettings} onResults={(parameters, modality) => { if (modality === "audio") setGemmaAudioAwtd(parameters); else setGemmaSpectrogramBank(parameters); }} onViewBank={(modality) => { const details = gemmaBanksDisclosureRef.current; if (details) details.open = true; document.getElementById(modality === "audio" ? "audio-gemma-awtd-bank" : "spectrogram-gemma-bank")?.scrollIntoView({ behavior: "smooth", block: "center" }); }} spectrogramFrame={activeSiglipSegment?.siglipPreview ? { dataUrl: activeSiglipSegment.siglipPreview.dataUrl, offset: activeSiglipSegment.offset } : undefined} />
              <details open={disclosureOpen("analysis-controls")} onToggle={(event) => setDisclosureOpen("analysis-controls", event.currentTarget.open)} data-am-stage-disclosure="analysis-controls" className="rounded-lg border border-white/10 bg-black/30 p-3">
            <summary className="flex list-none cursor-pointer items-center gap-2 font-mono text-xs uppercase tracking-wider text-zinc-300 [&::-webkit-details-marker]:hidden"><AMIcon name="settings" size="sm" bright />Analysis controls · sampling, time gate, CLAP / SigLIP2, Continue<ChevronDown className="am-stage-disclosure-chevron size-3.5" /></summary>
            <div className="mt-3">            <div className="min-w-0 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <FieldLabel
                    label="Raw sampling, сек"
                    hint="Высокочастотный сбор от 0.5 до 30 секунд. По умолчанию 2 секунды."
                  />
                  <Input
                    type="number"
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={segmentInterval}
                    onChange={(event) =>
                      setSegmentInterval(
                        Math.max(
                          0.5,
                          Math.min(30, Number(event.target.value) || 0.5),
                        ),
                      )
                    }
                  />
                </div>
                <label className="block text-[10px] text-zinc-400">
                  {t("Analysis window placement")}
                  <select aria-label={t("Analysis window placement")} value={windowMode} disabled={!audioDuration || Boolean(busy) || windowModeBusy} onChange={(event) => void regenerateWindowMode(event.target.value as AudioWindowMode)} className="mt-1 h-9 w-full rounded border border-white/15 bg-zinc-950 px-2 text-xs text-zinc-100">
                    <option value="uniform">{t("Uniform grid")}</option>
                    <option value="beat">{t("Beat aligned")}</option>
                    <option value="onset">{t("Transient / onset aligned")}</option>
                  </select>
                  <span className="mt-1 block text-[10px] text-zinc-500">{windowModeBusy ? t("Preparing Stage 7 rhythm events") : t("Beat/onset modes reuse Stage 7 data; nodes closer than 0.5 s are merged.")}</span>
                </label>
                <div>
                  <FieldLabel label="Node interval, сек" hint="Сглаженные узлы итогового timeline: от 0,5 до 360 секунд." />
                  <Input type="number" min={0.5} max={360} step={0.5} value={nodeInterval} onChange={(event) => setNodeInterval(Math.max(0.5, Math.min(360, Number(event.target.value) || 0.5)))} />
                </div>
                <div className="col-span-2 rounded border border-white/10 p-2">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1 text-[11px] text-zinc-300">Analysis time gate · timestamps relative to original file<V3InfoTip content="Auto-split and both model runs stay inside this range. Export times remain relative to the original file." /></span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{formatTime(Math.max(0, (analysisEnd || audioDuration) - analysisStart))} {t("gate")}</Badge>
                      <button type="button" className="rounded border border-cyan-400/30 px-2 py-1 text-[10px] text-cyan-200 hover:bg-cyan-950/30" onClick={() => updateAnalysisGate(regionOffset, Math.min(audioDuration, regionOffset + regionDuration))}>{t("Use waveform selection")}</button>
                      <button type="button" className="rounded border border-white/15 px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/5" onClick={() => updateAnalysisGate(0, audioDuration)}>{t("Full file")}</button>
                    </div>
                  </div>
                    {gateNeedsResplit ? <p role="status" className="mb-2 text-[10px] text-amber-200">{t("The time gate changed. Run Auto-split before analyzing these nodes.")}</p> : null}
                    <div className="grid grid-cols-2 gap-2 opacity-80">
                    <label className="text-[10px] text-zinc-500">Start (s)<Input type="number" min={0} max={Math.max(0, audioDuration - 0.1)} step={0.1} value={analysisStart} onChange={(event) => updateAnalysisGate(Number(event.target.value) || 0, analysisEnd || audioDuration)} /></label>
                    <label className="text-[10px] text-zinc-500">End (s)<Input type="number" min={analysisStart + 0.1} max={audioDuration} step={0.1} value={analysisEnd || audioDuration} onChange={(event) => updateAnalysisGate(analysisStart, Number(event.target.value) || 0)} /></label>
                  </div>
                </div>
                <div className="flex items-end">
                  <Button
                    className="w-full"
                    variant="outline"
                    onClick={() => splitTrack()}
                    disabled={!audioDuration || Boolean(busy) || windowModeBusy}
                  >
                    <Scissors className="size-4" />
                    {t("Авто-разбивка")}
                  </Button>
                </div>
                <div>
                  <FieldLabel
                    label="CLAP Top-K"
                    hint="Число параметров для каждой временной точки CLAP."
                  />
                  <Input
                    type="number"
                    min={3}
                    max={100}
                    value={clapTopK}
                    onChange={(event) =>
                      setClapTopK(
                        Math.max(
                          3,
                          Math.min(100, Number(event.target.value) || 3),
                        ),
                      )
                    }
                  />
                </div>
                <div>
                  <FieldLabel
                    label="SigLIP Top-K"
                    hint="Число параметров для каждой спектрограммы SigLIP2."
                  />
                  <Input
                    type="number"
                    min={3}
                    max={100}
                    value={siglipTopK}
                    onChange={(event) =>
                      setSiglipTopK(
                        Math.max(
                          3,
                          Math.min(100, Number(event.target.value) || 3),
                        ),
                      )
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div>
                  <FieldLabel
                    label={t("Шкала")}
                    hint="Вертикальная шкала Wavesurfer Spectrogram."
                  />
                  <Select
                    value={spectrogramScale}
                    onValueChange={(value) =>
                      setSpectrogramScale(value as SpectrogramScale)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["mel", "linear", "logarithmic", "bark", "erb"].map(
                        (value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldLabel
                    label={t("Рендер")}
                    hint="Windowed считает только видимую область и стабильнее работает с длинными треками."
                  />
                  <Select
                    value={spectrogramRenderer}
                    onValueChange={(value) =>
                      setSpectrogramRenderer(value as SpectrogramRenderer)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="windowed">windowed</SelectItem>
                      <SelectItem value="standard">standard</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldLabel
                    label="SigLIP кадр"
                    hint="Mel — один mel-график. Composite — mel, STFT, chroma и spectral contrast в одном изображении."
                  />
                  <Select
                    value={siglipSpectrogramLayout}
                    onValueChange={(value) =>
                      setSiglipSpectrogramLayout(
                        value as SiglipSpectrogramLayout,
                      )
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="rgb_delta">RGB delta</SelectItem>
                      <SelectItem value="composite">composite</SelectItem>
                      <SelectItem value="mel">mel</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldLabel
                    label="Детализация"
                    hint="FFT: low 512, medium 1024, high 2048. То же качество применяется к изображениям для SigLIP2."
                  />
                  <Select
                    value={spectrogramDetail}
                    onValueChange={(value) =>
                      setSpectrogramDetail(value as SpectrogramDetail)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["low", "medium", "high"].map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldLabel
                    label="Палитра"
                    hint="Палитра видимой спектрограммы."
                  />
                  <Select
                    value={spectrogramColor}
                    onValueChange={(value) =>
                      setSpectrogramColor(value as typeof spectrogramColor)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["roseus", "gray", "igray"].map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <ToggleRow label="Blend CLAP & SigLIP" checked={blendMode} onChange={setBlendMode} />
                <ToggleRow label="Vocal Allocation Matrix" checked={vocalMatrixMode} onChange={setVocalMatrixMode} />
                <ToggleRow
                  label={t("Показывать спектрограмму")}
                  checked={showSpectrogram}
                  onChange={setShowSpectrogram}
                />
                <ToggleRow
                  label={t("Показывать CLAP")}
                  checked={showClap}
                  onChange={setShowClap}
                />
                <ToggleRow
                  label={t("Показывать SigLIP2")}
                  checked={showSiglip}
                  onChange={setShowSiglip}
                />
                <ToggleRow
                  label="Интерполяция CLAP"
                  checked={interpolateClap}
                  onChange={setInterpolateClap}
                />
                <ToggleRow
                  label="Интерполяция SigLIP2"
                  checked={interpolateSiglip}
                  onChange={setInterpolateSiglip}
                />
              </div>
              {activeSiglipSegment?.siglipPreview ? <section className="flex gap-3 rounded border border-fuchsia-400/20 bg-black/30 p-2" aria-label="SigLIP input frame preview">
                <Image src={activeSiglipSegment.siglipPreview.dataUrl} width={112} height={112} unoptimized alt="Фактический preprocessing frame для SigLIP2" className="size-28 shrink-0 rounded border border-fuchsia-400/20 bg-black object-contain" />
                <div className="min-w-0 text-[10px] text-zinc-400"><h3 className="mb-1 font-mono uppercase text-fuchsia-300">SigLIP input frame · {formatTime(activeSiglipSegment.offset)}</h3><p>Тот же PNG, который передаётся в SigLIP2. Активная точка: {formatTime(activeSiglipSegment.time)}.</p><p className="mt-1 break-words">{String(activeSiglipSegment.siglipPreview.metadata.layout ?? "rgb_delta")} · {String(activeSiglipSegment.siglipPreview.metadata.detail ?? "medium")} · crop {String(activeSiglipSegment.siglipPreview.metadata.duration ?? activeSiglipSegment.duration)} s · {JSON.stringify(activeSiglipSegment.siglipPreview.metadata.panels ?? [])}</p></div>
              </section> : null}
              {blendMode ? <div><FieldLabel label={`Вес CLAP: ${Math.round(clapWeight * 100)}%`} hint="Остаток веса принадлежит SigLIP2. Scores нормализуются отдельно перед объединением." /><Input type="range" min={0} max={1} step={0.05} value={clapWeight} onChange={(event) => setClapWeight(Number(event.target.value))} /></div> : null}
              {blendMode || showGlobalConsensus ? <div className="grid grid-cols-2 gap-2 rounded border border-white/10 bg-black/20 p-2 text-[9px] text-muted-foreground">
                <span>{t("TEXT trust")} · {textTrust.sampleCount ? `${Math.round(textTrust.trust * 100)}%` : "—"}</span><span>{t("CLAP trust")} · {clapTrust.sampleCount ? `${Math.round(clapTrust.trust * 100)}%` : "—"}</span><span>{t("SigLIP2 trust")} · {siglipTrust.sampleCount ? `${Math.round(siglipTrust.trust * 100)}%` : "—"}</span>
                <label className="space-y-1">{t("Low-trust threshold")} · {Math.round(trustThreshold * 100)}%<input aria-label="Modality low-trust threshold" className="w-full accent-cyan-400" type="range" min="0" max="1" step="0.05" value={trustThreshold} onChange={(event) => setTrustThreshold(Number(event.target.value))} /></label>
                <label className="space-y-1">{t("Minimum modality weight")} · {Math.round(trustFloor * 100)}%<input aria-label="Modality trust floor weight" className="w-full accent-cyan-400" type="range" min="0" max="0.5" step="0.05" value={trustFloor} onChange={(event) => setTrustFloor(Number(event.target.value))} /></label>
              </div> : null}

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1.5 rounded border border-cyan-400/20 p-2">
                  <Button data-am-stage-action="clap-start" className="w-full bg-cyan-700 hover:bg-cyan-600" disabled={!file || !segments.length || Boolean(busy) || windowModeBusy} title="Новая обработка CLAP с начала; только CLAP результаты будут заменены." onClick={() => void analyze("clap")}>
                    {busy === "clap" ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />}
                    CLAP · с начала
                  </Button>
                  <Button data-am-stage-action="clap-continue" title={t("Обработать CLAP только для сегментов без готового результата и продолжить сохранённый прогон.")} className="w-full" variant="outline" disabled={!file || Boolean(busy) || windowModeBusy || !canContinueClap} onClick={() => void analyze("clap", true)}>
                    {t("Continue CLAP")} ({clapCompleted}/{segments.length})
                  </Button>
                </div>
                <div className="space-y-1.5 rounded border border-fuchsia-400/20 p-2">
                  <Button data-am-stage-action="siglip2-start" className="w-full bg-fuchsia-700 hover:bg-fuchsia-600" disabled={!file || !segments.length || Boolean(busy) || windowModeBusy || !morphoStatus?.ready} title="Новая обработка SigLIP2 с начала; только SigLIP2 результаты будут заменены." onClick={() => void analyze("siglip")}>
                    {busy === "siglip" ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />}
                    SigLIP2 · с начала
                  </Button>
                  <Button data-am-stage-action="siglip2-continue" title={t("Обработать SigLIP2 только для сегментов без готового результата и продолжить сохранённый прогон.")} className="w-full" variant="outline" disabled={!file || Boolean(busy) || windowModeBusy || !morphoStatus?.ready || !canContinueSiglip} onClick={() => void analyze("siglip", true)}>
                    {t("Continue SigLIP2")} ({siglipCompleted}/{segments.length})
                  </Button>
                </div>
              </div>
              {!morphoStatus?.ready ? (
                <div className="rounded border border-amber-400/25 bg-amber-950/20 p-2 text-xs text-amber-200">
                  <div>
                    {morphoStatus?.index_job?.running
                      ? `Перестройка index: ${morphoStatus.index_job.progress?.current ?? 0} / ${morphoStatus.index_job.progress?.total ?? 0}`
                      : `SigLIP2 index не готов: ${(morphoStatus?.stale_reasons ?? [morphoStatus?.status ?? "unknown"]).join("; ")}`}
                  </div>
                  <Link className="mt-2 flex w-full items-center justify-center rounded-md border border-input bg-background px-3 py-2 text-sm hover:bg-accent" href="/service-bay#siglip">
                    Открыть Service Bay
                  </Link>
                </div>
              ) : null}
              {busy ? (
                <Button data-am-stage-action="analysis-stop" title="Остановить пакетный анализ после текущего активного запроса."
                  className="w-full"
                  variant="destructive"
                  onClick={() => void stop()}
                >
                  <Square className="size-4" />
                  Остановить пакетный анализ
                </Button>
              ) : null}
              {notice ? (
                <div className="rounded border border-cyan-400/20 bg-cyan-950/20 p-2 text-xs text-cyan-200">
                  {notice}
                </div>
              ) : null}
              {error ? (
                <div className="rounded border border-red-400/30 bg-red-950/20 p-2 text-xs text-red-200">
                  {error}
                </div>
              ) : null}
            </div></div>
          </details>
            </section>
            <aside id="am-stage-project" data-am-stage-layer="L3" data-am-stage-zone="macro-exports" className="am-stage-project-column flex min-w-0 flex-col gap-2 rounded-lg border border-cyan-400/20 bg-black/30 p-3">
              {automationViewResult?.audio && <section className="rounded-md border border-cyan-400/30 bg-cyan-950/10 p-2" aria-label={t("Historical audio context")}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong>{t("Historical audio context")}</strong><span>{automationViewResult.runTitle} · {automationViewResult.scenarioId} v{automationViewResult.scenarioVersion} · {automationViewResult.stageId}</span></div>
                <div className="mt-1 text-[10px] text-muted-foreground">{automationViewResult.audio.name ?? automationViewResult.audio.assetId} · {automationViewResult.audio.durationSeconds?.toFixed(1) ?? "—"} s · {automationViewResult.audio.range ? `${automationViewResult.audio.range.startSeconds.toFixed(1)}–${automationViewResult.audio.range.endSeconds.toFixed(1)} s` : t("Full track")}</div>
                <audio className="mt-1 h-8 w-full" controls preload="metadata" aria-label={t("Historical run audio preview")} src={`/api/am-stage/automation/assets/${encodeURIComponent(automationViewResult.audio.assetId)}`} />
                {automationViewResult.brief ? <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{t("Run Brief")}: {automationViewResult.brief}</p> : null}
                {automationViewResult.segmentWindows?.length ? <div className="mt-2" data-am-stage-historical-timeline aria-label={t("Historical segment timeline")}><div className="mb-1 flex justify-between text-[9px] text-muted-foreground"><span>{t("Historical segment timeline")}</span><span>{automationViewResult.segmentWindows.length}</span></div><div className="flex gap-1 overflow-x-auto pb-1">{automationViewResult.segmentWindows.map((window, index) => <button key={window.id} type="button" aria-pressed={window.id === historicalFragmentId} title={`${window.id} · ${window.startSeconds.toFixed(2)}–${window.endSeconds.toFixed(2)} s`} onClick={() => setHistoricalFragmentId(window.id)} className={`min-w-12 flex-1 rounded border px-1 py-1 text-[9px] ${window.id === historicalFragmentId ? "border-cyan-300 bg-cyan-400/20 text-cyan-100" : "border-border/70 bg-background/60 text-muted-foreground hover:border-cyan-400/60"}`}><span className="block">{index + 1}</span><span className="block font-mono">{window.startSeconds.toFixed(0)}–{window.endSeconds.toFixed(0)}s</span></button>)}</div></div> : null}
                {automationViewResult.segmentWindows?.length ? <details className="mt-1 text-[10px]"><summary className="cursor-pointer">{t("Saved segment windows")}: {automationViewResult.segmentWindows.length}</summary><ol className="mt-1 max-h-24 space-y-0.5 overflow-auto">{automationViewResult.segmentWindows.map((window) => <li key={window.id} className="font-mono">{window.id} · {window.startSeconds.toFixed(2)}–{window.endSeconds.toFixed(2)} s</li>)}</ol></details> : null}
                <Button size="sm" variant="outline" className="mt-2 h-7 border-amber-400/50 bg-amber-950/30 text-amber-100 hover:bg-amber-900/40 text-xs" onClick={() => setAutomationApplyAudioOpen(true)}><Upload className="mr-1 size-3.5" />{t("Replace Work Axis with this audio context")}</Button>
              </section>}
              {automationApplyAudioOpen && automationViewResult?.audio && <div className="fixed inset-0 z-[88] grid place-items-center bg-black/75 p-4" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="automation-apply-audio-title" className="w-full max-w-md space-y-3 rounded-lg border border-amber-400/40 bg-zinc-950 p-4 shadow-xl"><h2 id="automation-apply-audio-title" className="font-mono text-sm font-semibold">{t("Apply historical audio context?")}</h2><p className="text-xs text-muted-foreground">{t("This replaces the current Work Axis audio, range, Brief, saved segment windows and their Automation banks. Save the Stage session to persist these results. The saved Run is unchanged.")}</p><div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setAutomationApplyAudioOpen(false)} disabled={automationApplyAudioBusy}>{t("Cancel")}</Button><Button size="sm" variant="outline" className="border-amber-400/50 bg-amber-950/30 text-amber-100 hover:bg-amber-900/40" onClick={() => void applyAutomationAudioContext()} disabled={automationApplyAudioBusy}><Upload className="mr-1 size-3.5" />{automationApplyAudioBusy ? t("Applying…") : t("Replace Work Axis with this audio context")}</Button></div></section></div>}
              <h2 className="am-stage-module-heading"><span>04</span>{t("Project")}</h2>
              {automationViewResult && <section className="rounded-md border border-cyan-400/30 bg-cyan-950/10 p-2" aria-label={t("Automation result view")}><div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong>{t("Automation result · view only")}</strong><Link href={`/automation?run=${encodeURIComponent(automationViewResult.runId)}`} className="underline">{t("Open Automation")}</Link></div><div className="mt-1 text-[10px] text-muted-foreground">{automationViewResult.runTitle} · {automationViewResult.scenarioId} v{automationViewResult.scenarioVersion} · Run {automationViewResult.runId.slice(0, 8)} · {automationViewResult.stageId} · {automationViewResult.actionId} · {automationViewResult.kind}{automationViewResult.outputPort ? ` · port ${automationViewResult.outputPort}` : ""} · {automationViewResult.status} · {automationViewResult.kind === "parameter-bank" ? `${historicalBankParameters.length} parameters` : "parameter count n/a"}</div>{briefViewArtifact ? <AutomationBriefResult artifact={briefViewArtifact} selection={briefSelection} selectionCurrent={briefSelectionCurrent} currentText={v3Query} targetSessionId={activeSession?.id ?? null} importState={briefImportState} onApply={applyViewedBriefArtifact} /> : null}{historicalQwenParameters ? <div className="mt-2"><HistoricalParameterBank title="Qwen3 parameter bank" parameters={historicalQwenParameters} /></div> : null}{automationViewResult.actionId === "stage2.client" && automationViewResult.artifactContractConsistent && automationViewResult.attemptId === automationViewResult.successfulAttemptId && automationViewResult.schemaVersion === 1 && automationViewResult.kind === "parameter-bank" && automationViewResult.bankId === "client-stage2" && automationViewResult.pass === "client-smooth" && automationViewResult.validity === "valid" ? <HistoricalClientStage2Results data={automationViewResult.data} artifactId={automationViewResult.artifactId} inputRefs={automationViewResult.inputRefs} labels={{ section: t("Historical client Stage-2 result"), title: t("Client Stage-2 consensus · read only"), artifact: t("Artifact"), inputs: t("Input artifacts"), parameter: t("Parameter"), segment: t("Segment"), frame: t("Source frame"), value: t("Current / suggested value"), empty: t("No valid consensus rows in this artifact") }} /> : null}<PhantomTimelineStageResult data={automationViewResult.data} artifactId={automationViewResult.artifactId} />{automationViewResult.fragments?.length && activeHistoricalFragment ? <div className="mt-2 space-y-2 rounded border border-border/60 p-2" data-am-stage-historical-fragments>
                  <label className="flex items-center justify-between gap-2 text-[10px]"><span>{t("Historical fragment results")}</span><select className="h-7 max-w-[70%] rounded border border-border bg-background px-2" aria-label={t("Selected fragment")} value={activeHistoricalFragment.id} onChange={(event) => setHistoricalFragmentId(event.target.value)}>{automationViewResult.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.startSeconds.toFixed(2)}–{fragment.endSeconds.toFixed(2)} s</option>)}</select></label>
                  <div className="grid gap-1 sm:grid-cols-3"><HistoricalParameterBank title="Gemma audio bank" parameters={activeHistoricalFragment.banks.gemmaAudio} /><HistoricalParameterBank title="CLAP bank" parameters={activeHistoricalFragment.banks.clap} /><HistoricalParameterBank title="SigLIP bank" parameters={activeHistoricalFragment.banks.siglip} /></div>
                  <HistoricalAudioDescriptionsView descriptions={activeHistoricalFragment.audioDescriptions} labels={{ section: t("Historical audio descriptions"), title: t("LFM3 audio descriptions"), artifact: t("Artifact"), unknown: t("unknown"), target: t("Target node"), evidence: t("Audio evidence window") }} />
                  <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-[10px]">{t("Reverse query")}</summary><div className="mt-1 space-y-1 text-[10px]"><p><strong>EN</strong> · {activeHistoricalFragment.reverseQuery?.en ?? t("No results for this fragment")}</p><p><strong>RU</strong> · {activeHistoricalFragment.reverseQuery?.ru ?? t("No results for this fragment")}</p></div></details>
                  <details className="rounded border border-border/70 p-2"><summary className="cursor-pointer text-[10px]">{t("Interpretation")}</summary><div className="mt-1 space-y-1 text-[10px]"><p><strong>EN</strong> · {activeHistoricalFragment.interpretation?.en ?? t("No results for this fragment")}</p><p><strong>RU</strong> · {activeHistoricalFragment.interpretation?.ru ?? t("No results for this fragment")}</p></div></details>
                </div> : null}<details className="mt-2 rounded border border-border/50 p-2"><summary className="cursor-pointer text-[10px]">{t("Raw result data")}</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px]">{JSON.stringify(automationViewResult.data, null, 2)}</pre></details><PhantomTimelineStageResult data={automationViewResult.data} artifactId={automationViewResult.artifactId} selectedWindowId={selectedPhantomWindow?.id} onWindowChange={selectPhantomWindow} /><Button size="sm" variant="outline" className="mt-2 h-8 border-cyan-400/50 bg-cyan-950/30 text-xs text-cyan-100 hover:bg-cyan-900/40" disabled={!automationViewResult || !automationViewResult.artifactContractConsistent || automationViewResult.attemptId !== automationViewResult.successfulAttemptId || automationViewResult.actionId !== "text.qwen.resolved" || automationViewResult.kind !== "parameter-bank" || automationViewResult.schemaVersion !== 1 || automationViewResult.bankId !== "qwen-text" || automationViewResult.pass !== "resolved" || automationViewResult.validity !== "valid" || automationViewResult.attemptId !== automationViewResult.successfulAttemptId || !historicalQwenParameters?.length} onClick={applyViewedQwenArtifact}><span aria-hidden="true" className="mr-1 inline-grid size-4 place-items-center rounded-full bg-cyan-300 text-[10px] font-bold text-cyan-950">1</span><Upload className="mr-1 size-3.5" />Add missing parameters to Qwen3 ParameterBank</Button><p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground"><span aria-hidden="true" className="inline-grid size-4 shrink-0 place-items-center rounded-full border border-border text-[9px]">2</span><Save className="size-3" />{t("Only missing parameters are added; existing values and manual edits are preserved.")}</p>
                {isStageApplyAction(automationViewResult.actionId) ? <div className="mt-2 space-y-2 rounded border border-violet-400/30 p-2" data-merge-stage-apply><div className="text-[10px]">Цель: <code>v3.active_parameters</code> · источник artifact {automationViewResult.artifactId.slice(0, 12)} · политика: добавить отсутствующие, сохранить существующие и tombstoned значения.</div><Button size="sm" variant="outline" className="border-cyan-400/50 bg-cyan-950/30 text-cyan-100 hover:bg-cyan-900/40" disabled={!activeSession || sessionDirty || mergeApplyBusy || !automationViewResult.artifactContractConsistent || automationViewResult.attemptId !== automationViewResult.successfulAttemptId || automationViewResult.kind !== "parameter-bank" || automationViewResult.schemaVersion !== 1 || (automationViewResult.actionId === "data.merge" ? automationViewResult.bankId !== "merged" || automationViewResult.pass !== "merge" : automationViewResult.actionId === "data.intersection" ? automationViewResult.bankId !== "intersection" || automationViewResult.pass !== "intersection" : automationViewResult.actionId === "data.difference" ? automationViewResult.bankId !== "difference" || automationViewResult.pass !== "difference" : automationViewResult.actionId === "data.select" ? automationViewResult.bankId != null || automationViewResult.pass != null || automationViewResult.effectiveSettings?.mode !== "parameters_by_name" : automationViewResult.actionId === "flow.join" ? automationViewResult.bankId != null || automationViewResult.pass != null : automationViewResult.actionId === "stage2.server" ? automationViewResult.bankId !== "server-stage2" || automationViewResult.pass !== "stage2" : automationViewResult.actionId === "vocal_allocation.search" ? automationViewResult.bankId !== "vocal-allocation" || automationViewResult.pass !== "explicit-assignments" : automationViewResult.actionId === "data.split" ? !automationViewResult.outputPort || !Array.isArray(automationViewResult.effectiveSettings?.channels) : false) || automationViewResult.validity !== "valid"} onClick={() => void requestMergePreview()}><span aria-hidden="true" className="mr-1 inline-grid size-4 place-items-center rounded-full bg-cyan-300 text-[10px] font-bold text-cyan-950">1</span><Eye className="mr-1 size-3.5" />{mergeApplyBusy ? "Проверяю…" : "Preview Stage Apply · v3.active_parameters"}</Button>{!activeSession ? <p className="text-[10px] text-amber-200">Сначала откройте или сохраните Stage-сессию.</p> : sessionDirty ? <p className="text-[10px] text-amber-200">Сначала сохраните текущую сессию, затем создайте preview.</p> : null}{mergeApplyError ? <p role="alert" className="text-[10px] text-rose-300">{mergeApplyError}</p> : null}{mergeApplyPreview ? <div className="space-y-1 rounded border border-border/60 p-2"><div className="text-[10px]">Источник: {mergeApplyPreview.source.artifactId} · target: {mergeApplyPreview.preview.target}</div><div className="text-[10px]">Добавлено {mergeApplyPreview.preview.counts.added} · обновлено {mergeApplyPreview.preview.counts.updated} · пропущено {mergeApplyPreview.preview.counts.skipped}</div><ul className="max-h-32 space-y-0.5 overflow-auto text-[10px]">{mergeApplyPreview.preview.changes.map((change) => <li key={change.technicalName} className="font-mono">{change.status} · {change.technicalName}{change.reason ? ` · ${change.reason}` : ""} · winner ${change.source.sourceActionId}/${change.source.sourceArtifactId.slice(0, 8)}</li>)}</ul>{mergeApplyPreview.preview.conflicts.length ? <p className="text-[10px] text-amber-200">Конфликты: {mergeApplyPreview.preview.conflicts.map((item) => `${item.technicalName} (${item.reason})`).join(", ")}</p> : null}<div className="flex flex-wrap items-center gap-2"><Button size="sm" className="bg-emerald-700 text-white hover:bg-emerald-600" disabled={mergeApplyBusy} onClick={() => void confirmMergeApply()}><span aria-hidden="true" className="mr-1 inline-grid size-4 place-items-center rounded-full bg-white text-[10px] font-bold text-emerald-800">2</span><CheckCircle2 className="mr-1 size-3.5" />Confirm Stage Apply</Button><Button size="sm" variant="outline" className="border-border/80 text-muted-foreground" disabled={mergeApplyBusy} onClick={() => void requestMergePreview()}><RefreshCw className="mr-1 size-3.5" />Обновить preview</Button><span className="text-[10px] text-muted-foreground">3 · Сохраните Stage-сессию, чтобы закрепить изменение.</span></div></div> : null}{mergeImportState && v3Session.activeParameters.some((row) => mergeImportState?.provenance[row.technical_name]) ? <div className="space-y-1 border-t border-border/60 pt-2"><div className="text-[10px] font-medium">Импортированные Automation-параметры Stage</div><ul className="space-y-1 text-[10px]">{v3Session.activeParameters.filter((row) => mergeImportState?.provenance[row.technical_name]).map((row) => <li key={row.technical_name} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono">{row.technical_name} = {String(row.current_value)} · {mergeImportState?.provenance[row.technical_name]?.status}</span><Button size="sm" variant="ghost" disabled={sessionDirty || !activeSession} onClick={() => { pendingMergeDeletesRef.current.add(row.technical_name); removeV3Parameter(row.technical_name); setNotice("Параметр удалён из текущего состояния. Сохраните сессию, чтобы записать tombstone."); }}>Удалить</Button></li>)}</ul></div> : null}</div> : null}</section>}
              {automationViewResult && historicalAudioText ? <HistoricalAudioTextView actionId={automationViewResult.actionId as "audio.describe.lfm3" | "audio.transcribe.lfm3"} text={historicalAudioText.text} model={historicalAudioText.model} runtime={historicalAudioText.runtime} labels={{ section: t("Historical audio text"), description: t("Historical audio description"), transcription: t("Historical transcription") }} /> : null}
              <AutomationViewLoadingStatus loading={automationViewLoading} />
              <AutomationStageHandoff currentAudioId={audioAssetId} rangeStart={analysisStart} rangeEnd={analysisEnd || audioDuration} brief={v3Query} textIndex={v3Session.textIndex} topK={v3Session.topK} sources={{ ...v3Session.sources }} scopes={v3Session.scopes} domainLayers={selectedLayers} vocalMatrixMode={vocalMatrixMode} searchMode={v3Session.searchMode} queryB={v3Session.queryB} transitionRatio={v3Session.transitionRatio} instructionContext={toInstructionContext(useRagV3Store.getState().instructionSlots)} initialSelection={{ runId: automationRunId ?? "", stageId: automationStageId ?? "", attemptId: automationAttemptId ?? "", artifactId: automationArtifactId ?? "" }} />
              <details className="rounded border border-border/60 p-2"><summary className="cursor-pointer text-xs">{t("Legacy Stage macro controls")}</summary><div className="mt-2"><AmStageMacroRunner isRunning={macroRunning} currentStep={macroCurrentStep} segmentCount={segments.length} topK={Math.max(clapTopK, siglipTopK, v3Session.topK)} onRun={(steps, id) => void runMacro(steps, id)} onCancel={cancelMacro} error={macroError} siglipStatus={morphoStatus} outputs={macroOutputs} onClearOutputs={() => setMacroOutputs([])} audioPresent={Boolean(file)} briefPresent={Boolean(v3Query.trim())} nodesReady={segments.length > 0} onLayerMaskChange={setSelectedLayers} onPreparePreset={prepareAutomationPreset} /></div></details>
              <label className="flex items-center gap-1.5 text-[9px] text-muted-foreground">{t("Macro / export source")}
                <select aria-label={t("Macro / export source")} value={macroSourceBank} onChange={(event) => setMacroSourceBank(event.target.value)} className="h-7 min-w-0 flex-1 rounded border border-white/15 bg-black/50 px-2 text-foreground">
                  <option value="audio.core">{t("Audio core · CLAP + SigLIP2")}</option>
                  <option value="text.qwen.resolved">{t("Qwen3 · text resolved")}</option>
                  <option value="text.gemma.awtd">{t("Gemma · text AWTD")}</option>
                  <option value="text.gemma.resolved">{t("Gemma · text resolved")}</option>
                  <option value="audio.gemma.awtd">{t("Gemma · audio AWTD")}</option>
                  <option value="audio.gemma.resolved">{t("Gemma · audio resolved")}</option>
                  <option value="audio.clap.resolved">CLAP · resolved</option>
                  <option value="spec.siglip.resolved">SigLIP2 · resolved</option>
                </select>
                <Badge variant="outline" className="shrink-0">{selectedMacroParameters.length}</Badge>
              </label>
              <MacroGenerator parameters={selectedMacroParameters} collapsible dataScope="am-stage" collapseLabel={`${macroSourceBank} · ${selectedMacroParameters.length}`} />
              <div className="grid gap-1.5 sm:grid-cols-2">
                <Button data-am-stage-action="export-priority-timeline" title="Экспортировать V2 с лимитом 32 000 Unicode code points, включая выбранные банки Gemma audio и text." variant="outline" disabled={!segments.some((segment) => segment.clap.length || segment.siglip.length) && !gemmaAudioAwtd.length && !gemmaAudioResolved.length && !textBanks.qwen3.length && !textBanks.embeddinggemma2.length && !gemmaTextResolved.length} onClick={exportTimeline}><Download className="size-4" />Экспорт Priority Timeline V2</Button>
                <Button data-am-stage-action="export-priority-timeline-v1-human" title="Сохранить прежний формат FLOWMUSIC_PRIORITY_TIMELINE_V1 без изменений." variant="outline" disabled={!segments.some((segment) => segment.clap.length || segment.siglip.length) && !serverStage2Results.length} onClick={exportHumanReadableTimelineV1}><Download className="size-4" />Human-Readable FLOWMUSIC_PRIORITY_TIMELINE_V1</Button>
                <Button data-am-stage-action="export-legacy-timeline" title="Скачать совместимый legacy-формат временной шкалы." variant="ghost" disabled={!segments.some((segment) => segment.clap.length || segment.siglip.length)} onClick={exportLegacyTimeline}><Download className="size-4" />Экспорт legacy timeline</Button>
                <JournalDraftButton modality="audio" engine="clap" actionLabel="Сохранить CLAP в Journal" parameters={clapFrame} model={{ id: "laion/clap-htsat-fused" }} settings={{ interval_seconds: segmentInterval, timeline_points: segments.length }} asset={file} label={`Segmented CLAP · ${file?.name ?? "track"}`} />
                <JournalDraftButton modality="audio" engine="siglip2" actionLabel="Сохранить SigLIP2 в Journal" parameters={siglipFrame} model={{ id: "google/siglip2-base-patch16-224" }} settings={{ interval_seconds: segmentInterval, timeline_points: segments.length, spectrogram_detail: spectrogramDetail }} asset={file} label={`Segmented SigLIP2 · ${file?.name ?? "track"}`} />
              </div>
              <ParamToTextWorkbench key={workbenchSessionKey} audioName={file?.name ?? audioReferenceName} audioDuration={audioDuration} currentTime={currentTime} segments={segments} selectedLayers={selectedLayers} brief={v3Query} topK={v3Session.topK} defaultClap={showClap} defaultSiglip={showSiglip} gemmaAudioAwtd={gemmaAudioAwtd} gemmaAudioResolved={gemmaAudioResolved} matchesLayer={matchesSelectedLayer} initialState={paramTextSessionState} onStateChange={onParamTextStateChange} onSearchReverse={searchReverseBrief} />
            </aside>
          </section>

          <section id="am-stage-automation" data-am-stage-zone="automation" className="min-w-0 rounded-md border border-cyan-400/30 bg-cyan-950/10 p-2">
            <details open={automationPanelOpen} onToggle={(event) => setAutomationPanelOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer text-sm font-semibold">05 · {t("Automation")}</summary>
              <p className="mt-1 text-[11px] text-muted-foreground">{t("Run an existing Automation scenario with the current Work Axis inputs. Results remain separate from Stage banks until you explicitly apply them.")}</p>
              {automationPanelOpen && <AutomationPage embedded stageInputs={{ assetId: audioAssetId, audioName: file?.name ?? audioReferenceName ?? undefined, audioDurationSeconds: audioDuration, rangeStart: analysisStart, rangeEnd: analysisEnd || audioDuration, brief: v3Query, domainLayers: selectedLayers, gemmaAudioSettings }} />}
            </details>
          </section>

          <div className="am-stage-specialists-column" data-am-stage-layer="L1">
          <SegmentSideMetadataPanel
            file={file}
            segment={activeSegmentIndex >= 0 ? segments[activeSegmentIndex] : null}
            segmentIndex={Math.max(0, activeSegmentIndex)}
            window={activeSideMetaWindow}
            journalParameters={lfmJournalParameters}
            onCopyToBrief={setV3Query}
            onSeedReverseQuery={seedLfm3ReverseQuery}
            onResult={handleSegmentSideMetaResult}
          />
          </div>

          <section id="am-stage-reconcile" data-am-stage-layer="L2" className="am-stage-reconcile-column min-w-0 space-y-3">
          <h2 className="am-stage-module-heading"><span>03</span>{t("Reconcile")}</h2>
          <div data-am-stage-zone="timeline" className="grid min-w-0 gap-3 xl:grid-cols-[minmax(170px,1fr)_minmax(0,9fr)]">
            <aside aria-label="Domain layer timeline visibility filters" className="max-h-56 overflow-y-auto rounded-lg border border-border bg-background/85 p-2 xl:max-h-[min(70vh,720px)]">
              <details open={disclosureOpen("layer-matrix")} onToggle={(event) => setDisclosureOpen("layer-matrix", event.currentTarget.open)} data-am-stage-disclosure="layer-matrix" className="min-w-0">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-mono text-[10px] font-semibold uppercase tracking-wider [&::-webkit-details-marker]:hidden"><span className="flex items-center gap-1.5"><AMIcon name="settings" size="sm" bright />Layer matrix</span><span className="flex items-center gap-1.5"><Badge variant="outline" className="text-[9px]">{selectedLayers.length}/{ACOUSTIC_DOMAIN_LAYERS.length} selected</Badge><ChevronDown className="am-stage-disclosure-chevron size-3.5" /></span></summary>
                <div className="mt-2">
              <div className="mb-2 flex items-center justify-between gap-1"><select title={t("Изменить порядок английского и русского названий параметров")} aria-label="Parameter title order" value={titleOrder} onChange={(event) => void saveTitleOrder(event.target.value as "en-ru" | "ru-en")} className="max-w-32 rounded border border-white/15 bg-black/50 px-1.5 py-1 text-[9px]"><option value="en-ru">Title EN → RU</option><option value="ru-en">Title RU → EN</option></select><V3InfoTip content={t("Фильтр показывает девять акустических слоёв. Клиентское Stage-2 ниже сглаживает уже найденные кадры; серверное Stage-2 — отдельный повторный поиск по текстовому индексу.")} /></div>
              <div className="mb-2 flex flex-wrap items-center gap-1"><button type="button" aria-pressed={selectedLayers.length === ACOUSTIC_DOMAIN_LAYERS.length} title="Включить все девять акустических слоёв" className={`rounded border px-2 py-1 text-[9px] transition-colors ${selectedLayers.length === ACOUSTIC_DOMAIN_LAYERS.length ? "border-cyan-300/60 bg-cyan-950/40 text-cyan-100" : "border-white/15 text-zinc-400 hover:bg-white/5"}`} onClick={() => setSelectedLayers(ACOUSTIC_DOMAIN_LAYERS.map((layer) => layer.id))}>All 9</button><button type="button" aria-pressed={selectedLayers.length === 0} title="Снять выбор со всех акустических слоёв" className={`rounded border px-2 py-1 text-[9px] transition-colors ${selectedLayers.length === 0 ? "border-zinc-400/50 bg-zinc-800 text-zinc-100" : "border-white/15 text-zinc-400 hover:bg-white/5"}`} onClick={() => setSelectedLayers([])}>Clear</button></div>
              <div className="flex flex-col gap-1">
                {ACOUSTIC_DOMAIN_LAYERS.map((layer) => {
                  const checked = selectedLayers.includes(layer.id);
                  const count = layerCounts.get(layer.id)?.size ?? 0;
                  const countsAvailable = v3Parameters.length > 0 || segments.some((segment) => segment.clap.length > 0 || segment.siglip.length > 0);
                  return <label key={layer.id} data-am-stage-layer={layer.id} data-active={checked ? "true" : "false"} title={`${t(layer.label)} · ${count} ${t("параметров")}`} className={`flex min-h-8 cursor-pointer items-center gap-1.5 rounded border px-1.5 py-0.5 text-[10px] transition-all ${checked ? "shadow-[inset_2px_0_0_var(--layer-accent)]" : "grayscale"}`} style={{ "--layer-accent": layer.color, borderColor: checked ? `${layer.color}9a` : "rgba(113,113,122,.35)", color: checked ? layer.color : "#71717a", backgroundColor: checked ? `color-mix(in srgb, ${layer.color} 11%, transparent)` : "rgba(39,39,42,.35)" } as React.CSSProperties}><input className="peer sr-only" data-am-stage-action={`toggle-layer-${layer.id.toLowerCase()}`} type="checkbox" checked={checked} onChange={() => setSelectedLayers((current) => checked ? current.filter((id) => id !== layer.id) : [...current, layer.id])} /><AMIcon name={layer.icon} size="sm" className={`h-5 w-5 ${checked ? "opacity-100" : "opacity-55"}`} /><span>{t(layer.label)}</span><span className={`ml-auto tabular-nums ${checked ? "text-foreground/70" : "text-muted-foreground"}`}>{countsAvailable ? count : "—"}</span></label>;
                })}
              </div>
              <section data-am-stage-zone="stage-2-postprocess" className="mt-2 space-y-2 rounded border p-2" style={{ borderColor: `${GLOBAL_CONSENSUS_LAYER.color}70` }} aria-label={t("Client Stage-2 smoothing")}>
                <label title={t("Enables client smoothing of already retrieved parameters; it does not run a new retrieval.")} className="flex cursor-pointer items-center gap-2 text-[10px] font-medium" style={{ color: GLOBAL_CONSENSUS_LAYER.color }}><input data-am-stage-action="toggle-consensus-visibility" type="checkbox" checked={showGlobalConsensus} onChange={(event) => setShowGlobalConsensus(event.target.checked)} /><AMIcon name="layerVector" size="sm" />{t("Client smooth · Stage-2")}</label>
                <div className="flex justify-end"><V3InfoTip content="Клиентски сглаживает параметры из текущего результата и CLAP/SigLIP кадров. Новые параметры из индекса не добавляются." /></div>
                {showGlobalConsensus ? <><div className="flex items-center justify-between text-[9px]"><span>Query {100 - consensusCentroidPercent}%</span><span>Centroid {consensusCentroidPercent}%</span></div><input aria-label="Consensus centroid weight" className="w-full accent-violet-400" type="range" min="0" max="100" value={consensusCentroidPercent} onChange={(event) => setConsensusCentroidPercent(Number(event.target.value))} /><label className="flex items-center justify-between gap-2 text-[9px]">Centroid pool k<input aria-label="Consensus centroid top k" className="w-16 rounded border border-white/15 bg-black/50 px-1.5 py-1 text-right" type="number" min="1" max="500" value={consensusTopK} onChange={(event) => setConsensusTopK(Math.max(1, Math.min(500, Number(event.target.value) || 1)))} /></label></> : null}
              </section>
              <section data-am-stage-zone="stage-2-server-retrieval" className="mt-2 space-y-2 rounded border border-violet-400/30 p-2" aria-label={t("Server Stage-2 retrieval")}>
                <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-1"><h3 className="font-mono text-[9px] font-semibold uppercase tracking-wider text-violet-200">{t("Server Stage-2 retrieval")}</h3><V3InfoTip content={t("Builds a weighted centroid from Stage-1 text vectors, then searches the same index while excluding every Stage-1 name.")} /></div><Badge variant="outline">{t("Second vector search")}</Badge></div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                  <label className="text-[9px] text-zinc-400">{t("Top-K2")}<input aria-label={t("Top-K2")} className="mt-1 h-8 w-full rounded border border-white/15 bg-black/50 px-2 text-right text-xs" type="number" min={1} max={30} value={serverStage2TopK} onChange={(event) => setServerStage2TopK(Math.max(1, Math.min(30, Number(event.target.value) || 1)))} /></label>
                  <Button data-am-stage-action="run-server-stage2-retrieval" size="sm" variant="outline" disabled={!stage1SeedParameters.length || serverStage2Busy} onClick={() => void runServerStage2()}>{serverStage2Busy ? <Loader2 className="size-3.5 animate-spin" /> : <AMIcon name="layerVector" size="sm" />}{serverStage2Busy ? t("Searching…") : t("Run retrieval")}</Button>
                </div>
                <div className="text-[9px] text-zinc-500">{t("Text index")}: {v3Session.textIndex === "embeddinggemma2" ? "EmbeddingGemma 2" : "Qwen3"} · {t("Stage-1 seeds")}: {stage1SeedParameters.length}</div>
                <label className="flex items-start gap-1.5 text-[9px] text-zinc-400"><input data-am-stage-action="include-stage2-in-macro" type="checkbox" checked={includeServerStage2InMacro} disabled={!serverStage2Results.length} onChange={(event) => setIncludeServerStage2InMacro(event.target.checked)} /><span>{t("Include Stage-2 results in macro output")}</span></label>
                {serverStage2Error ? <div role="alert" className="rounded border border-red-400/30 bg-red-950/20 p-1.5 text-[9px] text-red-200">{serverStage2Error}</div> : null}
                {currentServerStage2Run ? <div className="space-y-1 rounded border border-violet-400/15 bg-violet-950/10 p-1.5">
                  <div className="flex items-center justify-between text-[9px]"><span>{t("Stage-2 results")} · {currentServerStage2Run.meta.model}</span><Badge variant="outline">{serverStage2Results.length}</Badge></div>
                  <div className="text-[8px] text-zinc-500">{t("Weighted centroid seeds")}: {currentServerStage2Run.meta.seed_names.length} · {t("Stage-1 names excluded")}: {currentServerStage2Run.meta.excluded_stage1_names}</div>
                  {serverStage2Results.length ? <ul className="max-h-40 space-y-1 overflow-y-auto">{serverStage2Results.map((parameter) => <li key={parameter.technical_name} className="flex items-center justify-between gap-2 text-[9px]"><span className="min-w-0 truncate font-mono text-zinc-200">{parameter.technical_name}</span><Badge className="shrink-0 border-violet-400/40 text-violet-200" variant="outline">Stage-2 · {parameter.similarity.toFixed(3)}</Badge></li>)}</ul> : <div className="text-[9px] text-zinc-500">{t("Stage-2 retrieval returned no new parameters.")}</div>}
                </div> : null}
              </section>
                </div>
              </details>
            </aside>
          <details open data-am-stage-zone="timeline-chart" className="min-w-0 rounded-lg border border-white/10 bg-black/30 p-2">
            <summary className="mb-1 flex cursor-pointer list-none items-center justify-between gap-2 text-xs text-zinc-400 [&::-webkit-details-marker]:hidden">
              <span>Parameter Timeline · <PlaybackTimeText /><V3InfoTip content={t("Нажмите точку для перемотки")} /></span><ChevronDown className="am-stage-disclosure-chevron size-3.5" />
            </summary>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1"><h3 className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Parameter timeline</h3><V3InfoTip content={t("Up to {limit} highest-movement series per layer; {clap} = CLAP, {siglip} = SigLIP2, {awtd} = Gemma audio AWTD, {values} = Gemma values, T = text brief. GLOBAL_CONSENSUS is excluded.").replace("{limit}", String(LAYER_TIMELINE_SERIES_LIMIT)).replace("{clap}", modelRoleGlyph(modelAliases, "clap")).replace("{siglip}", modelRoleGlyph(modelAliases, "siglip2")).replace("{awtd}", modelRoleGlyph(modelAliases, "multimodalEmbedding", "A")).replace("{values}", modelRoleGlyph(modelAliases, "multimodalEmbedding", "V"))} /></div>
              <div className="flex gap-1 text-xs" role="group" aria-label="Timeline view">
                {([ ["modality", "By modality"], ["layer", "By layer"] ] as const).map(([view, label]) => (
                  <button key={view} data-am-stage-action={`timeline-view-${view}`} type="button" onClick={() => setTimelineView(view)} aria-pressed={timelineView === view} className={`rounded border px-2 py-1 ${timelineView === view ? "border-violet-400 bg-violet-950/40 text-violet-200" : "border-white/15 text-zinc-400 hover:text-white"}`}>{label}</button>
                ))}
              </div>
            </div>
            <ParameterTimelineGraph
              segments={gemmaTimelineSegments}
              textParameters={v3Parameters}
              selectedLayers={selectedLayers}
              duration={phantomTimelineView?.durationSeconds ?? audioDuration}
              showClap={showClap}
              showSiglip={showSiglip}
              view={timelineView}
              phantomTimeline={phantomTimelineView}
              selectedPhantomWindowId={selectedPhantomWindow?.id}
              onSelectPhantomWindow={selectPhantomWindow}
            />
          </details>
          </div>

          <details open={disclosureOpen("cross-modal-interpolation")} onToggle={(event) => setDisclosureOpen("cross-modal-interpolation", event.currentTarget.open)} data-am-stage-zone="cross-modal-interpolation" data-am-stage-disclosure="cross-modal-interpolation" className="min-w-0 rounded-lg border border-violet-400/25 bg-black/30 p-2">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><h2 className="flex items-center gap-1 font-mono text-xs font-semibold uppercase tracking-wider text-violet-200">Cross-Modal Interpolation Bridge<V3InfoTip content="Числовые параметры смешиваются по техническому имени; дискретные переключаются на ближайший источник. Учитывается выбранная маска слоёв." /></h2><span className="flex items-center gap-1.5"><Badge variant="outline">client preview · no model rerun</Badge><ChevronDown className="am-stage-disclosure-chevron size-3.5 text-muted-foreground" /></span></summary>
            <div className="mt-2 space-y-2">
              <div className="grid gap-3 md:grid-cols-[minmax(140px,1fr)_minmax(180px,2fr)_minmax(150px,1fr)]">
              <label title="Выбирает источники данных для клиентской интерполяции." className="space-y-1 text-[10px] text-muted-foreground">Source pair<select aria-label="Cross-modal source pair" value={blendPair} onChange={(event) => setBlendPair(event.target.value)} className="h-8 w-full rounded border border-white/15 bg-black/50 px-2 text-foreground"><option value="text-clap">Text ↔ CLAP</option><option value="clap-siglip">CLAP ↔ SigLIP2</option><option value="text-siglip">Text ↔ SigLIP2</option><option value="tri-modal">Tri-Modal Blend</option></select></label>
              <label title="Определяет долю второго источника при интерполяции." className="space-y-1 text-[10px] text-muted-foreground">Blend · {blendPercent}%<input aria-label="Cross-modal blend percentage" className="mt-2 w-full accent-violet-400" type="range" min="0" max="100" value={blendPercent} onChange={(event) => setBlendPercent(Number(event.target.value))} /><span className="block text-[9px]">0% = first source · 100% = second source</span></label>
              <label title="Форма перехода между числовыми значениями источников." className="space-y-1 text-[10px] text-muted-foreground">Curve<select aria-label="Cross-modal blend curve" value={blendCurve} onChange={(event) => setBlendCurve(event.target.value as BlendCurve)} className="h-8 w-full rounded border border-white/15 bg-black/50 px-2 text-foreground"><option value="linear">Linear (Lerp)</option><option value="cosine">S-Sigmoid (Cosine)</option><option value="cubic">Cubic-Bezier Spline</option><option value="exponential">Exponential Growth</option></select></label>
            </div>
            <div className="max-h-40 overflow-auto rounded border border-white/10"><div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 p-2 font-mono text-[10px]">{bridgeFrames.slice(0, 64).map((parameter) => <div key={parameter.technical_name} className="contents"><span className="truncate text-zinc-400">{parameter.technical_name}</span><span className="text-violet-200">{String(parameter.current_value)}</span></div>)}{bridgeFrames.length === 0 ? <span className="col-span-2 py-2 text-center text-muted-foreground">Нет пересекающихся параметров в загруженных результатах.</span> : null}</div></div>
            </div>
          </details>
          </section>

          <section data-am-stage-layer="L3" data-am-stage-zone="modality-banks" className="am-stage-banks-column grid min-w-0 gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ParameterBank dataScope="am-stage" title="CLAP Parameters" icon="clap" bankId="clap" accent="cyan" parameters={visibleClap} viewMode={clapBankViewMode} titleOrder={titleOrder} onViewModeChange={setClapBankViewMode} useDomainLayerColors onChange={(name, value) => updateValue("clap", name, value)} onRemove={(name) => removeValue("clap", name)} />
            <ParameterBank dataScope="am-stage" title="SigLIP2 Spectrogram Parameters" icon="morpho" bankId="siglip2" accent="fuchsia" parameters={visibleSiglip} viewMode={siglipBankViewMode} titleOrder={titleOrder} onViewModeChange={setSiglipBankViewMode} useDomainLayerColors onChange={(name, value) => updateValue("siglip", name, value)} onRemove={(name) => removeValue("siglip", name)} />
          </section>
          <section className="am-stage-text-bank-column grid min-w-0 gap-2 xl:grid-cols-2" data-am-stage-layer="L3">
            {phantomTimelineView ? <HistoricalParameterBank open title={`Qwen3 · Text parameters · Phantom window · ${phantomQwenParameters.length}`} parameters={phantomQwenParameters} /> : <ParameterBank dataScope="am-stage" title={`Qwen3 · Text parameters · ${textBanks.qwen3.length}`} icon="search" bankId="qwen3" accent="cyan" parameters={textBanks.qwen3} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors allowRemove onChange={(name, value) => updateTextBank("qwen3", name, value)} onRemove={(name) => removeTextBankParameter("qwen3", name)} />}
            {phantomTimelineView ? <HistoricalParameterBank open title={`EmbeddingGemma · Text parameters · Phantom window · ${phantomGemmaTextParameters.length}`} parameters={phantomGemmaTextParameters} /> : <ParameterBank dataScope="am-stage" title={`EmbeddingGemma 2 · Text parameters · ${textBanks.embeddinggemma2.length}`} icon="search" bankId="gemma" accent="fuchsia" parameters={textBanks.embeddinggemma2} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors onChange={(name, value) => updateTextBank("embeddinggemma2", name, value)} onRemove={(name) => removeTextBankParameter("embeddinggemma2", name)} />}
          </section>
          <details ref={gemmaBanksDisclosureRef} data-am-stage-disclosure="gemma-resolved-banks" className="min-w-0 rounded-lg border border-violet-400/20 bg-black/25 p-2">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-violet-200 [&::-webkit-details-marker]:hidden">Gemma value-pass banks · text {gemmaTextResolved.length} · audio AWTD {gemmaAudioAwtd.length} / resolved {gemmaAudioResolved.length}<ChevronDown className="am-stage-disclosure-chevron ml-auto size-3.5" /></summary>
            <div className="mt-2 grid min-w-0 gap-2">
              <div className="min-w-0 space-y-1"><Button size="sm" variant="outline" className="h-7 w-full" disabled={gemmaResolvedEnabled !== true || !textBanks.embeddinggemma2.length || macroRunning} title={gemmaResolvedEnabled === false ? t("Disabled in Settings") : undefined} onClick={() => void promoteGemmaText()}>{t("Resolve Gemma text values")}</Button><ParameterBank dataScope="am-stage" title={`text.gemma.resolved · ${gemmaTextResolved.length}`} icon="search" bankId="gemma-text-resolved" accent="cyan" parameters={gemmaTextResolved} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors onChange={(name, value) => setGemmaTextResolved((parameters) => parameters.map((item) => item.technical_name === name ? { ...item, current_value: value, suggested_value: value } : item))} onRemove={(name) => setGemmaTextResolved((parameters) => parameters.filter((item) => item.technical_name !== name))} /></div>
              <div id="audio-gemma-awtd-bank" className="min-w-0 space-y-1"><Button size="sm" variant="outline" className="h-7 w-full" disabled={gemmaResolvedEnabled !== true || !gemmaAudioAwtd.length || macroRunning} title={gemmaResolvedEnabled === false ? t("Disabled in Settings") : undefined} onClick={() => void promoteGemmaAudio()}>{t("Resolve Gemma audio values")}</Button><ParameterBank dataScope="am-stage" title={`audio.gemma.awtd · ${gemmaAudioAwtd.length}`} icon="search" bankId="gemma-audio-awtd" accent="fuchsia" parameters={gemmaAudioAwtd} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors onChange={(name, value) => setGemmaAudioAwtd((parameters) => parameters.map((item) => item.technical_name === name ? { ...item, current_value: value, suggested_value: value } : item))} onRemove={(name) => setGemmaAudioAwtd((parameters) => parameters.filter((item) => item.technical_name !== name))} />
                <ParameterBank dataScope="am-stage" title={`audio.gemma.resolved · ${gemmaAudioResolved.length}`} icon="search" bankId="gemma-audio-resolved" accent="cyan" parameters={gemmaAudioResolved} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors onChange={(name, value) => setGemmaAudioResolved((parameters) => parameters.map((item) => item.technical_name === name ? { ...item, current_value: value, suggested_value: value } : item))} onRemove={(name) => setGemmaAudioResolved((parameters) => parameters.filter((item) => item.technical_name !== name))} />
              </div>
              <div id="spectrogram-gemma-bank" className="min-w-0"><ParameterBank dataScope="am-stage" title={`spec.gemma.* · spectrogram candidates · ${gemmaSpectrogramBank.length}`} icon="morpho" bankId="spec-gemma" accent="fuchsia" parameters={gemmaSpectrogramBank} viewMode={textBankViewMode} titleOrder={titleOrder} onViewModeChange={setTextBankViewMode} useDomainLayerColors onChange={(name, value) => setGemmaSpectrogramBank((parameters) => parameters.map((item) => item.technical_name === name ? { ...item, current_value: value, suggested_value: value } : item))} onRemove={(name) => setGemmaSpectrogramBank((parameters) => parameters.filter((item) => item.technical_name !== name))} /></div>
            </div>
          </details>
        </div>
            </div>
          </div>
        </div>
        {sessionModalOpen ? <div className="fixed inset-0 z-[90] grid place-items-center bg-black/75 p-4" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="am-stage-sessions-title" className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-violet-400/40 bg-zinc-950 p-4 shadow-xl"><div className="mb-3 flex items-center justify-between gap-2"><h2 id="am-stage-sessions-title" className="font-mono text-sm font-semibold">Сессии AM-Stage</h2><Button size="sm" variant="ghost" onClick={() => { setSessionModalOpen(false); setPendingSessionAction(null); }}>Закрыть</Button></div>
          {pendingSessionAction ? <div className="mb-3 rounded border border-amber-400/30 bg-amber-950/20 p-3"><p className="text-sm">Есть несохранённые изменения. Сохранить их перед {pendingSessionAction.type === "open" ? "открытием другой сессии" : "созданием новой сессии"}?</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={() => void saveForPendingAction()} disabled={sessionBusy}>Сохранить и продолжить</Button><Button size="sm" variant="outline" onClick={() => pendingSessionAction.type === "open" ? void openSession(pendingSessionAction.id) : clearSessionState()}>Продолжить без сохранения</Button><Button size="sm" variant="ghost" onClick={() => setPendingSessionAction(null)}>Отмена</Button></div></div> : null}
          {sessionRows.length ? <ul className="space-y-2">{sessionRows.map((row) => <li key={row.id} className="rounded border border-white/10 p-2"><div className="flex flex-wrap items-center justify-between gap-2">{renamingSessionId === row.id ? <div className="flex min-w-0 flex-1 gap-1"><Input aria-label="Название сессии" value={sessionTitleDraft} onChange={(event) => setSessionTitleDraft(event.target.value)} /><Button size="sm" onClick={() => void renameSession(row.id)}>Сохранить имя</Button></div> : <div className="min-w-0"><p className="truncate text-sm font-medium">{row.title}{activeSession?.id === row.id ? <span className="ml-2 text-[10px] text-cyan-300">текущая{sessionDirty ? " · изменена" : ""}</span> : null}</p><p className="text-[10px] text-muted-foreground">{row.audio_name ?? "без аудио"} · {row.segment_count} точек · {row.parameter_count} параметров · обновлена {new Date(row.updated_at).toLocaleString()}</p></div>}<div className="flex flex-wrap gap-1">{renamingSessionId !== row.id ? <><Button size="sm" onClick={() => requestOpenSession(row.id)} disabled={sessionBusy}>Открыть</Button><Button size="sm" variant="outline" onClick={() => { setRenamingSessionId(row.id); setSessionTitleDraft(row.title); }}>Переименовать</Button><Button size="sm" variant="ghost" onClick={() => void deleteSession(row.id)}>Удалить</Button></> : <Button size="sm" variant="ghost" onClick={() => setRenamingSessionId(null)}>Отмена</Button>}</div></div></li>)}</ul> : <p className="rounded border border-white/10 p-4 text-sm text-muted-foreground">Сохранённых сессий пока нет.</p>}
          {sessionError ? <p role="alert" className="mt-3 text-xs text-rose-300">{sessionError}</p> : null}</section></div> : null}
        {sessionSaveChoiceOpen ? <div className="fixed inset-0 z-[95] grid place-items-center bg-black/75 p-4"><section role="dialog" aria-modal="true" aria-labelledby="am-stage-save-title" className="w-full max-w-md space-y-3 rounded-lg border border-violet-400/40 bg-zinc-950 p-4"><h2 id="am-stage-save-title" className="font-mono text-sm font-semibold">{activeSession ? "Сохранить изменения сессии" : "Новая сессия"}</h2>{!activeSession ? <label className="block text-xs">Название<Input className="mt-1" value={sessionTitleDraft} onChange={(event) => setSessionTitleDraft(event.target.value)} /></label> : <><p className="text-xs text-muted-foreground">Сохранить изменения в «{activeSession.title}» или создать отдельный снимок.</p>{sessionDirty ? <label className="block text-xs">Название нового снимка<Input className="mt-1" value={sessionTitleDraft} onChange={(event) => setSessionTitleDraft(event.target.value)} /></label> : null}</>}<div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setSessionSaveChoiceOpen(false)}>Отмена</Button>{activeSession && sessionDirty ? <Button size="sm" variant="outline" onClick={() => void saveSession(true)} disabled={sessionBusy}>Сохранить как новую</Button> : null}<Button size="sm" onClick={() => void saveSession(!activeSession)} disabled={sessionBusy}>{sessionBusy ? "Сохраняю…" : activeSession ? "Сохранить текущую" : "Создать снимок"}</Button></div>{sessionError ? <p role="alert" className="text-xs text-rose-300">{sessionError}</p> : null}</section></div> : null}
        {sessionResetConfirmOpen ? <div className="fixed inset-0 z-[95] grid place-items-center bg-black/75 p-4"><section role="alertdialog" aria-modal="true" aria-labelledby="am-stage-new-title" className="w-full max-w-md space-y-3 rounded-lg border border-amber-400/40 bg-zinc-950 p-4"><h2 id="am-stage-new-title" className="font-mono text-sm font-semibold">Начать новую сессию?</h2><p className="text-xs text-muted-foreground">Несохранённые изменения будут удалены из текущего рабочего состояния. Файлы сохранённых снимков останутся на месте.</p><div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setSessionResetConfirmOpen(false)}>Отмена</Button><Button size="sm" variant="outline" onClick={() => { void (async () => { const id = await saveSession(false); if (id) clearSessionState(); })(); }} disabled={sessionBusy}>Сохранить и начать новую</Button><Button size="sm" onClick={clearSessionState}>Начать без сохранения</Button></div>{sessionError ? <p role="alert" className="text-xs text-rose-300">{sessionError}</p> : null}</section></div> : null}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 rounded border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-300">
      <span>{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function ParameterBank({
  title,
  icon,
  bankId,
  accent,
  parameters,
  onChange,
  onRemove,
  viewMode,
  onViewModeChange,
  titleOrder,
  useDomainLayerColors = false,
  dataScope,
  allowRemove = false,
}: {
  title: string;
  icon: "clap" | "morpho" | "search";
  bankId: "clap" | "siglip2" | "text" | "qwen3" | "gemma" | "gemma-text-resolved" | "gemma-audio-awtd" | "gemma-audio-resolved" | "spec-gemma";
  accent: "cyan" | "fuchsia";
  parameters: ActiveParameter[];
  onChange: (name: string, value: number | string) => void;
  onRemove: (name: string) => void;
  viewMode: "compact" | "standard" | "expanded";
  titleOrder: "en-ru" | "ru-en";
  onViewModeChange: (mode: "compact" | "standard" | "expanded") => void;
  useDomainLayerColors?: boolean;
  dataScope?: "am-stage";
  allowRemove?: boolean;
}) {
  return (
    <details open data-am-stage-disclosure={dataScope ? `bank-${bankId}` : undefined} className={`min-w-0 rounded-lg border bg-black/30 ${dataScope ? "p-2" : "p-3"} ${accent === "cyan" ? "border-cyan-400/25" : "border-fuchsia-400/25"}`}>
      <summary className={`flex cursor-pointer list-none flex-wrap items-center justify-between ${dataScope ? "mb-1.5 gap-1.5" : "mb-2 gap-2"}`}>
        <h2 className={`flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] ${accent === "cyan" ? "text-cyan-300" : "text-fuchsia-300"}`}>
          <AMIcon name={icon} size="sm" bright />
          {title}
          <ChevronDown className="am-stage-disclosure-chevron size-3.5" />
        </h2>
        <div className="flex items-center gap-2">
          <div className="flex rounded border border-white/10 p-0.5" role="group" aria-label={`${title} view mode`}>
            {([["compact", "Compact"], ["standard", "Standard"], ["expanded", "Expanded"]] as const).map(([mode, label]) => <button key={mode} type="button" aria-pressed={viewMode === mode} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onViewModeChange(mode); }} className={`rounded px-1.5 py-1 text-[9px] ${viewMode === mode ? "bg-white/10 text-white" : "text-zinc-500 hover:text-zinc-200"}`}>{label}</button>)}
          </div>
          <Badge variant="outline">{parameters.length}</Badge>
        </div>
      </summary>
      <VirtualizedParamList
        parameters={parameters}
        className="min-h-0 flex-1"
        displayMode={viewMode === "expanded" ? "detail" : viewMode}
        titleOrder={titleOrder}
        useDomainLayerColors={useDomainLayerColors}
        dataScope={dataScope}
        allowRemove={allowRemove}
        onChange={onChange}
        onRemove={onRemove}
      />
    </details>
  );
}

function ParameterTimelineGraph({
  segments,
  textParameters,
  selectedLayers,
  duration,
  showClap,
  showSiglip,
  view,
  phantomTimeline,
  selectedPhantomWindowId,
  onSelectPhantomWindow,
}: {
  segments: Array<{ time: number; clap: ActiveParameter[]; siglip: ActiveParameter[]; gemmaAudioAwtd?: ActiveParameter[]; gemmaValues?: ActiveParameter[] }>;
  textParameters: ActiveParameter[];
  selectedLayers: string[];
  duration: number;
  showClap: boolean;
  showSiglip: boolean;
  view: "modality" | "layer";
  phantomTimeline: PhantomTimelineStageView | null;
  selectedPhantomWindowId?: string;
  onSelectPhantomWindow: (id: string) => void;
}) {
  const t = useUiText();
  const aliases = useModelAliases();
  const currentTime = useSyncExternalStore(subscribePlaybackTime, getPlaybackTimeSnapshot, getPlaybackTimeSnapshot);
  const sourceMarks = {
    clap: modelRoleGlyph(aliases, "clap"),
    siglip: modelRoleGlyph(aliases, "siglip2"),
    gemmaAudioAwtd: modelRoleGlyph(aliases, "multimodalEmbedding", "A"),
    gemmaValues: modelRoleGlyph(aliases, "multimodalEmbedding", "V"),
  };
  const lanes = useMemo(() => buildLayerTimelineLanes(segments, textParameters, duration, showClap, showSiglip).filter((lane) => lane.id === UNCLASSIFIED_TIMELINE_LAYER.id || selectedLayers.includes(lane.id)), [duration, segments, selectedLayers, showClap, showSiglip, textParameters]);
  const series = useMemo(() => {
    const candidates: GraphSeries[] = [];
    for (const source of ["clap", "siglip", "gemmaAudioAwtd", "gemmaValues"] as const) {
      if (
        (source === "clap" && !showClap) ||
        (source === "siglip" && !showSiglip) ||
        ((source === "gemmaAudioAwtd" || source === "gemmaValues") && !segments.some((segment) => segment[source]?.length))
      )
        continue;
      const names = new Set<string>();
      for (const segment of segments)
        for (const parameter of segment[source] ?? [])
          if (typeof parameter.current_value === "number")
            names.add(parameter.technical_name);
      for (const name of names) {
        const values = segments.flatMap((segment) => {
          const parameter = segment[source]?.find(
            (item) => item.technical_name === name,
          );
          if (!parameter || typeof parameter.current_value !== "number")
            return [];
          const min = parameter.min_value ?? parameter.current_value - 1;
          const max = parameter.max_value ?? parameter.current_value + 1;
          return [
            { time: segment.time, value: parameter.current_value, min, max },
          ];
        });
        const movement = values.reduce(
          (sum, point, index) =>
            index
              ? sum +
                Math.abs(point.value - values[index - 1].value) /
                  Math.max(1e-9, point.max - point.min)
              : sum,
          0,
        );
        if (values.length > 1)
          candidates.push({
            key: `${source}:${name}`,
            label: name,
            source,
            values,
            movement,
          });
      }
    }
    return candidates.sort((a, b) => b.movement - a.movement).slice(0, 24);
  }, [segments, showClap, showSiglip]);

  if (phantomTimeline) return <PhantomParameterTimeline view={phantomTimeline} selectedWindowId={selectedPhantomWindowId} onSelectWindow={onSelectPhantomWindow} />;

  if (!duration || (view === "modality" ? !series.length : !lanes.length))
    return (
      <>{phantomTimeline ? <PhantomParameterTimeline view={phantomTimeline} selectedWindowId={selectedPhantomWindowId} onSelectWindow={onSelectPhantomWindow} /> : null}<div className="mt-3 h-44 rounded border border-white/10 bg-black" aria-label={t("Пустая временная шкала параметров")} /></>
    );
  if (view === "layer") return (
    <>{phantomTimeline ? <PhantomParameterTimeline view={phantomTimeline} selectedWindowId={selectedPhantomWindowId} onSelectWindow={onSelectPhantomWindow} /> : null}
    <div className="mt-3 space-y-2 rounded border border-white/10 bg-black p-2">
      {lanes.map((lane) => (
        <section key={lane.id} className="rounded border border-white/10 bg-zinc-950/70 p-2">
          <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
            <span className="font-medium" style={{ color: lane.color }}>{lane.label}</span>
            <span className="text-zinc-500">{lane.series.length}{lane.totalSeries > lane.series.length ? ` / ${lane.totalSeries} series` : " series"}</span>
          </div>
          <svg viewBox="0 0 1000 72" className="h-16 w-full" role="img" aria-label={`${lane.label} timeline`}>
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => <line key={ratio} x1={ratio * 1000} x2={ratio * 1000} y1="0" y2="72" stroke="#27272a" strokeWidth="1" />)}
            {lane.series.map((item) => {
              const points = item.values.map((point) => {
                const normalized = Math.max(0, Math.min(1, (point.value - point.min) / Math.max(1e-9, point.max - point.min)));
                return `${(point.time / duration) * 1000},${66 - normalized * 58}`;
              }).join(" ");
              const opacity = item.source === "text" ? 0.55 : item.source === "clap" ? 0.9 : 0.7;
              const y = 66 - Math.max(0, Math.min(1, (item.values[0].value - item.values[0].min) / Math.max(1e-9, item.values[0].max - item.values[0].min))) * 58;
              return <g key={item.key}><polyline points={points} fill="none" stroke={lane.color} strokeWidth="1.6" opacity={opacity} />{item.values.length === 1 ? <circle cx={(item.values[0].time / duration) * 1000} cy={y} r="2.5" fill={lane.color} /> : null}</g>;
            })}
            <line x1={(currentTime / duration) * 1000} x2={(currentTime / duration) * 1000} y1="0" y2="72" stroke="white" strokeWidth="1.5" />
          </svg>
          <div className="flex max-h-8 flex-wrap gap-x-2 overflow-auto text-[8px] text-zinc-500">{lane.series.map((item) => <span key={item.key}><b className="text-zinc-300">{sourceMarks[item.source] ?? "T"}</b> · {item.label}</span>)}</div>
        </section>
      ))}
    </div></>
  );
  return (
    <>{phantomTimeline ? <PhantomParameterTimeline view={phantomTimeline} selectedWindowId={selectedPhantomWindowId} onSelectWindow={onSelectPhantomWindow} /> : null}
    <div className="mt-3 rounded border border-white/10 bg-black p-2">
      <svg
        viewBox="0 0 1000 220"
        className="h-52 w-full"
        role="img"
        aria-label="График параметров во времени"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
          <line
            key={ratio}
            x1={ratio * 1000}
            x2={ratio * 1000}
            y1="0"
            y2="220"
            stroke="#27272a"
            strokeWidth="1"
          />
        ))}
        {series.map((item, index) => {
          const points = item.values
            .map((point) => {
              const normalized = Math.max(
                0,
                Math.min(
                  1,
                  (point.value - point.min) /
                    Math.max(1e-9, point.max - point.min),
                ),
              );
              return `${(point.time / duration) * 1000},${210 - normalized * 190}`;
            })
            .join(" ");
          return (
            <polyline
              key={item.key}
              points={points}
              fill="none"
              stroke={COLORS[index % COLORS.length]}
              strokeWidth="2"
              opacity={item.source === "clap" ? 0.9 : 0.65}
            />
          );
        })}
        <line
          x1={(currentTime / duration) * 1000}
          x2={(currentTime / duration) * 1000}
          y1="0"
          y2="220"
          stroke="white"
          strokeWidth="2"
        />
      </svg>
      <div className="mt-2 flex max-h-20 flex-wrap gap-x-3 gap-y-1 overflow-auto text-[9px] text-zinc-400">
        {series.map((item, index) => (
          <span key={item.key} className="flex items-center gap-1">
            <i
              className="inline-block size-2 rounded-full"
              style={{ backgroundColor: COLORS[index % COLORS.length] }}
            />
            {sourceMarks[item.source as keyof typeof sourceMarks] ?? "T"} · {item.label}
          </span>
        ))}
      </div>
    </div></>
  );
}

function PhantomParameterTimeline({ view, selectedWindowId, onSelectWindow }: { view: PhantomTimelineStageView; selectedWindowId?: string; onSelectWindow: (id: string) => void }) {
  const series = useMemo(() => {
    const sources = [{ key: "qwen" as const, label: "Qwen text", color: "#22d3ee" }, { key: "gemmaText" as const, label: "EmbeddingGemma text", color: "#c084fc" }];
    return sources.flatMap((source) => {
      const names = new Set(view.windows.flatMap((window) => window[source.key].flatMap((raw) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
        const row = raw as Record<string, unknown>;
        return typeof row.technical_name === "string" && typeof (row.current_value ?? row.selected_value ?? row.suggested_value) === "number" ? [row.technical_name] : [];
      })));
      return [...names].map((name) => {
        const values = view.windows.flatMap((window) => {
          const row = window[source.key].find((item) => item && typeof item === "object" && !Array.isArray(item) && (item as Record<string, unknown>).technical_name === name) as Record<string, unknown> | undefined;
          const value = row?.current_value ?? row?.selected_value ?? row?.suggested_value;
          if (typeof value !== "number" || !Number.isFinite(value)) return [];
          return [{ time: (window.startSeconds + window.endSeconds) / 2, value, min: typeof row?.min_value === "number" ? row.min_value : value - 1, max: typeof row?.max_value === "number" ? row.max_value : value + 1 }];
        });
        const movement = values.reduce((total, point, index) => index ? total + Math.abs(point.value - values[index - 1]!.value) / Math.max(1e-9, point.max - point.min) : total, 0);
        return { key: `${source.key}:${name}`, label: name, source: source.label, color: source.color, values, movement };
      }).filter((item) => item.values.length > 0).sort((a, b) => b.movement - a.movement).slice(0, 12);
    });
  }, [view]);
  return <section className="mt-3 rounded border border-violet-400/30 bg-black p-2" aria-label="Phantom parameter timeline" data-am-stage-phantom-parameter-timeline>
    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px]"><strong className="font-mono uppercase tracking-wider text-violet-200">Phantom parameter timeline · {view.durationSeconds.toFixed(2)} s</strong><span className="flex gap-2 text-[9px]"><span className="text-cyan-300">● Qwen text</span><span className="text-violet-300">● EmbeddingGemma text</span></span></div>
    <svg viewBox="0 0 1000 190" className="h-44 w-full" role="img" aria-label="Параметры фантомного запуска по временным окнам">
      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => <line key={ratio} x1={ratio * 1000} x2={ratio * 1000} y1="0" y2="160" stroke="#27272a" strokeWidth="1" />)}
      {view.windows.map((window) => { const x = window.startNormalized * 1000; const width = Math.max(3, (window.endNormalized - window.startNormalized) * 1000); return <g key={window.id} onClick={() => onSelectWindow(window.id)} className="cursor-pointer"><rect x={x} y="0" width={width} height="160" fill={window.id === selectedWindowId ? "#8b5cf6" : "#ffffff"} opacity={window.id === selectedWindowId ? 0.12 : 0.025} /><title>{window.id} · {window.startSeconds.toFixed(2)}–{window.endSeconds.toFixed(2)}s · Qwen {window.qwen.length} · EmbeddingGemma {window.gemmaText.length}</title></g>; })}
      {series.map((item) => { const points = item.values.map((point) => { const normalized = Math.max(0, Math.min(1, (point.value - point.min) / Math.max(1e-9, point.max - point.min))); return `${(point.time / view.durationSeconds) * 1000},${150 - normalized * 138}`; }).join(" "); return <g key={item.key}><title>{item.source} · {item.label}</title><polyline points={points} fill="none" stroke={item.color} strokeWidth="1.5" opacity="0.7" />{item.values.map((point, index) => { const normalized = Math.max(0, Math.min(1, (point.value - point.min) / Math.max(1e-9, point.max - point.min))); return <circle key={`${item.key}-${index}`} cx={(point.time / view.durationSeconds) * 1000} cy={150 - normalized * 138} r="2.5" fill={item.color} />; })}</g>; })}
      {view.windows.map((window) => <text key={`label-${window.id}`} x={((window.startSeconds + window.endSeconds) / 2 / view.durationSeconds) * 1000} y="178" fill="#a1a1aa" textAnchor="middle" fontSize="10">{window.index}</text>)}
    </svg>
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-muted-foreground"><span>{view.windows.length} окон · Qwen {view.windows.reduce((sum, item) => sum + item.qwen.length, 0)} строк · EmbeddingGemma {view.windows.reduce((sum, item) => sum + item.gemmaText.length, 0)} строк</span>{series.slice(0, 6).map((item) => <span key={item.key} style={{ color: item.color }}>● {item.label}</span>)}</div>
  </section>;
}

function PlaybackTimeText() {
  const currentTime = useSyncExternalStore(subscribePlaybackTime, getPlaybackTimeSnapshot, getPlaybackTimeSnapshot);
  return <>{formatTime(currentTime)}</>;
}
