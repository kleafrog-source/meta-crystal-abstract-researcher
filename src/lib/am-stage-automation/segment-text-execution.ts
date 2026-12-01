import { createHash } from "node:crypto";
import { NodeOutcomeUnknownError, NodeRequestError, withNodeRetries } from "./node-retry";
import { selectAm2AudioDescriptionSegments, selectTextLlmSegments, type SegmentWindow } from "./segment-sampling";

export const SEGMENT_TEXT_PROVIDER_TIMEOUT_MS = 180_000;

export interface SegmentTextCheckpoint {
  [key: string]: unknown;
  schema: "automation_node_checkpoint_v1";
  nodeKey: string;
  segmentId: string;
  inputFingerprint: string;
  status: "retrying" | "succeeded" | "failed" | "stopped" | "outcome_unknown";
  attemptsUsed: number;
  elapsedMs: number;
  lastError?: string | null;
  waitMs?: number | null;
  requestDiagnostics: { nodeId: string; inputArtifactId: string | null; promptRouteVersion: string; payloadSha256: string; payloadBytes: number; inputCharacters: number; estimatedInputTokens: number; tokenEstimateMethod: "characters-divided-by-four"; outputTokenBudget: number; segmentStartSeconds: number; segmentEndSeconds: number; chunkId: string; chunkIndex: number; chunkCount: number; credentialsPersisted: false };
  result?: unknown;
}

