"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Bot, Check, CircleAlert, Download, LoaderCircle, PlugZap, Send, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ATOMIC_AGENT_TASK_PRESETS } from "@/lib/atomic-agent/task-presets";

type RuntimeStatus = { connected: boolean; version?: string; error?: string; capabilities?: { agent?: { approvalLevel?: number; tools?: unknown[] } } };
type Approval = { approvalId?: string; id?: string; category?: string; tool?: string; label?: string; name?: string; arguments?: unknown; questionId?: string; prompt?: string; question?: string; [key: string]: unknown };
type LogItem = { kind: string; text: string; at: string; phase?: string };
type TurnStatus = "running" | "completed" | "cancelled" | "failed" | "interrupted";
type TurnMetadata = { runId?: string; artifactId?: string; downloadUrl?: string; tooLarge?: boolean };
type TurnRecord = { turnId: string; sessionId: string; task: string; status: TurnStatus; phase: string; startedAt: string; updatedAt: string; finishedAt?: string; answer: string; error?: string; events: LogItem[]; metadata: TurnMetadata };
type TurnSummary = Pick<TurnRecord, "turnId" | "sessionId" | "task" | "status" | "phase" | "startedAt" | "updatedAt" | "finishedAt" | "error"> & { durationMs: number };
type DisplayLogItem = LogItem & { reasoningCount?: number; reasoningStep?: number; reasoningKey?: string };

