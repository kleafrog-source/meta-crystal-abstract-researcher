/**
 * Cross-process VRAM lease with fencing.
 *
 * The lease is a single JSON file created with an exclusive open, so two
 * processes can never both believe they own the GPU. Fencing tokens are
 * monotonic across restarts and are required for heartbeat and release, which
 * makes a stale owner unable to clobber a newer one.
 *
 * Lock ordering (deadlock-safe): Automation executor lock first, VRAM lease
 * second. This module never acquires the executor lock.
 */

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import type { VramLeaseRecord } from "./types";

function leaseRoot(): string {
  const configured = process.env.MMSS_VRAM_LEASE_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "vram-scheduler");
}

const LEASE_FILE = () => path.join(leaseRoot(), "lease.json");
const COUNTER_FILE = () => path.join(leaseRoot(), "fencing.json");

export const DEFAULT_LEASE_TTL_MS = 120_000;

export interface AcquireLeaseInput {
  ownerInstanceId: string;
  runId: string | null;
  requestId: string;
  holder: string;
  ttlMs?: number;
}

export type AcquireLeaseResult =
  | { acquired: true; record: VramLeaseRecord; recoveredStale: boolean }
  | { acquired: false; heldBy: VramLeaseRecord | null; reason: string };

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isValid(record: VramLeaseRecord, now: number): boolean {
  if (record.expiresAt > now) return true;
  return pidAlive(record.pid);
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value)}\n`, "utf8");
  try {
    await fs.rename(temporary, file);
  } catch {
    await fs.writeFile(file, `${JSON.stringify(value)}\n`, "utf8");
    await fs.rm(temporary, { force: true });
  }
}

async function nextFencingToken(): Promise<number> {
  const current = await readJson<{ token?: number }>(COUNTER_FILE());
  const token = Number(current?.token ?? 0) + 1;
  await writeJsonAtomic(COUNTER_FILE(), { token });
  return token;
}

export async function readVramLease(): Promise<VramLeaseRecord | null> {
  return readJson<VramLeaseRecord>(LEASE_FILE());
}

/**
 * Acquire the lease. Returns `acquired: false` when a live owner holds it.
 * An expired record whose process is gone is taken over with a new fencing
 * token; the stale file is preserved under a `.stale-` suffix for auditing.
 */
export async function acquireVramLease(input: AcquireLeaseInput): Promise<AcquireLeaseResult> {
  const ttlMs = input.ttlMs ?? DEFAULT_LEASE_TTL_MS;
  await fs.mkdir(leaseRoot(), { recursive: true });

  const build = async (): Promise<VramLeaseRecord> => {
    const now = Date.now();
    return {
      fencingToken: await nextFencingToken(),
      ownerInstanceId: input.ownerInstanceId,
      pid: process.pid,
      runId: input.runId,
      requestId: input.requestId,
      holder: input.holder,
      acquiredAt: now,
      heartbeatAt: now,
      expiresAt: now + ttlMs,
    };
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const record = await build();
    try {
      const handle = await fs.open(LEASE_FILE(), "wx");
      try {
        await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
      } finally {
        await handle.close();
      }
      return { acquired: true, record, recoveredStale: attempt > 0 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await readVramLease();
      if (existing && isValid(existing, Date.now())) {
        return {
          acquired: false,
          heldBy: existing,
          reason: `VRAM lease is held by ${existing.ownerInstanceId} for ${existing.holder}.`,
        };
      }
      if (existing) {
        await fs.rename(LEASE_FILE(), `${LEASE_FILE()}.stale-${Date.now()}`).catch(() => undefined);
      } else {
        await fs.rm(LEASE_FILE(), { force: true }).catch(() => undefined);
      }
    }
  }
  return { acquired: false, heldBy: await readVramLease(), reason: "VRAM lease could not be acquired." };
}

/** Extend a lease this process owns. A token mismatch means the lease was taken over. */
export async function heartbeatVramLease(fencingToken: number, ttlMs = DEFAULT_LEASE_TTL_MS): Promise<boolean> {
  const current = await readVramLease();
  if (!current || current.fencingToken !== fencingToken) return false;
  const now = Date.now();
  await writeJsonAtomic(LEASE_FILE(), { ...current, heartbeatAt: now, expiresAt: now + ttlMs });
  return true;
}

/** Release only the lease this process actually owns. */
export async function releaseVramLease(fencingToken: number): Promise<boolean> {
  const current = await readVramLease();
  if (!current || current.fencingToken !== fencingToken) return false;
  await fs.rm(LEASE_FILE(), { force: true });
  return true;
}

/** Remove an expired lease whose owner process is gone. Returns true when recovered. */
export async function recoverStaleVramLease(): Promise<boolean> {
  const current = await readVramLease();
  if (!current) return false;
  if (current.expiresAt > Date.now() || pidAlive(current.pid)) return false;
  await fs.rename(LEASE_FILE(), `${LEASE_FILE()}.stale-${Date.now()}`).catch(() => undefined);
  return true;
}
