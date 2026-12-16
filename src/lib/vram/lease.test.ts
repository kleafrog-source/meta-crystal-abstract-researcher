import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { acquireVramLease, heartbeatVramLease, readVramLease, recoverStaleVramLease, releaseVramLease } from "./lease";

let root: string;
const previousDir = process.env.MMSS_VRAM_LEASE_DIR;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vram-lease-"));
  process.env.MMSS_VRAM_LEASE_DIR = root;
});

afterAll(async () => {
  if (previousDir === undefined) delete process.env.MMSS_VRAM_LEASE_DIR;
  else process.env.MMSS_VRAM_LEASE_DIR = previousDir;
  await fs.rm(root, { recursive: true, force: true });
});

describe("vram lease", () => {
  it("grants the lease once and refuses a second owner", async () => {
    const first = await acquireVramLease({ ownerInstanceId: "a", runId: "run-1", requestId: "r1", holder: "run-1" });
    expect(first.acquired).toBe(true);
    const second = await acquireVramLease({ ownerInstanceId: "b", runId: "run-2", requestId: "r2", holder: "run-2" });
    expect(second.acquired).toBe(false);
    await releaseVramLease(first.acquired ? first.record.fencingToken : -1);
  });

  it("issues strictly increasing fencing tokens", async () => {
    const first = await acquireVramLease({ ownerInstanceId: "a", runId: "run-1", requestId: "r1", holder: "run-1" });
    expect(first.acquired).toBe(true);
    if (!first.acquired) return;
    const tokenA = first.record.fencingToken;
    await releaseVramLease(tokenA);
    const second = await acquireVramLease({ ownerInstanceId: "a", runId: "run-2", requestId: "r2", holder: "run-2" });
    expect(second.acquired).toBe(true);
    if (!second.acquired) return;
    expect(second.record.fencingToken).toBeGreaterThan(tokenA);
    await releaseVramLease(second.record.fencingToken);
  });

  it("refuses heartbeat and release from a stale token", async () => {
    const lease = await acquireVramLease({ ownerInstanceId: "a", runId: "run-1", requestId: "r1", holder: "run-1" });
    expect(lease.acquired).toBe(true);
    if (!lease.acquired) return;
    expect(await heartbeatVramLease(lease.record.fencingToken - 1)).toBe(false);
    expect(await releaseVramLease(lease.record.fencingToken - 1)).toBe(false);
    expect(await heartbeatVramLease(lease.record.fencingToken)).toBe(true);
    expect(await releaseVramLease(lease.record.fencingToken)).toBe(true);
  });

  it("recovers a lease whose owner process is gone", async () => {
    const lease = await acquireVramLease({ ownerInstanceId: "dead", runId: null, requestId: "r0", holder: "dead", ttlMs: 1 });
    expect(lease.acquired).toBe(true);
    if (!lease.acquired) return;
    const file = path.join(root, "lease.json");
    const record = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
    // Simulate a crashed owner: expired lease and a PID that cannot be alive.
    await fs.writeFile(file, `${JSON.stringify({ ...record, pid: 999_999, expiresAt: Date.now() - 1_000 })}\n`);
    expect(await recoverStaleVramLease()).toBe(true);
    expect(await readVramLease()).toBeNull();
  });
});
