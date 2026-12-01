import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export type AtomicAgentTurnStatus = "running" | "completed" | "cancelled" | "failed" | "interrupted";
export type AtomicAgentTurnEvent = { at: string; kind: string; text: string; phase?: string };
export type AtomicAgentTurnMetadata = { runId?: string; artifactId?: string; downloadUrl?: string; tooLarge?: boolean };
export type AtomicAgentTurnRecord = {
  turnId: string; sessionId: string; task: string; status: AtomicAgentTurnStatus; phase: string;
  startedAt: string; updatedAt: string; finishedAt?: string; answer: string; error?: string;
  events: AtomicAgentTurnEvent[]; metadata: AtomicAgentTurnMetadata;
};

type ActiveTurn = { controller: AbortController; settle: () => void; settled: Promise<void> };
type StoreState = { active: Map<string, ActiveTurn>; activeTurnId: string | null; writeQueue: Promise<void> };
const root = globalThis as typeof globalThis & { __mmssAtomicAgentTurns?: StoreState };
const state = root.__mmssAtomicAgentTurns ??= { active: new Map(), activeTurnId: null, writeQueue: Promise.resolve() };
const activeSettle = new Map<string, () => void>();
const MAX_EVENTS = 500;
const MAX_EVENT_TEXT = 1600;

function historyPath() {
  const configured = process.env.MMSS_ATOMIC_AGENT_HISTORY_PATH?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "atomic-agent", "turn-history.json");
}

function redact(text: string) {
  return text.replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/giu, "$1[redacted]")
    .replace(/((?:api[_-]?key|token|secret)\s*[:=]\s*)([^\s,;"']+)/giu, "$1[redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/gu, "[redacted]");
}

function findString(value: unknown, key: string): string | undefined {
  if (Array.isArray(value)) { for (const item of value) { const result = findString(item, key); if (result) return result; } }
  else if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (typeof object[key] === "string") return object[key] as string;
    for (const nested of Object.values(object)) { const result = findString(nested, key); if (result) return result; }
  } else if (typeof value === "string" && value.length < 20_000) {
    try { return findString(JSON.parse(value) as unknown, key); } catch { /* Nested summary may be plain text. */ }
  }
  return undefined;
}

function extractMetadata(text: string): AtomicAgentTurnMetadata {
  let payload: unknown;
  try { payload = JSON.parse(text) as unknown; } catch { payload = text; }
  const runId = findString(payload, "runId");
  const artifactId = findString(payload, "artifactId");
  const downloadUrl = findString(payload, "downloadUrl") ?? text.match(/https?:\/\/[^\s"<>]+\/artifacts\/[^\s"<>]+/iu)?.[0];
  return { ...(runId ? { runId } : {}), ...(artifactId ? { artifactId } : {}), ...(downloadUrl ? { downloadUrl } : {}) };
}

async function readAll(): Promise<AtomicAgentTurnRecord[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(historyPath(), "utf8"));
    return Array.isArray(parsed) ? parsed.filter((item): item is AtomicAgentTurnRecord => Boolean(item && typeof item === "object" && "turnId" in item)) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeAll(records: AtomicAgentTurnRecord[]) {
  const file = historyPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(records), { encoding: "utf8", mode: 0o600 });
  await fs.rename(temp, file);
}

async function withLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = state.writeQueue;
  let release!: () => void;
  state.writeQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await operation(); } finally { release(); }
}

async function mutate(turnId: string, operation: (record: AtomicAgentTurnRecord) => AtomicAgentTurnRecord) {
  return withLock(async () => {
    const records = await readAll();
    const index = records.findIndex((record) => record.turnId === turnId);
    if (index < 0) return null;
    records[index] = operation(records[index]);
    records[index].updatedAt = new Date().toISOString();
    await writeAll(records);
    return records[index];
  });
}

export function createTurnId() { return `aat-${randomUUID()}`; }

