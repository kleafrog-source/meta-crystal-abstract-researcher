/**
 * Shared contracts for the VRAM scheduler (TASK 4).
 *
 * All byte counts are bytes. A value that could not be observed stays `null`;
 * the admission layer never treats `null` or stale data as free memory.
 */

export type VramMode = "off" | "observe" | "enforce";

export type TelemetrySourceId = "libre-hardware-monitor" | "windows-gpu-counters" | "none";

/** `measured` = read from a sensor, `derived` = computed from other readings, `unknown` = not observed. */
export type TelemetryConfidence = "measured" | "derived" | "unknown";

export type TelemetryFreshness = "fresh" | "stale" | "unknown";

export interface VramTelemetry {
  source: TelemetrySourceId;
  confidence: TelemetryConfidence;
  freshness: TelemetryFreshness;
  /** Epoch ms when the reader sampled the source. */
  observedAt: number;
  /** Age after which a sample must be considered stale by consumers. */
  staleAfterMs: number;
  totalBytes: number | null;
  usedBytes: number | null;
  /** Only set when both total and used are known. */
  freeBytes: number | null;
  dedicatedUsedBytes: number | null;
  sharedUsedBytes: number | null;
  notes: string[];
}

export type HolderKind = "ollama" | "llama-server" | "python" | "desktop" | "unknown";

export type HolderActivity = "idle" | "active" | "unknown";

export interface VramHolder {
  id: string;
  kind: HolderKind;
  label: string;
  model: string | null;
  pid: number | null;
  usedBytes: number | null;
  usedBytesSource: "process-local-usage" | "ollama-size-vram" | "unknown";
  activity: HolderActivity;
  /** True only when a documented, verified unload path exists for this holder. */
  unloadable: boolean;
  pinnedReason: string | null;
}

export interface VramEstimate {
  bytes: number;
  basis: "configured-default" | "measured-peak" | "unknown";
}

export interface AdmissionRequest {
  mode: VramMode;
  telemetry: VramTelemetry;
  holders: VramHolder[];
  estimate: VramEstimate;
  reserveBytes: number;
  /** Holder string of the lease currently owned by this process, if any. */
  activeLeaseHolder: string | null;
  /**
   * True only when this process owns the VRAM lease, which is the precondition
   * for unloading. Before a run starts the lease is not held yet, so admission
   * may only wait or reject there.
   */
  canUnloadNow: boolean;
}

export type AdmissionDecision =
  | { kind: "admit"; reason: string; headroomBytes: number | null; warnings: string[] }
  | { kind: "wait"; reason: string; retryAfterMs: number; headroomBytes: number | null; holders: VramHolder[] }
  | { kind: "unload"; reason: string; headroomBytes: number | null; holders: VramHolder[] }
  | { kind: "reject"; reason: string; headroomBytes: number | null; holders: VramHolder[] };

export interface VramLeaseRecord {
  fencingToken: number;
  ownerInstanceId: string;
  pid: number;
  runId: string | null;
  requestId: string;
  holder: string;
  acquiredAt: number;
  heartbeatAt: number;
  expiresAt: number;
}
