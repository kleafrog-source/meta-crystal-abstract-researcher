import { describe, expect, it } from "vitest";

import { decideAdmission } from "./admission";
import { unloadableHolders } from "./holders";
import type { AdmissionRequest, VramHolder, VramTelemetry } from "./types";

const MIB = 1024 ** 2;

const healthy: VramTelemetry = {
  source: "libre-hardware-monitor",
  confidence: "measured",
  freshness: "fresh",
  observedAt: Date.now(),
  staleAfterMs: 15_000,
  totalBytes: 8192 * MIB,
  usedBytes: 2000 * MIB,
  freeBytes: 6192 * MIB,
  dedicatedUsedBytes: 2000 * MIB,
  sharedUsedBytes: null,
  notes: [],
};

const unknownTelemetry: VramTelemetry = {
  ...healthy,
  source: "none",
  confidence: "unknown",
  freshness: "unknown",
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  dedicatedUsedBytes: null,
};

const ollamaHolder: VramHolder = {
  id: "ollama:qwen3-embedding:0.6b",
  kind: "ollama",
  label: "Ollama qwen3-embedding:0.6b",
  model: "qwen3-embedding:0.6b",
  pid: null,
  usedBytes: 2000 * MIB,
  usedBytesSource: "ollama-size-vram",
  activity: "unknown",
  unloadable: false,
  pinnedReason: "activity is unknown",
};

const llamaHolder: VramHolder = {
  id: "pid:24672",
  kind: "llama-server",
  label: "llama-server (pid 24672)",
  model: "laya-gguf",
  pid: 24672,
  usedBytes: 422 * MIB,
  usedBytesSource: "process-local-usage",
  activity: "unknown",
  unloadable: false,
  pinnedReason: "no documented per-model unload API",
};

function request(overrides: Partial<AdmissionRequest> = {}): AdmissionRequest {
  return {
    mode: "enforce",
    telemetry: healthy,
    holders: [],
    estimate: { bytes: 2048 * MIB, basis: "configured-default" },
    reserveBytes: 1024 * MIB,
    activeLeaseHolder: null,
    canUnloadNow: false,
    ...overrides,
  };
}

describe("decideAdmission", () => {
  it("requires explicit idle state before an Ollama holder is considered unloadable", () => {
    expect(unloadableHolders([{ ...ollamaHolder, unloadable: true }])).toEqual([]);
    expect(unloadableHolders([{ ...ollamaHolder, activity: "idle", unloadable: true }])).toHaveLength(1);
  });

  it("admits when headroom covers the estimate", () => {
    const decision = decideAdmission(request());
    expect(decision.kind).toBe("admit");
  });

  it("never treats unknown telemetry as free memory in enforce mode", () => {
    const decision = decideAdmission(request({ telemetry: unknownTelemetry }));
    expect(decision.kind).toBe("reject");
  });

  it("only warns about unknown telemetry in observe mode", () => {
    const decision = decideAdmission(request({ mode: "observe", telemetry: unknownTelemetry }));
    expect(decision.kind).toBe("admit");
    if (decision.kind === "admit") expect(decision.warnings.length).toBe(1);
  });

  it("rejects when memory is short and every holder is pinned", () => {
    const decision = decideAdmission(request({
      telemetry: { ...healthy, usedBytes: 7000 * MIB, freeBytes: 1192 * MIB },
      holders: [llamaHolder],
    }));
    expect(decision.kind).toBe("reject");
    if (decision.kind === "reject") expect(decision.reason).toContain("pinned");
  });

  it("keeps Ollama pinned when request activity is unknown", () => {
    const decision = decideAdmission(request({
      telemetry: { ...healthy, usedBytes: 7000 * MIB, freeBytes: 1192 * MIB },
      holders: [ollamaHolder],
      activeLeaseHolder: "run-1",
    }));
    expect(decision.kind).toBe("reject");
    if (decision.kind === "reject") expect(decision.reason).toContain("pinned");
  });

  it("never unloads an unknown-activity holder even when the lease is held", () => {
    const decision = decideAdmission(request({
      telemetry: { ...healthy, usedBytes: 7000 * MIB, freeBytes: 1192 * MIB },
      holders: [ollamaHolder],
      activeLeaseHolder: null,
    }));
    expect(decision.kind).toBe("reject");
    if (decision.kind === "unload") throw new Error("An unknown-activity model must not be unloaded.");
  });

  it("only offers unload for an explicitly idle, unloadable model while holding the lease", () => {
    const decision = decideAdmission(request({
      telemetry: { ...healthy, usedBytes: 7000 * MIB, freeBytes: 1192 * MIB },
      holders: [{ ...ollamaHolder, activity: "idle", unloadable: true, pinnedReason: null }],
      activeLeaseHolder: "run-1",
      canUnloadNow: true,
    }));
    expect(decision.kind).toBe("unload");
  });

  it("waits while an active request holds memory", () => {
    const decision = decideAdmission(request({
      telemetry: { ...healthy, usedBytes: 7000 * MIB, freeBytes: 1192 * MIB },
      holders: [{ ...ollamaHolder, activity: "active" }],
    }));
    expect(decision.kind).toBe("wait");
  });

  it("admits without checks when the scheduler is off", () => {
    const decision = decideAdmission(request({ mode: "off", telemetry: unknownTelemetry }));
    expect(decision.kind).toBe("admit");
  });
});
