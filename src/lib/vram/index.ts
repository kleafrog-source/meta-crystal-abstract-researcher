/**
 * VRAM scheduler facade.
 *
 * Observe-only by default: `MMSS_VRAM_SCHEDULER=enforce` is required before any
 * admission decision can block a run. This module never stops a server, never
 * changes model selection, and never unloads a model on its own.
 */

import { randomUUID } from "node:crypto";

import { decideAdmission } from "./admission";
import { listVramHolders } from "./holders";
import { acquireVramLease, heartbeatVramLease, readVramLease, recoverStaleVramLease, releaseVramLease } from "./lease";
import { probeVramTelemetry } from "./telemetry";
import type { AdmissionDecision, VramEstimate, VramHolder, VramLeaseRecord, VramMode, VramTelemetry } from "./types";

const runtime = globalThis as typeof globalThis & {
  __vramSchedulerInstanceId?: string;
  __vramSchedulerLeaseToken?: number;
};

const INSTANCE = runtime.__vramSchedulerInstanceId
  ?? (runtime.__vramSchedulerInstanceId = `${process.pid}:${randomUUID()}`);

const MIB = 1024 ** 2;

export function vramSchedulerInstanceId(): string {
  return INSTANCE;
}

export function vramMode(): VramMode {
  const raw = (process.env.MMSS_VRAM_SCHEDULER ?? "observe").trim().toLowerCase();
  if (raw === "off" || raw === "enforce" || raw === "observe") return raw;
  return "observe";
}

export function vramReserveBytes(): number {
  const configured = Number(process.env.MMSS_VRAM_RESERVE_MB ?? "");
  return (Number.isFinite(configured) && configured > 0 ? configured : 1024) * MIB;
}

export function vramEstimate(): VramEstimate {
  const configured = Number(process.env.MMSS_VRAM_ESTIMATE_MB ?? "");
  const mb = Number.isFinite(configured) && configured > 0 ? configured : 2048;
  return { bytes: mb * MIB, basis: "configured-default" };
}

export interface VramStatus {
  mode: VramMode;
  instanceId: string;
  telemetry: VramTelemetry;
  holders: VramHolder[];
  holderNotes: string[];
  lease: VramLeaseRecord | null;
  estimate: VramEstimate;
  reserveBytes: number;
  admission: AdmissionDecision;
}

/** Read-only snapshot for the UI. Never unloads or starts anything. */
export async function getVramStatus(): Promise<VramStatus> {
  const [telemetry, snapshot, lease] = await Promise.all([
    probeVramTelemetry(),
    listVramHolders(),
    readVramLease(),
  ]);
  const mode = vramMode();
  const admission = decideAdmission({
    mode,
    telemetry,
    holders: snapshot.holders,
    estimate: vramEstimate(),
    reserveBytes: vramReserveBytes(),
    activeLeaseHolder: lease?.ownerInstanceId === INSTANCE ? lease.holder : null,
    canUnloadNow: ownsLease(lease),
  });
  return {
    mode,
    instanceId: INSTANCE,
    telemetry,
    holders: snapshot.holders,
    holderNotes: snapshot.notes,
    lease,
    estimate: vramEstimate(),
    reserveBytes: vramReserveBytes(),
    admission,
  };
}

function ownsLease(lease: VramLeaseRecord | null): boolean {
  const token = runtime.__vramSchedulerLeaseToken;
  return token !== undefined && lease?.ownerInstanceId === INSTANCE && lease.fencingToken === token;
}

export interface StartAdmission {
  decision: AdmissionDecision;
  telemetry: VramTelemetry;
  holders: VramHolder[];
}

/** Evaluate whether an Automation Run may start. Pure read: no lease, no unload. */
export async function evaluateStartAdmission(): Promise<StartAdmission> {
  const [telemetry, snapshot, lease] = await Promise.all([
    probeVramTelemetry(),
    listVramHolders(),
    readVramLease(),
  ]);
  const decision = decideAdmission({
    mode: vramMode(),
    telemetry,
    holders: snapshot.holders,
    estimate: vramEstimate(),
    reserveBytes: vramReserveBytes(),
    activeLeaseHolder: lease?.ownerInstanceId === INSTANCE ? lease.holder : null,
    canUnloadNow: ownsLease(lease),
  });
  return { decision, telemetry, holders: snapshot.holders };
}

/**
 * Take the cross-process lease for a run. Call only while holding the
 * Automation executor lock: the fixed order is executor lock -> VRAM lease.
 */
export async function acquireRunVramLease(runId: string, requestId: string): Promise<{ acquired: boolean; reason: string }> {
  await recoverStaleVramLease();
  const result = await acquireVramLease({
    ownerInstanceId: INSTANCE,
    runId,
    requestId,
    holder: `automation-run:${runId}`,
  });
  if (!result.acquired) return { acquired: false, reason: result.reason };
  runtime.__vramSchedulerLeaseToken = result.record.fencingToken;
  return { acquired: true, reason: result.recoveredStale ? "Recovered a stale lease." : "Lease acquired." };
}

/** Release this process's lease, if it still owns it. Safe to call repeatedly. */
export async function releaseRunVramLease(): Promise<boolean> {
  const token = runtime.__vramSchedulerLeaseToken;
  if (token === undefined) return false;
  const released = await releaseVramLease(token);
  if (released) delete runtime.__vramSchedulerLeaseToken;
  return released;
}

/** Extend the lease this process owns. Returns false when the lease was lost. */
export async function heartbeatRunVramLease(): Promise<boolean> {
  const token = runtime.__vramSchedulerLeaseToken;
  if (token === undefined) return false;
  return heartbeatVramLease(token);
}
