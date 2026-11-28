"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Bot, Check, CircleAlert, LoaderCircle, PlugZap, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

type RuntimeStatus = { connected: boolean; version?: string; error?: string; capabilities?: { agent?: { approvalLevel?: number; tools?: unknown[] } } };
type Approval = { approvalId?: string; id?: string; category?: string; tool?: string; label?: string; name?: string; arguments?: unknown; questionId?: string; prompt?: string; question?: string; [key: string]: unknown };
type LogItem = { kind: string; text: string; at: string };
const SESSION_KEY = "mmss.atomic-agent.session.v1";

function newSessionId() { return `mmss-${crypto.randomUUID()}`; }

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
  const abortRef = useRef<AbortController | null>(null);

  const refreshStatus = useCallback(async () => {
    setCheckingStatus(true);
    try {
      const response = await fetch("/api/atomic-agent/status", { cache: "no-store" });
      const result = await response.json() as RuntimeStatus;
      setStatus(response.ok ? result : { connected: false, error: result.error ?? `Status check failed: HTTP ${response.status}` });
    } catch (cause) {
      setStatus({ connected: false, error: cause instanceof Error ? cause.message : "Status unavailable" });
    } finally {
      setStatusCheckedAt(new Date().toLocaleTimeString());
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    let id = window.localStorage.getItem(SESSION_KEY);
    if (!id) { id = newSessionId(); window.localStorage.setItem(SESSION_KEY, id); }
    const sessionTimer = window.setTimeout(() => setSessionId(id), 0);
    const statusTimer = window.setTimeout(() => void refreshStatus(), 0);
    const interval = window.setInterval(() => void refreshStatus(), 10000);
    return () => { window.clearTimeout(sessionTimer); window.clearTimeout(statusTimer); window.clearInterval(interval); };
  }, [refreshStatus]);

  useEffect(() => {
    if (!status?.connected) return;
    const events = new EventSource("/api/atomic-agent/approvals");
    const onApproval = (event: MessageEvent<string>) => {
      try { const payload = JSON.parse(event.data) as Approval; setApprovals((current) => [...current.filter((item) => item.approvalId !== payload.approvalId), payload]); }
      catch { /* Ignore malformed or non-approval events. */ }
    };
    events.addEventListener("approval_request", onApproval as EventListener);
    events.onerror = () => events.close();
    return () => events.close();
  }, [status?.connected]);

  const addLog = (kind: string, value: string) => setLog((current) => [...current.slice(-79), { kind, text: value, at: new Date().toLocaleTimeString() }]);

  async function runTurn(event: React.FormEvent) {
    event.preventDefault();
    const requestText = message.trim();
    if (!requestText || !sessionId || busy) return;
    setBusy(true); setError(""); setText(""); setLog([]); setMessage("");
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const response = await fetch("/api/atomic-agent/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: requestText, sessionId }), signal: controller.signal });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error ?? `Atomic Agent request failed: HTTP ${response.status}`);
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      const processFrame = (frame: string) => {
        if (!frame.trim()) return;
        const eventName = frame.split("\n").find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "message";
        const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        if (!data || data === "[DONE]") return;
        try {
          const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: unknown } }>; text?: unknown; tool?: unknown; label?: unknown; error?: unknown; category?: unknown; [key: string]: unknown };
          if (eventName === "tool_progress") { addLog("Инструмент", `${String(payload.tool ?? "tool")} · ${String(payload.label ?? "")}`); return; }
          if (eventName === "tool_result" || eventName === "tool_update") { addLog("Результат инструмента", JSON.stringify(payload).slice(0, 1200)); return; }
          if (eventName === "progress_note" || eventName === "turn_phase") { addLog(eventName, String(payload.text ?? payload.phase ?? JSON.stringify(payload)).slice(0, 1200)); return; }
          if (eventName === "error" || payload.error) { addLog("Ошибка", String(payload.error ?? JSON.stringify(payload))); return; }
          const delta = payload.choices?.[0]?.delta?.content;
          if (typeof delta === "string") setText((current) => current + delta);
          else if (typeof payload.text === "string" && eventName !== "reasoning_progress") addLog(eventName, payload.text);
        } catch { addLog(eventName, data.slice(0, 1000)); }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let separator = buffer.indexOf("\n\n");
        while (separator >= 0) { processFrame(buffer.slice(0, separator)); buffer = buffer.slice(separator + 2); separator = buffer.indexOf("\n\n"); }
      }
      if (buffer.trim()) processFrame(buffer);
      await refreshStatus();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Atomic Agent failed.");
    } finally { abortRef.current = null; setBusy(false); }
  }

  async function resolveApproval(item: Approval, decision: string) {
    const approvalId = item.approvalId ?? item.id;
    if (!approvalId) return;
    try {
      const response = await fetch("/api/atomic-agent/approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvalId, decision, reason: "User resolved in MMSS Atomic Agent panel." }) });
      if (!response.ok) throw new Error(`Approval response: HTTP ${response.status}`);
      setApprovals((current) => current.filter((entry) => (entry.approvalId ?? entry.id) !== approvalId));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not resolve approval."); }
  }

  async function answerQuestion(item: Approval) {
    const questionId = item.questionId ?? item.approvalId ?? item.id;
    if (!questionId || !answer.trim()) return;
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

  function resetSession() { const id = newSessionId(); window.localStorage.setItem(SESSION_KEY, id); setSessionId(id); setText(""); setLog([]); setApprovals([]); }

  return <main className="mx-auto w-full max-w-6xl space-y-4 p-4" data-testid="atomic-agent-page">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-cyan-400/20 bg-card p-4">
      <div><div className="flex items-center gap-2 text-lg font-semibold"><Bot className="size-5 text-cyan-300" /> Atomic Agent · MMSS executor</div><p className="mt-1 max-w-3xl text-sm text-muted-foreground">Задача проходит через runtime Atomic Agent и ограниченные MMSS MCP-инструменты. Atomic Chat служит модельным backend, Laya выбирает только типизированный вариант, Embedding ищет по отдельной справке.</p></div>
      <div className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${status?.connected ? "border-emerald-400/30 text-emerald-300" : "border-amber-400/30 text-amber-200"}`}><span className={`size-2 rounded-full ${status?.connected ? "bg-emerald-400" : "bg-amber-400"}`} />{status?.connected ? `Runtime online${status.version ? ` · ${status.version}` : ""}` : "Runtime offline"}</div>
      <div className="flex w-full flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={checkingStatus} aria-busy={checkingStatus} onClick={() => void refreshStatus()}><Activity className={`size-4 ${checkingStatus ? "animate-pulse" : ""}`} /> {checkingStatus ? "Проверяю runtime…" : "Проверить runtime"}</Button>
        <Button variant="outline" size="sm" disabled={!status?.connected || connecting} onClick={() => void connectMcp()}>{connecting ? <LoaderCircle className="size-4 animate-spin" /> : <PlugZap className="size-4" />} Подключить MMSS MCP</Button>
        <Button variant="ghost" size="sm" onClick={resetSession}>Новая сессия</Button>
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
            <textarea id="atomic-agent-message" className="min-h-32 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" maxLength={8000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Например: найди последний ещё не обработанный файл из разрешённой папки, покажи сценарий и проверку готовности. Не запускай без моего явного подтверждения." />
            <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={!status?.connected || busy || !message.trim()}><Send className="size-4" /> {busy ? "Atomic Agent выполняет задачу…" : "Передать задачу агенту"}</Button>{busy ? <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}>Остановить ожидание</Button> : null}<span className="text-xs text-muted-foreground">Сессия: {sessionId.slice(0, 18)}… · не более одного активного turn из MMSS</span></div>
          </form>
          {error ? <p role="alert" className="mt-3 flex items-start gap-2 rounded border border-red-400/30 bg-red-950/20 p-2 text-sm text-red-200"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</p> : null}
        </section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ответ агента</h2><div className="min-h-24 whitespace-pre-wrap text-sm">{text || <span className="text-muted-foreground">Ответ появится после отправки задачи.</span>}</div></section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ход выполнения</h2>{log.length ? <ol className="max-h-80 space-y-2 overflow-auto">{log.map((item, index) => <li key={`${item.at}-${index}`} className="rounded border border-border/70 bg-background/50 p-2"><div className="mb-1 flex gap-2 text-[11px] text-muted-foreground"><time>{item.at}</time><strong>{item.kind}</strong></div><pre className="whitespace-pre-wrap break-words font-sans text-xs">{item.text}</pre></li>)}</ol> : <p className="text-sm text-muted-foreground">Tool progress и промежуточные события появятся здесь.</p>}</section>
      </div>
      <aside className="space-y-4">
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 font-semibold">Ожидают решения</h2>{approvals.length ? <div className="space-y-3">{approvals.map((item, index) => {
          const id = item.approvalId ?? item.id ?? String(index);
          const question = item.category === "user_question" || Boolean(item.question || item.prompt);
          return <article key={id} className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-950/10 p-3"><p className="text-sm font-medium">{String(item.question ?? item.prompt ?? item.label ?? item.tool ?? "Atomic Agent requests approval")}</p><pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted-foreground">{JSON.stringify(item.arguments ?? item, null, 2).slice(0, 1800)}</pre>{question ? <><input className="h-9 w-full rounded border border-border bg-background px-2 text-sm" aria-label="Ответ Atomic Agent" value={answer} onChange={(event) => setAnswer(event.target.value)} /><Button size="sm" onClick={() => void answerQuestion(item)} disabled={!answer.trim()}>Ответить</Button></> : <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void resolveApproval(item, "allow-once")}><Check className="size-3.5" />Разрешить один раз</Button><Button size="sm" variant="outline" onClick={() => void resolveApproval(item, "deny")}>Отклонить</Button></div>}</article>;
        })}</div> : <p className="text-sm text-muted-foreground">Активных запросов разрешения нет.</p>}</section>
        <section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-2 font-semibold">Границы действия</h2><ul className="space-y-2 text-xs text-muted-foreground"><li>• Поиск аудио — только в разрешённой папке и сохранённых assets.</li><li>• Сценарии и результаты читаются из MMSS, а не выводятся из памяти модели.</li><li>• Подготовка не запускает Run; запуск проходит через отдельный approval Atomic Agent.</li><li>• Параметрический каталог, индексы, векторы и модели не изменяются.</li><li>• Готовность подтверждается только Run status и фактическими артефактами.</li></ul></section>
      </aside>
    </section>
  </main>;
}
