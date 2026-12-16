import { describe, expect, it } from "vitest";

import { isTelemetryUsable, parseLhmMemoryBytes } from "./telemetry";
import type { VramTelemetry } from "./types";

describe("parseLhmMemoryBytes", () => {
  it("treats LibreHardwareMonitor MB values as mebibytes", () => {
    expect(parseLhmMemoryBytes("8192.0 MB")).toBe(8192 * 1024 ** 2);
    expect(parseLhmMemoryBytes("4844.0 MB")).toBe(Math.round(4844 * 1024 ** 2));
  });

  it("supports GB and KB suffixes and comma decimals", () => {
    expect(parseLhmMemoryBytes("8 GB")).toBe(8 * 1024 ** 3);
    expect(parseLhmMemoryBytes("512 KB")).toBe(512 * 1024);
    expect(parseLhmMemoryBytes("1,5 GB")).toBe(Math.round(1.5 * 1024 ** 3));
  });

  it("returns null for missing or malformed values", () => {
    expect(parseLhmMemoryBytes(undefined)).toBeNull();
    expect(parseLhmMemoryBytes("")).toBeNull();
    expect(parseLhmMemoryBytes("n/a")).toBeNull();
  });
});

describe("isTelemetryUsable", () => {
  const base: VramTelemetry = {
    source: "libre-hardware-monitor",
    confidence: "measured",
    freshness: "fresh",
    observedAt: Date.now(),
    staleAfterMs: 15_000,
    totalBytes: 8 * 1024 ** 3,
    usedBytes: 4 * 1024 ** 3,
    freeBytes: 4 * 1024 ** 3,
    dedicatedUsedBytes: null,
    sharedUsedBytes: null,
    notes: [],
  };

  it("accepts a fresh measured sample", () => {
    expect(isTelemetryUsable(base)).toBe(true);
  });

  it("rejects unknown and stale samples", () => {
    expect(isTelemetryUsable({ ...base, confidence: "unknown" })).toBe(false);
    expect(isTelemetryUsable({ ...base, freshness: "stale" })).toBe(false);
    expect(isTelemetryUsable({ ...base, usedBytes: null })).toBe(false);
  });
});
