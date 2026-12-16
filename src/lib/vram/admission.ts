/**
 * Admission policy for GPU work.
 *
 * The policy is intentionally conservative on the RX 570 (8 GB): unknown or
 * stale telemetry never counts as free memory, and a model is unloaded only
 * when its adapter documents an unload path and the scheduler holds the lease.
 */

import { unloadableHolders } from "./holders";
import { isTelemetryUsable } from "./telemetry";
import type { AdmissionDecision, AdmissionRequest, VramHolder } from "./types";

function describeHolders(holders: VramHolder[]): string {
  const visible = holders
    .filter((holder) => holder.usedBytes !== null || holder.kind !== "unknown")
    .slice(0, 6)
    .map((holder) => {
      const size = holder.usedBytes === null ? "size unknown" : `${Math.round(holder.usedBytes / 1024 ** 2)} MiB`;
      return `${holder.label}${holder.model ? ` [${holder.model}]` : ""}: ${size}`;
    });
  return visible.length ? visible.join("; ") : "no identifiable holders";
}

export function decideAdmission(request: AdmissionRequest): AdmissionDecision {
  if (request.mode === "off") {
    return { kind: "admit", reason: "VRAM scheduler is disabled.", headroomBytes: null, warnings: [] };
  }

  const { telemetry, estimate, reserveBytes } = request;

  if (!isTelemetryUsable(telemetry)) {
    const reason = `GPU memory telemetry is ${telemetry.freshness}/${telemetry.confidence}; capacity is unknown, not free.`;
    if (request.mode === "observe") return { kind: "admit", reason, headroomBytes: null, warnings: [reason] };
    return { kind: "reject", reason, headroomBytes: null, holders: request.holders };
  }

  const usedBytes = telemetry.usedBytes as number;
  const freeBytes = telemetry.freeBytes
    ?? (telemetry.totalBytes !== null ? Math.max(0, telemetry.totalBytes - usedBytes) : null);

  if (freeBytes === null) {
    const reason = "Free GPU memory cannot be derived from the current telemetry.";
    if (request.mode === "observe") return { kind: "admit", reason, headroomBytes: null, warnings: [reason] };
    return { kind: "reject", reason, headroomBytes: null, holders: request.holders };
  }

  const headroomBytes = freeBytes - reserveBytes;
  const needed = estimate.bytes;
  const estimateNote = estimate.basis === "measured-peak"
    ? ""
    : ` (estimate basis: ${estimate.basis})`;

  if (headroomBytes >= needed) {
    return {
      kind: "admit",
      reason: `Headroom ${Math.round(headroomBytes / 1024 ** 2)} MiB covers the ${Math.round(needed / 1024 ** 2)} MiB peak estimate${estimateNote}.`,
      headroomBytes,
      warnings: [],
    };
  }

  const shortfall = needed - headroomBytes;
  const shortfallNote = `Need ${Math.round(needed / 1024 ** 2)} MiB, headroom ${Math.round(headroomBytes / 1024 ** 2)} MiB (short by ${Math.round(shortfall / 1024 ** 2)} MiB).`;

  if (request.mode === "observe") {
    return {
      kind: "admit",
      reason: `Observe-only: ${shortfallNote} Would wait or reject in enforce mode.`,
      headroomBytes,
      warnings: [shortfallNote],
    };
  }

  const busy = request.holders.filter((holder) => holder.activity === "active");
  if (busy.length > 0) {
    return {
      kind: "wait",
      reason: `${shortfallNote} An active request holds GPU memory: ${describeHolders(busy)}.`,
      retryAfterMs: 3_000,
      headroomBytes,
      holders: request.holders,
    };
  }

  const releasable = unloadableHolders(request.holders);
  if (releasable.length > 0) {
    if (request.canUnloadNow) {
      return {
        kind: "unload",
        reason: `${shortfallNote} Unloading idle models before retrying: ${describeHolders(releasable)}.`,
        headroomBytes,
        holders: request.holders,
      };
    }
    return {
      kind: "wait",
      reason: `${shortfallNote} The scheduler does not hold the lease yet, so it may not unload: ${describeHolders(releasable)}.`,
      retryAfterMs: 1_000,
      headroomBytes,
      holders: request.holders,
    };
  }

  return {
    kind: "reject",
    reason: `${shortfallNote} Holders: ${describeHolders(request.holders)}. Nothing can be unloaded safely: all holders are pinned.`,
    headroomBytes,
    holders: request.holders,
  };
}
