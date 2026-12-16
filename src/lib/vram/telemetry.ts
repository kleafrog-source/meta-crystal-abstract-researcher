/**
 * GPU memory telemetry with an explicit source, timestamp, unit, and confidence.
 *
 * Primary source: LibreHardwareMonitor's web endpoint (`/data.json`), which
 * re-samples the hardware on each request. Fallback: Windows performance
 * counters. If neither answers, the result is `unknown` — never `free`.
 */

import type { VramTelemetry } from "./types";

const LHM_URL = (process.env.MMSS_LHM_URL ?? "http://127.0.0.1:8085/data.json").trim();
const LHM_TIMEOUT_MS = 2_500;
const STALE_AFTER_MS = 15_000;

interface LhmNode {
  Text?: string;
  SensorId?: string;
  Value?: string;
  HardwareId?: string;
  Children?: LhmNode[];
}

function findGpuNode(node: LhmNode): LhmNode | null {
  if (node.HardwareId && /^\/gpu-[a-z]+\/\d+$/u.test(node.HardwareId)) return node;
  for (const child of node.Children ?? []) {
    const found = findGpuNode(child);
    if (found) return found;
  }
  return null;
}

function collectSensors(node: LhmNode, out: Map<string, string>): void {
  if (node.SensorId) out.set(node.SensorId, node.Value ?? "");
  for (const child of node.Children ?? []) collectSensors(child, out);
}

/**
 * LibreHardwareMonitor labels its GPU memory sensors "MB" but reports
 * mebibytes (1 MiB = 1048576 bytes), matching `GPU Memory Total` of 8192 for
 * the 8 GB RX 570. The conversion is therefore binary, not decimal.
 */
export function parseLhmMemoryBytes(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?\d+(?:[.,]\d+)?)\s*([KMG])?B?$/iu.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1].replace(",", "."));
  if (!Number.isFinite(amount)) return null;
  const unit = (match[2] ?? "M").toUpperCase();
  const factor = unit === "K" ? 1024 : unit === "G" ? 1024 ** 3 : 1024 ** 2;
  return Math.round(amount * factor);
}

function sensorValue(sensors: Map<string, string>, suffix: string): number | null {
  for (const [id, value] of sensors) {
    if (id.endsWith(suffix)) return parseLhmMemoryBytes(value);
  }
  return null;
}

function unknownTelemetry(notes: string[]): VramTelemetry {
  return {
    source: "none",
    confidence: "unknown",
    freshness: "unknown",
    observedAt: Date.now(),
    staleAfterMs: STALE_AFTER_MS,
    totalBytes: null,
    usedBytes: null,
    freeBytes: null,
    dedicatedUsedBytes: null,
    sharedUsedBytes: null,
    notes,
  };
}

async function probeLibreHardwareMonitor(): Promise<VramTelemetry | null> {
  let payload: LhmNode;
  try {
    const response = await fetch(LHM_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(LHM_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    payload = (await response.json()) as LhmNode;
  } catch {
    return null;
  }
  const gpu = findGpuNode(payload);
  if (!gpu) return null;
  const sensors = new Map<string, string>();
  collectSensors(gpu, sensors);
  const totalBytes = sensorValue(sensors, "/smalldata/2");
  const usedBytes = sensorValue(sensors, "/smalldata/0");
  const reportedFree = sensorValue(sensors, "/smalldata/1");
  const dedicatedUsedBytes = sensorValue(sensors, "/smalldata/3");
  const sharedUsedBytes = sensorValue(sensors, "/smalldata/6");
  if (totalBytes === null && usedBytes === null) return null;
  const notes = [
    "LibreHardwareMonitor reports GPU memory in MiB although the UI label says MB.",
  ];
  if (totalBytes !== null && usedBytes !== null && reportedFree !== null) {
    // LHM derives "free" as total minus used; it does not model driver or
    // desktop reservation. Recorded only for comparison, not for admission.
    const derived = totalBytes - usedBytes;
    if (Math.abs(derived - reportedFree) > 64 * 1024 ** 2) {
      notes.push("Reported free memory disagrees with total minus used.");
    }
  }
  return {
    source: "libre-hardware-monitor",
    confidence: "measured",
    freshness: "fresh",
    observedAt: Date.now(),
    staleAfterMs: STALE_AFTER_MS,
    totalBytes,
    usedBytes,
    freeBytes: totalBytes !== null && usedBytes !== null ? Math.max(0, totalBytes - usedBytes) : null,
    dedicatedUsedBytes,
    sharedUsedBytes,
    notes,
  };
}

/**
 * Fallback adapter-level reading. `Dedicated Usage` is the counter that agreed
 * with LibreHardwareMonitor during the investigation.
 */
async function probeWindowsCounters(): Promise<VramTelemetry | null> {
  if (process.platform !== "win32") return null;
  try {
    const { readGpuAdapterUsage } = await import("./winprobe-adapter");
    const sample = await readGpuAdapterUsage();
    if (!sample) return null;
    return {
      source: "windows-gpu-counters",
      confidence: "derived",
      freshness: "fresh",
      observedAt: Date.now(),
      staleAfterMs: STALE_AFTER_MS,
      totalBytes: null,
      usedBytes: sample.dedicatedBytes,
      freeBytes: null,
      dedicatedUsedBytes: sample.dedicatedBytes,
      sharedUsedBytes: sample.sharedBytes,
      notes: [
        "Windows counters expose used memory but not the adapter limit; free memory is unavailable from this source.",
      ],
    };
  } catch {
    return null;
  }
}

/** Read the current GPU memory picture. Never throws. */
export async function probeVramTelemetry(): Promise<VramTelemetry> {
  const lhm = await probeLibreHardwareMonitor();
  if (lhm) return lhm;
  const counters = await probeWindowsCounters();
  if (counters) return counters;
  return unknownTelemetry([
    "No GPU memory source answered; capacity must be treated as unknown.",
  ]);
}

/** True when the sample is usable for an admission decision. */
export function isTelemetryUsable(telemetry: VramTelemetry): boolean {
  return (
    telemetry.freshness === "fresh"
    && telemetry.confidence !== "unknown"
    && telemetry.usedBytes !== null
  );
}