export async function executeSegmentTextNodes<T extends SegmentWindow, R>(options: {
  actionId: string;
  segments: readonly T[];
  sampleLimit: number;
  samplingPolicy?: "text-llm" | "am2-audio-description";
  priorCheckpoints: readonly Record<string, unknown>[];
  inputArtifactId: string | null;
  promptRouteVersion: string;
  payloadFor: (segment: T) => unknown;
  payloadChunksFor?: (segment: T) => Array<{ id: string; payload: unknown }>;
  combineChunkResults?: (segment: T, results: R[]) => R;
  outputTokenBudget?: number;
  retryMode?: "repeatable" | "at_most_once" | "transient_http_once";
  request: (segment: T, payload: unknown, signal: AbortSignal) => Promise<R>;
  signal: AbortSignal;
  persist: (checkpoint: SegmentTextCheckpoint) => Promise<void>;
  progress: (event: Record<string, unknown>) => Promise<void>;
}): Promise<{ limit: number; selected: T[]; skipped: T[]; results: Array<{ id: string; startSeconds: number; endSeconds: number; status: "succeeded" | "not_selected"; result?: R }> }> {
  const selection = options.samplingPolicy === "am2-audio-description"
    ? selectAm2AudioDescriptionSegments(options.segments, options.sampleLimit)
    : selectTextLlmSegments(options.segments, options.sampleLimit);
  const results: Array<{ id: string; startSeconds: number; endSeconds: number; status: "succeeded" | "not_selected"; result?: R }> = selection.skipped.map((segment) => ({ id: segment.id, startSeconds: segment.startSeconds, endSeconds: segment.endSeconds, status: "not_selected" }));
  for (let index = 0; index < selection.selected.length; index += 1) {
    const segment = selection.selected[index];
    if (options.signal.aborted) throw new DOMException("Automation stopped", "AbortError");
    const chunks = options.payloadChunksFor?.(segment) ?? [{ id: "whole", payload: options.payloadFor(segment) }];
    if (!chunks.length || chunks.some((chunk) => !chunk.id)) throw new Error(`Node ${segment.id} produced no valid request chunks.`);
    const chunkResults: R[] = [];
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
    const chunk = chunks[chunkIndex]!;
    const nodeKey = chunks.length === 1 ? `${options.actionId}:${segment.id}` : `${options.actionId}:${segment.id}:${chunk.id}`;
    const payload = chunk.payload;
    const serialized = JSON.stringify(payload);
    const inputFingerprint = createHash("sha256").update(JSON.stringify({ actionId: options.actionId, chunkId: chunk.id, payload, promptRouteVersion: options.promptRouteVersion })).digest("hex");
    const requestDiagnostics = { nodeId: segment.id, segmentId: segment.id, segmentStartSeconds: segment.startSeconds, segmentEndSeconds: segment.endSeconds, chunkId: chunk.id, chunkIndex: chunkIndex + 1, chunkCount: chunks.length, inputArtifactId: options.inputArtifactId, promptRouteVersion: options.promptRouteVersion, payloadSha256: createHash("sha256").update(serialized).digest("hex"), payloadBytes: Buffer.byteLength(serialized, "utf8"), inputCharacters: serialized.length, estimatedInputTokens: Math.ceil(serialized.length / 4), tokenEstimateMethod: "characters-divided-by-four" as const, outputTokenBudget: options.outputTokenBudget ?? 1024, credentialsPersisted: false as const };
    const saved = options.priorCheckpoints.filter((item) => item.nodeKey === nodeKey && item.inputFingerprint === inputFingerprint && item.status === "succeeded").slice(-1)[0];
    if (saved) {
      chunkResults.push(saved.result as R);
      await options.progress({ phase: options.actionId, nodeId: segment.id, chunkId: chunk.id, chunkIndex: chunkIndex + 1, chunkCount: chunks.length, current: index + 1, total: selection.selected.length, reusedCheckpoint: true });
      continue;
    }
    const previous = options.priorCheckpoints.filter((item) => item.nodeKey === nodeKey && item.inputFingerprint === inputFingerprint).slice(-1)[0];
    if (options.retryMode === "at_most_once" && Number(previous?.attemptsUsed ?? 0) > 0) {
      throw new NodeOutcomeUnknownError(`Request for ${segment.id}/${chunk.id} already started; this run will not replay it. Start a new explicit Run for a new provider request.`);
    }
    const priorErrorText = String(previous?.lastError ?? "");
    const priorHttpStatus = /returned HTTP\s+(\d{3})/iu.exec(priorErrorText)?.[1];
    const priorHttpCode = priorHttpStatus ? Number(priorHttpStatus) : undefined;
    const priorTransientHttpFailure = Boolean(priorHttpCode && (priorHttpCode === 408 || priorHttpCode === 425 || priorHttpCode === 429 || priorHttpCode >= 500));
    if (options.retryMode === "transient_http_once" && Number(previous?.attemptsUsed ?? 0) > 0 && !priorTransientHttpFailure) {
      throw new NodeOutcomeUnknownError(`Request for ${segment.id}/${chunk.id} has no confirmed transient HTTP response; replay is blocked.`);
    }
    const attemptLimit = options.retryMode === "at_most_once" ? 1 : options.retryMode === "transient_http_once" ? 2 : 4;
    const attemptLabel = options.retryMode === "at_most_once" ? 1 : options.retryMode === "transient_http_once" ? 2 : 4;
    let attemptsUsed = Math.max(0, Number(previous?.attemptsUsed ?? 0));
    let cycleAttemptsUsed = Math.max(0, Number(previous?.cycleAttemptsUsed ?? attemptsUsed));
    const totalAttemptsBeforeCycle = Math.max(0, attemptsUsed - cycleAttemptsUsed);
    const elapsedMs = Math.max(0, Number(previous?.elapsedMs ?? 0));
    let cycleElapsedMs = Math.max(0, Number(previous?.cycleElapsedMs ?? elapsedMs));
    const totalElapsedBeforeCycle = Math.max(0, elapsedMs - cycleElapsedMs);
    const retryErrors = Array.isArray(previous?.retryErrors) ? [...previous.retryErrors] : [];
    if (cycleAttemptsUsed >= attemptLimit || cycleElapsedMs >= 180_000) throw new NodeRequestError(`Node ${segment.id} exhausted its persisted retry budget (cycle ${String(previous?.currentRetryCycle ?? 1)}: ${cycleAttemptsUsed}/${attemptLimit} attempts). Continue reuses saved nodes; choose the explicit retry action to open a new finite cycle.`, undefined, undefined, "invalid");
    const nodeStartedAt = Date.now();
    let latestAttempt = attemptsUsed;
    const persist = (patch: Partial<SegmentTextCheckpoint>) => {
      const cycleElapsedNow = cycleElapsedMs + Date.now() - nodeStartedAt;
      return options.persist({
        ...previous,
        schema: "automation_node_checkpoint_v1", nodeKey, segmentId: segment.id, inputFingerprint, requestDiagnostics,
        status: "retrying", attemptsUsed, cycleAttemptsUsed, ...patch,
        elapsedMs: totalElapsedBeforeCycle + cycleElapsedNow,
        cycleElapsedMs: cycleElapsedNow,
      });
    };
    await options.progress({ phase: options.actionId, nodeId: segment.id, chunkId: chunk.id, chunkIndex: chunkIndex + 1, chunkCount: chunks.length, current: index + 1, total: selection.selected.length, attempt: cycleAttemptsUsed + 1, totalAttempts: attemptsUsed + 1, retryLimit: attemptLabel, retryCycle: previous?.currentRetryCycle ?? 1 });
    try {
      const result = await withNodeRetries((signal) => options.request(segment, payload, signal), {
        signal: options.signal, maxAttempts: attemptLimit, retryMode: options.retryMode, initialAttempts: cycleAttemptsUsed, initialElapsedMs: cycleElapsedMs,
        maxElapsedMs: 180_000, perAttemptTimeoutMs: SEGMENT_TEXT_PROVIDER_TIMEOUT_MS,
        onAttempt: async (attempt) => { cycleAttemptsUsed = attempt; latestAttempt = totalAttemptsBeforeCycle + attempt; attemptsUsed = latestAttempt; await persist({ status: "retrying", attemptsUsed, cycleAttemptsUsed: attempt }); await options.progress({ phase: options.actionId, nodeId: segment.id, chunkId: chunk.id, chunkIndex: chunkIndex + 1, chunkCount: chunks.length, current: index + 1, total: selection.selected.length, attempt, totalAttempts: latestAttempt, retryLimit: attemptLabel, retryCycle: previous?.currentRetryCycle ?? 1 }); },
        onRetry: async ({ nextAttempt, waitMs, message, error }) => {
          const errorDetails = error instanceof NodeRequestError ? error.diagnostics : undefined;
          retryErrors.push({ attempt: nextAttempt - 1, message, ...(errorDetails ? { details: errorDetails } : {}) });
          const cycleUsed = nextAttempt - 1;
          const totalUsed = totalAttemptsBeforeCycle + cycleUsed;
          attemptsUsed = totalUsed;
          cycleAttemptsUsed = cycleUsed;
          await persist({ status: "retrying", attemptsUsed: totalUsed, cycleAttemptsUsed: cycleUsed, lastError: message, ...(errorDetails ? { lastErrorDetails: errorDetails } : {}), retryErrors, waitMs });
          await options.progress({ phase: "retry_wait", actionId: options.actionId, nodeId: segment.id, chunkId: chunk.id, chunkIndex: chunkIndex + 1, chunkCount: chunks.length, current: index + 1, total: selection.selected.length, attempt: nextAttempt, totalAttempts: totalUsed, retryLimit: attemptLabel, retryCycle: previous?.currentRetryCycle ?? 1, waitMs, lastError: message });
        },
      });
      await persist({ status: "succeeded", attemptsUsed: latestAttempt, result, lastError: null, retryErrors, waitMs: null });
      chunkResults.push(result);
    } catch (error) {
      const outcomeUnknown = error instanceof NodeOutcomeUnknownError;
      await persist({ status: options.signal.aborted ? "stopped" : outcomeUnknown ? "outcome_unknown" : "failed", attemptsUsed: latestAttempt, lastError: error instanceof Error ? error.message : String(error), retryErrors, ...(error instanceof NodeRequestError && error.diagnostics ? { lastErrorDetails: error.diagnostics } : {}) });
      throw error;
    }
    }
    const combined = options.combineChunkResults ? options.combineChunkResults(segment, chunkResults) : chunkResults[0];
    results.push({ id: segment.id, startSeconds: segment.startSeconds, endSeconds: segment.endSeconds, status: "succeeded", result: combined });
  }
  results.sort((a, b) => options.segments.findIndex((item) => item.id === a.id) - options.segments.findIndex((item) => item.id === b.id));
  return { limit: selection.limit, selected: selection.selected, skipped: selection.skipped, results };
}