export async function beginAtomicAgentTurn(input: { turnId: string; sessionId: string; task: string; controller: AbortController }) {
  if (state.activeTurnId) return false;
  const settled = new Promise<void>((resolve) => { activeSettle.set(input.turnId, resolve); });
  state.active.set(input.turnId, { controller: input.controller, settle: () => activeSettle.get(input.turnId)?.(), settled });
  state.activeTurnId = input.turnId;
  const now = new Date().toISOString();
  const record: AtomicAgentTurnRecord = { turnId: input.turnId, sessionId: input.sessionId, task: redact(input.task), status: "running", phase: "starting", startedAt: now, updatedAt: now, answer: "", events: [], metadata: {} };
  try {
    await withLock(async () => { const records = await readAll(); await writeAll([record, ...records.filter((item) => item.turnId !== record.turnId)]); });
    return true;
  } catch (error) {
    await finishAtomicAgentTurn(input.turnId, "failed", error instanceof Error ? error.message : "Could not persist turn history.");
    throw error;
  }
}

export async function recordAtomicAgentEvent(turnId: string, kind: string, text: string, phase?: string) {
  const safeText = redact(text).slice(0, MAX_EVENT_TEXT);
  return mutate(turnId, (record) => {
    const event: AtomicAgentTurnEvent = { at: new Date().toISOString(), kind, text: safeText, ...(phase ? { phase } : {}) };
    const metadata = { ...record.metadata, ...extractMetadata(safeText), ...(kind === "tool_result" && safeText.includes("too_large") ? { tooLarge: true } : {}) };
    let payload: Record<string, unknown> | null = null;
    try { payload = JSON.parse(safeText) as Record<string, unknown>; } catch { /* Keep non-JSON progress text. */ }
    const reply = kind === "tool_result" && payload?.tool === "reply" && payload.status === "ok";
    const answer = reply && typeof payload?.summary === "string" ? payload.summary : record.answer;
    return { ...record, phase: phase ?? record.phase, events: [...record.events.slice(-(MAX_EVENTS - 1)), event], metadata, ...(answer ? { answer } : {}) };
  });
}

export async function finishAtomicAgentTurn(turnId: string, status: Exclude<AtomicAgentTurnStatus, "running">, error?: string) {
  const record = await mutate(turnId, (current) => ({ ...current, status, phase: status, finishedAt: new Date().toISOString(), ...(error ? { error: redact(error).slice(0, 1000) } : {}) }));
  state.active.get(turnId)?.settle();
  state.active.delete(turnId); activeSettle.delete(turnId);
  if (state.activeTurnId === turnId) state.activeTurnId = null;
  return record;
}

export async function cancelAtomicAgentTurn(turnId: string) {
  const active = state.active.get(turnId);
  if (!active) return { found: false, record: await getAtomicAgentTurn(turnId) };
  active.controller.abort(new DOMException("Cancelled by user", "AbortError"));
  await Promise.race([active.settled, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
  return { found: true, record: await getAtomicAgentTurn(turnId) };
}

async function reconcile(records: AtomicAgentTurnRecord[]) {
  let changed = false;
  for (const record of records) if (record.status === "running" && !state.active.has(record.turnId)) {
    record.status = "interrupted"; record.phase = "interrupted"; record.finishedAt = new Date().toISOString(); record.updatedAt = record.finishedAt; record.error = "Application restarted while this turn was active."; changed = true;
  }
  if (changed) await writeAll(records);
}

export async function listAtomicAgentTurns(limit = Number.MAX_SAFE_INTEGER) {
  return withLock(async () => { const records = await readAll(); await reconcile(records); return records.slice(0, Math.max(1, limit)); });
}

export async function getAtomicAgentTurn(turnId: string) {
  return withLock(async () => { const records = await readAll(); await reconcile(records); return records.find((record) => record.turnId === turnId) ?? null; });
}

export function isAtomicAgentTurnActive(turnId?: string) { return turnId ? state.active.has(turnId) : state.activeTurnId !== null; }

export function serializeTurnSummary(record: AtomicAgentTurnRecord) {
  return { turnId: record.turnId, sessionId: record.sessionId, task: record.task, status: record.status, phase: record.phase, startedAt: record.startedAt, updatedAt: record.updatedAt, finishedAt: record.finishedAt, durationMs: Date.parse(record.finishedAt ?? record.updatedAt) - Date.parse(record.startedAt), error: record.error };
}