const SESSION_KEY = "mmss.atomic-agent.session.v1";
const TASK_KEY = "mmss.atomic-agent.task.v1";
const ACTIVE_TURN_KEY = "mmss.atomic-agent.active-turn.v1";
const HISTORY_CACHE_KEY = "mmss.atomic-agent.history-cache.v1";
function newSessionId() { return `mmss-${crypto.randomUUID()}`; }
function newTurnId() { return `aat-${crypto.randomUUID()}`; }
function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60); const seconds = total % 60;
  return minutes ? `${minutes} мин ${seconds} сек` : `${seconds} сек`;
}
function formatDate(value?: string) { return value ? new Date(value).toLocaleString() : "—"; }
function safeArtifactUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "http:" && new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname) && url.port === window.location.port && url.pathname.startsWith("/api/am-stage/automation/runs/") ? url.toString() : undefined;
  } catch { return undefined; }
}
function statusLabel(status: TurnStatus) { return status === "completed" ? "✅ Завершён" : status === "cancelled" ? "⏹ Отменён" : status === "failed" ? "❌ Ошибка" : status === "interrupted" ? "⚠ Прерван перезапуском" : "● Выполняется"; }
function phaseLabel(phase: string) {
  if (phase === "running_tool") return "MCP-инструмент выполняется";
  if (phase === "starting" || phase === "processing_prompt") return "Ожидание / подготовка запроса";
  if (phase === "thinking" || phase === "generating") return "Модель генерирует";
  return phase || "Ожидание";
}
function reasoningDelta(item: LogItem) {
  try {
    const payload = JSON.parse(item.text) as { text?: unknown };
    return typeof payload.text === "string" ? payload.text : item.text;
  } catch { return item.text; }
}
function reasoningIdentity(item: LogItem) {
  try {
    const payload = JSON.parse(item.text) as { id?: unknown; step_index?: unknown };
    return `${typeof payload.id === "string" ? payload.id : ""}:${typeof payload.step_index === "number" ? payload.step_index : ""}`;
  } catch { return ":"; }
}
function displayLogItems(events: LogItem[]): DisplayLogItem[] {
  const grouped: DisplayLogItem[] = [];
  for (const event of events) {
    if (event.kind !== "reasoning_progress") { grouped.push(event); continue; }
    const key = reasoningIdentity(event);
    const previous = grouped.at(-1);
    if (previous?.kind === "reasoning_progress" && previous.reasoningKey === key) {
      previous.text += reasoningDelta(event);
      previous.reasoningCount = (previous.reasoningCount ?? 1) + 1;
      continue;
    }
    let step: number | undefined;
    try {
      const payload = JSON.parse(event.text) as { step_index?: unknown };
      if (typeof payload.step_index === "number") step = payload.step_index;
    } catch { /* Preserve non-JSON reasoning text as a single display chunk. */ }
    grouped.push({ ...event, text: reasoningDelta(event), reasoningCount: 1, reasoningKey: key, ...(step === undefined ? {} : { reasoningStep: step }) });
  }
  return grouped;
}
function LogEventView({ item, compact = false }: { item: DisplayLogItem; compact?: boolean }) {
  const shell = compact ? "rounded border border-border/70 p-2" : "rounded border border-border/70 bg-background/50 p-2";
  if (item.kind === "reasoning_progress") return <details className={shell}>
    <summary className="cursor-pointer text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {formatDate(item.at)} · Ход рассуждения{item.reasoningStep === undefined ? "" : ` · шаг ${item.reasoningStep + 1}`} · {item.reasoningCount ?? 1} фрагм. · показать
    </summary>
    <pre className={`mt-2 whitespace-pre-wrap break-words ${compact ? "text-[11px]" : "font-sans text-xs"}`}>{item.text}</pre>
  </details>;
  return <div className={shell}>
    <div className={`text-muted-foreground ${compact ? "text-[10px]" : "mb-1 flex gap-2 text-[11px]"}`}><time>{formatDate(item.at)}</time> · {item.kind}</div>
    <pre className={`whitespace-pre-wrap break-words ${compact ? "text-[11px]" : "font-sans text-xs"}`}>{item.text}</pre>
  </div>;
}
function findField(value: unknown, key: string): string | undefined {
  if (Array.isArray(value)) { for (const item of value) { const result = findField(item, key); if (result) return result; } }
  else if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (typeof object[key] === "string") return object[key] as string;
    for (const nested of Object.values(object)) { const result = findField(nested, key); if (result) return result; }
  } else if (typeof value === "string" && value.length < 20_000) {
    try { return findField(JSON.parse(value) as unknown, key); } catch { /* Tool output may contain plain text or escaped JSON. */ }
  }
  return undefined;
}
function containsTooLarge(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsTooLarge);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (object.status === "too_large") return true;
    return Object.values(object).some(containsTooLarge);
  }
  if (typeof value === "string") {
    try { if (containsTooLarge(JSON.parse(value) as unknown)) return true; } catch { /* Also detect the compact MCP summary form. */ }
    return /["']status["']\s*:\s*["']too_large["']/iu.test(value) || /status\s*=\s*too_large/iu.test(value);
  }
  return false;
}
function tooLargeDetails(payload: Record<string, unknown>, raw: string) {
  if (!containsTooLarge(payload) && !containsTooLarge(raw)) return null;
  const rawUrl = findField(payload, "downloadUrl") ?? raw.match(/https?:\/\/[^\s"<>]+/u)?.[0];
  let downloadUrl: string | undefined;
  try {
    const candidate = new URL(rawUrl ?? "", window.location.origin);
    if (candidate.protocol === "http:" && new Set(["127.0.0.1", "localhost", "[::1]"]).has(candidate.hostname) && candidate.port === window.location.port && candidate.pathname.startsWith("/api/am-stage/automation/runs/")) downloadUrl = candidate.toString();
  } catch { /* Ignore malformed or non-local artifact links. */ }
  return { downloadUrl, runId: findField(payload, "runId"), artifactId: findField(payload, "artifactId") };
}

export function AtomicAgentPage() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [message, setMessage] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusCheckedAt, setStatusCheckedAt] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [text, setText] = useState("");
  const [log, setLog] = useState<LogItem[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState("");
  const [turnId, setTurnId] = useState("");
  const [turnStatus, setTurnStatus] = useState<TurnStatus | null>(null);
  const [phase, setPhase] = useState("starting");
  const [phaseStartedAt, setPhaseStartedAt] = useState(0);
  const [turnStartedAt, setTurnStartedAt] = useState(0);
  const [turnFinishedAt, setTurnFinishedAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [lastHeartbeat, setLastHeartbeat] = useState(0);
  const [cancelPending, setCancelPending] = useState(false);
  const [largeArtifact, setLargeArtifact] = useState<TurnMetadata | null>(null);
  const [history, setHistory] = useState<TurnSummary[]>([]);
  const [historyDetail, setHistoryDetail] = useState<TurnRecord | null>(null);
  const [restored, setRestored] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const submitLockRef = useRef(false);
  const activeTurnRef = useRef("");
  const phaseRef = useRef("starting");
  const taskFieldRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshStatus = useCallback(async () => {
    setCheckingStatus(true);
    try {
      const response = await fetch("/api/atomic-agent/status", { cache: "no-store" });
      const result = await response.json() as RuntimeStatus;
      setStatus(response.ok ? result : { connected: false, error: result.error ?? `Status check failed: HTTP ${response.status}` });
    } catch (cause) { setStatus({ connected: false, error: cause instanceof Error ? cause.message : "Status unavailable" }); }
    finally { setStatusCheckedAt(new Date().toLocaleTimeString()); setCheckingStatus(false); }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const response = await fetch("/api/atomic-agent/turns", { cache: "no-store" });
      if (!response.ok) return;
      const result = await response.json() as { turns?: TurnSummary[] };
      const turns = Array.isArray(result.turns) ? result.turns : [];
      setHistory(turns);
      try { window.localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(turns.slice(0, 100).map((turn) => ({ ...turn, task: turn.task.slice(0, 500), error: turn.error?.slice(0, 300) })))); } catch { /* The server remains the source of truth if browser storage is full. */ }
      setLastHeartbeat(Date.now());
    } catch { /* The local cache remains available while the application server reconnects. */ }
  }, []);

  const applyTurnSnapshot = useCallback((record: TurnRecord) => {
    setText(record.answer ?? ""); setLog(record.events ?? []); phaseRef.current = record.phase; setPhase(record.phase); setTurnStatus(record.status); setError(record.error ?? "");
    const started = Date.parse(record.startedAt);
    setTurnStartedAt(Number.isFinite(started) ? started : Date.now());
    setTurnFinishedAt(record.finishedAt ? Date.parse(record.finishedAt) : 0);
    const lastEvent = record.events?.at(-1);
    const changedAt = lastEvent ? Date.parse(lastEvent.at) : Date.parse(record.updatedAt);
    setPhaseStartedAt(Number.isFinite(changedAt) ? changedAt : Date.now());
    if (record.metadata?.tooLarge) setLargeArtifact(record.metadata);
  }, []);

  useEffect(() => {
    let id = window.localStorage.getItem(SESSION_KEY);
    if (!id) { id = newSessionId(); window.localStorage.setItem(SESSION_KEY, id); }
    const task = window.localStorage.getItem(TASK_KEY) ?? "";
    let cached: TurnSummary[] = [];
    try { cached = JSON.parse(window.localStorage.getItem(HISTORY_CACHE_KEY) ?? "[]") as TurnSummary[]; }
    catch { window.localStorage.removeItem(HISTORY_CACHE_KEY); }
    const activeId = window.localStorage.getItem(ACTIVE_TURN_KEY) ?? "";
    const restoreTimer = window.setTimeout(() => {
      setSessionId(id); setMessage(task); if (Array.isArray(cached)) setHistory(cached);
      if (activeId) { activeTurnRef.current = activeId; setTurnId(activeId); setBusy(true); submitLockRef.current = true; }
      setRestored(true);
      void refreshHistory();
    }, 0);
    return () => window.clearTimeout(restoreTimer);
  }, [refreshHistory]);

  useEffect(() => { if (restored) window.localStorage.setItem(TASK_KEY, message); }, [message, restored]);

  useEffect(() => {
    if (!turnId) return;
    let live = true;
    const load = async () => {
      try {
        const response = await fetch(`/api/atomic-agent/turns/${encodeURIComponent(turnId)}`, { cache: "no-store" });
        if (!response.ok) { if (response.status === 404 && live) { setBusy(false); submitLockRef.current = false; window.localStorage.removeItem(ACTIVE_TURN_KEY); } return; }
        const payload = await response.json() as { turn?: TurnRecord };
        if (!live || !payload.turn) return;
        applyTurnSnapshot(payload.turn); setLastHeartbeat(Date.now());
        if (payload.turn.status !== "running") {
          setBusy(false); submitLockRef.current = false; activeTurnRef.current = ""; window.localStorage.removeItem(ACTIVE_TURN_KEY); void refreshHistory();
        }
      } catch { /* A live stream may reconnect on the next heartbeat interval. */ }
    };
    void load();
    const interval = window.setInterval(() => { if (live) void load(); }, 1800);
    return () => { live = false; window.clearInterval(interval); };
  }, [turnId, applyTurnSnapshot, refreshHistory]);

  useEffect(() => { if (!busy) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [busy]);

  useEffect(() => {
    if (!status?.connected) return;
    const events = new EventSource("/api/atomic-agent/approvals");
    const onApproval = (event: MessageEvent<string>) => {
      try { const payload = JSON.parse(event.data) as Approval; setApprovals((current) => [...current.filter((item) => item.approvalId !== payload.approvalId), payload]); }
      catch { /* Ignore malformed events. */ }
    };
    events.addEventListener("approval_request", onApproval as EventListener); events.onerror = () => events.close();
    return () => events.close();
  }, [status?.connected]);

  const addLog = useCallback((kind: string, value: string, eventAt?: string, eventPhase?: string) => {
    setLog((current) => [...current.slice(-79), { kind, text: value, at: eventAt ?? new Date().toISOString(), ...(eventPhase ? { phase: eventPhase } : {}) }]);
  }, []);
  const updatePhase = (next: string) => {
    if (phaseRef.current !== next) { phaseRef.current = next; setPhase(next); setPhaseStartedAt(Date.now()); }
  };

  async function runTurn(event: React.FormEvent) {
    event.preventDefault();
    const requestText = message.trim();
    if (!requestText || !sessionId || submitLockRef.current || busy || !status?.connected) return;
    const id = newTurnId(); const started = Date.now();
    submitLockRef.current = true; activeTurnRef.current = id; window.localStorage.setItem(ACTIVE_TURN_KEY, id);
    setBusy(true); setTurnId(id); setTurnStartedAt(started); setTurnFinishedAt(0); phaseRef.current = "starting"; setPhaseStartedAt(started); setPhase("starting"); setTurnStatus("running"); setError(""); setText(""); setLog([]); setLargeArtifact(null);
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const response = await fetch("/api/atomic-agent/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: requestText, sessionId, turnId: id }), signal: controller.signal });
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error ?? `Atomic Agent request failed: HTTP ${response.status}`);
      }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      let streamFailed = false;
      const processFrame = (frame: string) => {
        if (!frame.trim()) return;
        const eventName = frame.split("\n").find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "message";
        const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        if (!data || data === "[DONE]") return;
        setLastHeartbeat(Date.now());
        try {
          const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: unknown } }>; text?: unknown; phase?: unknown; tool?: unknown; label?: unknown; summary?: unknown; error?: unknown; status?: unknown; [key: string]: unknown };
          if (eventName === "turn_phase") {
            const next = String(payload.phase ?? payload.text ?? "processing_prompt"); updatePhase(next);
            addLog(eventName, String(payload.text ?? payload.phase ?? JSON.stringify(payload)).slice(0, 1200), undefined, next); return;
          }
          if (eventName === "tool_progress") { updatePhase("running_tool"); addLog("Инструмент", `${String(payload.tool ?? "tool")} · ${String(payload.label ?? "")}`); return; }
          if (eventName === "tool_result" || eventName === "tool_update") {
            const serialized = JSON.stringify(payload);
            if (eventName === "tool_result" && payload.tool === "reply" && payload.status === "ok" && typeof payload.summary === "string") setText(payload.summary);
            const tooLarge = tooLargeDetails(payload, serialized);
            if (tooLarge) setLargeArtifact(tooLarge);
            addLog(eventName === "tool_result" ? "Результат инструмента" : "Инструмент", serialized.slice(0, 1200)); return;
          }
          if (eventName === "error" || payload.error) { streamFailed = true; setTurnStatus("failed"); setError(String(payload.error ?? JSON.stringify(payload))); addLog("Ошибка", String(payload.error ?? JSON.stringify(payload))); return; }
          const delta = payload.choices?.[0]?.delta?.content;
          if (typeof delta === "string") setText((current) => current + delta);
          else if (typeof payload.text === "string" && eventName !== "reasoning_progress") addLog(eventName, payload.text);
        } catch { addLog(eventName, data.slice(0, 1000)); }
      };
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/gu, "\n");
        let separator = buffer.indexOf("\n\n");
        while (separator >= 0) { processFrame(buffer.slice(0, separator)); buffer = buffer.slice(separator + 2); separator = buffer.indexOf("\n\n"); }
      }
      const tail = decoder.decode(); if (tail) buffer += tail; if (buffer.trim()) processFrame(buffer);
      setTurnStatus(streamFailed ? "failed" : "completed");
      updatePhase(streamFailed ? "failed" : "completed");
      setTurnFinishedAt(Date.now());
    } catch (cause) {
      const cancelled = cause instanceof DOMException && cause.name === "AbortError";
      setTurnFinishedAt(Date.now());
      if (!cancelled) { setTurnStatus("failed"); updatePhase("failed"); setError(cause instanceof Error ? cause.message : "Atomic Agent failed."); }
      else { setTurnStatus("cancelled"); updatePhase("cancelled"); }
    } finally {
      abortRef.current = null;
      let stillRunning = false;
      try {
        const response = await fetch(`/api/atomic-agent/turns/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (response.ok) {
          const payload = await response.json() as { turn?: TurnRecord };
          if (payload.turn) { applyTurnSnapshot(payload.turn); stillRunning = payload.turn.status === "running"; }
        }
      } catch { /* The polling effect can reconnect after a transient local network failure. */ }
      setBusy(stillRunning); submitLockRef.current = stillRunning;
      if (stillRunning) { activeTurnRef.current = id; window.localStorage.setItem(ACTIVE_TURN_KEY, id); }
      else { activeTurnRef.current = ""; window.localStorage.removeItem(ACTIVE_TURN_KEY); }
      setLastHeartbeat(Date.now()); void refreshHistory();
    }
  }

  async function cancelTurn() {
    const id = activeTurnRef.current || turnId;
    if (!id || cancelPending) return;
    setCancelPending(true); setError("");
    try {
      const response = await fetch(`/api/atomic-agent/turns/${encodeURIComponent(id)}/cancel`, { method: "POST", cache: "no-store" });
      const payload = await response.json() as { cancelled?: boolean; active?: boolean; turn?: TurnRecord; error?: string };
      if (!response.ok) throw new Error(payload.error ?? `Cancel failed: HTTP ${response.status}`);
      if (payload.turn) applyTurnSnapshot(payload.turn);
      if (payload.cancelled) { setTurnStatus("cancelled"); updatePhase("cancelled"); setTurnFinishedAt(Date.now()); abortRef.current?.abort(); }
      else if (!payload.active) { setBusy(false); submitLockRef.current = false; activeTurnRef.current = ""; window.localStorage.removeItem(ACTIVE_TURN_KEY); }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Cancel request failed.");
    } finally { setCancelPending(false); }
  }

  async function openHistory(id: string) {
    try {
      const response = await fetch(`/api/atomic-agent/turns/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`Could not load turn history: HTTP ${response.status}`);
      const payload = await response.json() as { turn?: TurnRecord };
      if (payload.turn) setHistoryDetail(payload.turn);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open history item."); }
  }

  async function resolveApproval(item: Approval, decision: string) {
    const approvalId = item.approvalId ?? item.id; if (!approvalId) return;
    try { const response = await fetch("/api/atomic-agent/approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvalId, decision, reason: "User resolved in MMSS Atomic Agent panel." }) }); if (!response.ok) throw new Error(`Approval response: HTTP ${response.status}`); setApprovals((current) => current.filter((entry) => (entry.approvalId ?? entry.id) !== approvalId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not resolve approval."); }
  }

  async function answerQuestion(item: Approval) {
    const questionId = item.questionId ?? item.approvalId ?? item.id; if (!questionId || !answer.trim()) return;
    const response = await fetch("/api/atomic-agent/approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questionId, answer: answer.trim() }) });
    if (!response.ok) { setError(`Question response: HTTP ${response.status}`); return; }
    setApprovals((current) => current.filter((entry) => entry !== item)); setAnswer("");
  }

  async function connectMcp() {
    setConnecting(true); setError("");
    try { const response = await fetch("/api/atomic-agent/connect", { method: "POST" }); const result = await response.json() as { error?: string; message?: string }; if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`); addLog("MCP", result.message ?? "Configuration updated"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "MCP registration failed."); }
    finally { setConnecting(false); }
  }

  function resetSession() { if (busy) return; const id = newSessionId(); window.localStorage.setItem(SESSION_KEY, id); setSessionId(id); setText(""); setLog([]); setApprovals([]); setTurnId(""); setTurnStatus(null); setPhase("starting"); }
  function applyPreset(task: string) { setMessage(task); taskFieldRef.current?.focus(); }
  const turnElapsed = turnStartedAt ? now - turnStartedAt : 0;
  const phaseElapsed = phaseStartedAt ? now - phaseStartedAt : 0;
  const heartbeatAlive = busy && lastHeartbeat > 0 && now - lastHeartbeat < 6000;

  return <main className="mx-auto w-full max-w-6xl space-y-4 p-4" data-testid="atomic-agent-page">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-cyan-400/20 bg-card p-4">
      <div><div className="flex items-center gap-2 text-lg font-semibold"><Bot className="size-5 text-cyan-300" /> Atomic Agent · MMSS executor</div><p className="mt-1 max-w-3xl text-sm text-muted-foreground">Задача проходит через runtime Atomic Agent и ограниченные MMSS MCP-инструменты. Atomic Chat служит модельным backend, Laya выбирает только типизированный вариант, Embedding ищет по отдельной справке.</p></div>
      <div className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${status === null ? "border-border text-muted-foreground" : status.connected ? "border-emerald-400/30 text-emerald-300" : "border-amber-400/30 text-amber-200"}`}><span className={`size-2 rounded-full ${status === null ? "bg-muted-foreground" : status.connected ? "bg-emerald-400" : "bg-amber-400"}`} />{status === null ? "Runtime не проверен" : status.connected ? `Runtime online${status.version ? ` · ${status.version}` : ""}` : "Runtime offline"}</div>
      <div className="flex w-full flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={checkingStatus} aria-busy={checkingStatus} onClick={() => void refreshStatus()}><Activity className={`size-4 ${checkingStatus ? "animate-pulse" : ""}`} /> {checkingStatus ? "Проверяю runtime…" : "Проверить runtime"}</Button>
        <Button variant="outline" size="sm" disabled={!status?.connected || connecting} onClick={() => void connectMcp()}>{connecting ? <LoaderCircle className="size-4 animate-spin" /> : <PlugZap className="size-4" />} Подключить MMSS MCP</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={resetSession}>Новая сессия</Button>
        {status?.connected && typeof status.capabilities?.agent?.approvalLevel === "number" ? <span className="inline-flex items-center gap-1 self-center text-xs text-muted-foreground"><ShieldCheck className="size-3.5" /> Approval level {status.capabilities.agent.approvalLevel}</span> : null}
      </div>
      {status?.error ? <p className="w-full text-xs text-amber-200">{status.error} · Проверьте, что локальный Atomic Agent serve запущен и серверный ATOMIC_AGENT_API_KEY задан.</p> : null}
      {statusCheckedAt ? <p className="w-full text-xs text-muted-foreground" role="status" aria-live="polite">{checkingStatus ? "Проверка runtime выполняется…" : `Последняя проверка: ${statusCheckedAt} · ${status?.connected ? "runtime доступен" : "runtime недоступен"}`}</p> : null}
      <p className="w-full text-xs text-muted-foreground">После «Подключить MMSS MCP» конфигурация сохраняется в Atomic Agent; для загрузки новых MCP-инструментов нужен перезапуск его runtime. HTTP ключи остаются только на сервере.</p>
    </header>

    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="mb-3 font-semibold">Задача</h2>
          <form onSubmit={(event) => void runTurn(event)} className="space-y-3">
            <label className="sr-only" htmlFor="atomic-agent-message">Задача для Atomic Agent</label>
            <textarea ref={taskFieldRef} id="atomic-agent-message" className="min-h-32 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" maxLength={8000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Выберите задание справа или напишите своё. Проверка runtime выполняется только по кнопке." disabled={busy} />
            <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={!status?.connected || busy || !message.trim()}><Send className="size-4" /> {busy ? "Atomic Agent выполняет задачу…" : "Передать задачу агенту"}</Button>{busy ? <Button type="button" variant="outline" disabled={cancelPending} onClick={() => void cancelTurn()}>{cancelPending ? <LoaderCircle className="size-4 animate-spin" /> : <X className="size-4" />} {cancelPending ? "Останавливаю…" : "Остановить"}</Button> : null}<span className="text-xs text-muted-foreground">Сессия: {sessionId.slice(0, 18)}… · не более одного активного turn из MMSS</span></div>
          </form>
          {busy ? <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-cyan-400/20 bg-cyan-950/10 p-2 text-xs" role="status" aria-live="polite"><span className={`size-2 rounded-full ${heartbeatAlive ? "animate-pulse bg-emerald-400" : "bg-amber-400"}`} />{heartbeatAlive ? "Связь с сервером активна" : "Ожидание heartbeat сервера"}<span>{phaseLabel(phase)} · {formatDuration(phaseElapsed)}</span><span>Весь запуск · {formatDuration(turnElapsed)}</span></div> : null}
          {turnStatus && !busy ? <p className="mt-3 rounded-md border border-border bg-background/50 p-2 text-sm" role="status" aria-live="polite">{statusLabel(turnStatus)} · {turnStartedAt ? formatDuration((turnStatus === "running" ? now : turnFinishedAt || now) - turnStartedAt) : "—"}{turnStatus === "running" ? ` · фаза ${phaseLabel(phase)}` : ""}</p> : null}
          {error ? <p role="alert" className="mt-3 flex items-start gap-2 rounded border border-red-400/30 bg-red-950/20 p-2 text-sm text-red-200"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</p> : null}
        </section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ответ агента</h2><div className="min-h-24 whitespace-pre-wrap break-words text-sm">{text || <span className="text-muted-foreground">Ответ появится после отправки задачи.</span>}</div></section>
        {largeArtifact ? <section className="rounded-xl border border-amber-400/30 bg-amber-950/10 p-4" role="status"><h2 className="mb-2 font-semibold text-amber-200">Артефакт слишком большой для контекста модели</h2><p className="mb-3 text-sm">Можно продолжить только с метаданными, не загружая содержимое в контекст. Ссылка доступна отдельно.</p><div className="flex flex-wrap gap-2">{largeArtifact.downloadUrl ? <a className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-accent" href={largeArtifact.downloadUrl} target="_blank" rel="noreferrer"><Download className="size-4" /> Скачать артефакт</a> : null}{largeArtifact.runId ? <span className="self-center text-xs text-muted-foreground">Run {largeArtifact.runId}</span> : null}{largeArtifact.artifactId ? <span className="self-center text-xs text-muted-foreground">Artifact {largeArtifact.artifactId}</span> : null}<Button type="button" variant="outline" onClick={() => setMessage(`Для Run ${largeArtifact.runId ?? ""} и artifact ${largeArtifact.artifactId ?? ""} используй run_inspector_list_artifacts для метаданных. Не загружай содержимое целиком; при необходимости используй run_inspector_read_paths только для конкретных путей с лимитом.`)}>Использовать только метаданные</Button></div></section> : null}
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ход выполнения</h2>{log.length ? <ol className="max-h-80 space-y-2 overflow-auto">{displayLogItems(log).map((item, index) => <li key={`${item.at}-${index}`}><LogEventView item={item} /></li>)}</ol> : <p className="text-sm text-muted-foreground">Tool progress и промежуточные события появятся здесь.</p>}</section>
      </div>
      <aside className="space-y-4">
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Быстрые задания</h2><div className="space-y-2">{ATOMIC_AGENT_TASK_PRESETS.map((preset) => <Button key={preset.id} type="button" variant="outline" className="w-full justify-start text-left" disabled={busy} onClick={() => { setHistoryDetail(null); setLargeArtifact(null); applyPreset(preset.task); }}>{preset.label}</Button>)}</div><p className="mt-3 text-xs text-muted-foreground">Нажатие вставляет текст в поле «Задача»; отправка остаётся отдельным действием.</p></section>
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-semibold">История запусков</h2><Button type="button" variant="ghost" size="sm" onClick={() => void refreshHistory()}><Activity className="size-3.5" /> Обновить</Button></div>
          {historyDetail ? <div className="space-y-3"><Button type="button" variant="outline" size="sm" onClick={() => setHistoryDetail(null)}>← Назад к истории</Button><div><div className="font-medium">{statusLabel(historyDetail.status)}</div><p className="text-xs text-muted-foreground">{formatDate(historyDetail.startedAt)} · {historyDetail.finishedAt ? formatDuration(Date.parse(historyDetail.finishedAt) - Date.parse(historyDetail.startedAt)) : "выполняется"}</p><p className="mt-1 break-all text-[10px] text-muted-foreground">Turn: {historyDetail.turnId}</p></div><p className="whitespace-pre-wrap break-words text-sm">{historyDetail.task}</p>{historyDetail.error ? <p className="text-xs text-red-200">{historyDetail.error}</p> : null}<div className="flex flex-wrap gap-2 text-xs text-muted-foreground">{historyDetail.metadata.runId ? <span>Run: {historyDetail.metadata.runId}</span> : null}{historyDetail.metadata.artifactId ? <span>Artifact: {historyDetail.metadata.artifactId}</span> : null}{safeArtifactUrl(historyDetail.metadata.downloadUrl) ? <a className="underline" href={safeArtifactUrl(historyDetail.metadata.downloadUrl)} target="_blank" rel="noreferrer">Открыть артефакт</a> : null}</div><div className="max-h-44 space-y-1 overflow-auto">{displayLogItems(historyDetail.events).map((item, index) => <LogEventView key={`${item.at}-${index}`} item={item} compact />)}</div><section className="rounded border border-border bg-background/50 p-2"><h3 className="mb-1 text-xs font-semibold">Ответ агента</h3><p className="whitespace-pre-wrap break-words text-xs">{historyDetail.answer || "Ответ не сохранён."}</p></section></div> : <div className="max-h-80 space-y-2 overflow-auto">{history.length ? history.map((turn) => <button key={turn.turnId} type="button" className="w-full rounded-md border border-border/70 bg-background/40 p-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void openHistory(turn.turnId)}><span className="flex items-center justify-between gap-2 text-xs"><strong>{statusLabel(turn.status)}</strong><time className="text-muted-foreground">{formatDate(turn.startedAt)}</time></span><span className="mt-1 block line-clamp-2 text-sm">{turn.task}</span>{turn.error ? <span className="mt-1 block line-clamp-1 text-xs text-red-200">{turn.error}</span> : null}</button>) : <p className="text-sm text-muted-foreground">Запусков пока нет.</p>}</div>}
          <p className="mt-2 text-[11px] text-muted-foreground">История только для просмотра. Кэш браузера синхронизируется с локальной историей сервера.</p>
        </section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ожидают решения</h2>{approvals.length ? <div className="space-y-3">{approvals.map((item, index) => {
          const id = item.approvalId ?? item.id ?? String(index); const question = item.category === "user_question" || Boolean(item.question || item.prompt);
          return <article key={id} className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-950/10 p-3"><p className="text-sm font-medium">{String(item.question ?? item.prompt ?? item.label ?? item.tool ?? "Atomic Agent requests approval")}</p><pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted-foreground">{JSON.stringify(item.arguments ?? item, null, 2).slice(0, 1800)}</pre>{question ? <><input className="h-9 w-full rounded border border-border bg-background px-2 text-sm" aria-label="Ответ Atomic Agent" value={answer} onChange={(event) => setAnswer(event.target.value)} /><Button size="sm" onClick={() => void answerQuestion(item)} disabled={!answer.trim()}>Ответить</Button></> : <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void resolveApproval(item, "allow-once")}><Check className="size-3.5" />Разрешить один раз</Button><Button size="sm" variant="outline" onClick={() => void resolveApproval(item, "deny")}>Отклонить</Button></div>}</article>;
        })}</div> : <p className="text-sm text-muted-foreground">Активных запросов разрешения нет.</p>}</section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-2 font-semibold">Границы действия</h2><ul className="space-y-2 text-xs text-muted-foreground"><li>• Поиск аудио — только в разрешённой папке и сохранённых assets.</li><li>• Сценарии и результаты читаются из MMSS, а не выводятся из памяти модели.</li><li>• Подготовка не запускает Run; запуск проходит через отдельный approval Atomic Agent.</li><li>• Параметрический каталог, индексы, векторы и модели не изменяются.</li><li>• Готовность подтверждается только Run status и фактическими артефактами.</li></ul></section>
      </aside>
    </section>
  </main>;
}
