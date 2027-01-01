"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Check, Loader2, Mic, Play, RefreshCw, Search, Sparkles } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toNeedleToolDefinition } from "@/lib/needle/tool-definition";
import { NEEDLE_SYSTEM_PROMPT } from "@/lib/needle/system-prompt";

type ToolProfile = "read" | "actions" | "app";
type ToolCategory = "read" | "prepare" | "write" | "run";
type CatalogTool = { id: string; profile: ToolProfile; name: string; cactusName: string; title: string; description: string; inputSchema: Record<string, unknown>; category: ToolCategory };
type WorkerReply = { id?: number; result?: unknown; error?: string; type?: string };
type PendingReply = { resolve: (value: unknown) => void; reject: (error: Error) => void };
type ProposedCall = { key: string; name: string; args: Record<string, unknown> };
type SuppressedCall = { key: string; name: string; args: Record<string, unknown>; reason: string; executable: boolean; source: "needle" | "schema" };
type Proposal = { confidence: number | null; decodeTps: number | null; answer: string | null; calls: ProposedCall[]; suppressed: SuppressedCall[]; raw: unknown };
type PendingApproval = { toolId: string; commandId: string; approvalToken: string; arguments: Record<string, unknown> };

const queryPresets = [
  {
    label: "Prepare scenario",
    description: "Prepare brief_to_stage2 with a short sample Brief; readiness preview only.",
    query: 'Call prepare_automation_scenario with scenarioId "brief_to_stage2" and inputs {"brief":"A sparse, dark techno track with a steady pulse and evolving bass."}. Return the readiness preview only. Do not start a Run.',
  },
  {
    label: "Request start",
    description: "Create a pending start proposal for brief_to_stage2; leave approval to the UI user.",
    query: 'Call start_automation_scenario with scenarioId "brief_to_stage2" and inputs {"brief":"A sparse, dark techno track with a steady pulse and evolving bass."}. Create only a pending approval proposal. Do not confirm or start the Run.',
  },
  {
    label: "Search Runs · SPEZ",
    description: "Search Run records and artifact contents for SPEZ without supplying an ID.",
    query: 'Call list_run_artifacts with q "SPEZ" and no runId. Search across Run data and artifact contents. Return the actual Run IDs, artifact IDs, statuses, and matching paths. Do not invent IDs.',
  },
  {
    label: "Read artifact paths",
    description: "Replace the placeholder with an exact artifact ID from search results.",
    query: 'Call read_artifact_paths with id "[PASTE EXACT ARTIFACT ID HERE]" and paths ["description","data"]. Use only an exact ID returned by Run Inspector; do not invent one.',
  },
  {
    label: "Search one artifact",
    description: "Replace the placeholder with an exact artifact ID from search results.",
    query: 'Call search_artifact with id "[PASTE EXACT ARTIFACT ID HERE]" and q "SPEZ". Use only an exact ID returned by Run Inspector; do not invent one.',
  },
] as const;

export function NeedleLauncher({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="fixed bottom-4 right-4 z-[110] inline-flex h-11 items-center gap-2 rounded-full border border-primary/40 bg-background/95 px-4 text-sm font-medium text-foreground shadow-xl backdrop-blur hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="Открыть Needle"><Sparkles className="size-4 text-primary" />Needle</button>;
}

export function NeedlePanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"idle" | "proposing" | "executing">("idle");
  const [executingCall, setExecutingCall] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogTool[]>([]);
  const [catalogStatus, setCatalogStatus] = useState<"idle" | "loading" | "loaded" | "error">("idle");
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<"all" | ToolProfile>("all");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [executions, setExecutions] = useState<Record<string, unknown>>({});
  const [pendingApprovals, setPendingApprovals] = useState<Record<string, PendingApproval>>({});
  const [error, setError] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<"idle" | "loading" | "ready">("idle");
  const needleWorkerRef = useRef<Worker | null>(null);
  const needlePendingRef = useRef(new Map<number, PendingReply>());
  const needleNextIdRef = useRef(0);
  const needleLoadedRef = useRef(false);
  const catalogRequestRef = useRef(false);

  const refreshCatalog = useCallback(async () => {
    if (catalogRequestRef.current) return;
    catalogRequestRef.current = true;
    setCatalogStatus("loading");
    setCatalogError(null);
    try {
      const response = await fetch("/api/needle/catalog", { cache: "no-store" });
      const result = await response.json() as { tools?: CatalogTool[]; error?: string };
      if (!response.ok || !Array.isArray(result.tools)) throw new Error(result.error ?? "Не удалось загрузить MCP-каталог.");
      needleWorkerRef.current?.terminate();
      needleWorkerRef.current = null;
      needleLoadedRef.current = false;
      setCatalog(result.tools);
      setCatalogStatus("loaded");
    } catch (caught) {
      setCatalogStatus("error");
      setCatalogError(caught instanceof Error ? caught.message : String(caught));
    } finally { catalogRequestRef.current = false; }
  }, []);

  useEffect(() => { if (open && catalogStatus === "idle") void refreshCatalog(); }, [open, catalogStatus, refreshCatalog]);
  useEffect(() => () => {
    needleWorkerRef.current?.terminate();
    needlePendingRef.current.forEach((pending) => pending.reject(new Error("Needle worker stopped.")));
    needlePendingRef.current.clear();
  }, []);

  const getNeedleWorker = () => {
    if (needleWorkerRef.current) return needleWorkerRef.current;
    const worker = new Worker("/api/cactus/worker", { name: "mmss-needle" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const data = event.data;
      if (typeof data.id !== "number") return;
      const pending = needlePendingRef.current.get(data.id);
      if (!pending) return;
      needlePendingRef.current.delete(data.id);
      if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.result);
    };
    worker.onerror = () => {
      needlePendingRef.current.forEach((pending) => pending.reject(new Error("Needle worker failed.")));
      needlePendingRef.current.clear();
      needleLoadedRef.current = false;
      setEngineStatus("idle");
      worker.terminate();
      needleWorkerRef.current = null;
    };
    needleWorkerRef.current = worker;
    return worker;
  };

  const needleRpc = (type: string, payload: Record<string, unknown> = {}) => new Promise<unknown>((resolve, reject) => {
    const worker = getNeedleWorker();
    const id = ++needleNextIdRef.current;
    needlePendingRef.current.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...payload });
  });

  const propose = async () => {
    if (!query.trim() || !catalog.length || catalogStatus !== "loaded") return;
    setError(null);
    setProposal(null);
    setExecutions({});
    setBusy("proposing");
    try {
      setEngineStatus("loading");
      getNeedleWorker();
      if (!needleLoadedRef.current) {
        await needleRpc("load", { mode: "needle" });
        const tools = catalog.map(toNeedleToolDefinition);
        await needleRpc("init", { tools: JSON.stringify(tools), system: NEEDLE_SYSTEM_PROMPT });
        needleLoadedRef.current = true;
      } else {
        await needleRpc("reset");
      }
      setEngineStatus("ready");
      const output = await needleRpc("complete", { text: query.trim(), maxNewTokens: Math.min(4096, Math.max(512, Math.ceil(query.length / 2))) });
      setProposal(parseProposal(output, catalog));
    } catch (caught) {
      setEngineStatus("idle");
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally { setBusy("idle"); }
  };

  const execute = async (call: ProposedCall) => {
    const tool = catalog.find((item) => item.cactusName === call.name);
    if (!tool) { setError(`Вызов ${call.name} отсутствует в текущем каталоге.`); return; }
    setError(null);
    setBusy("executing");
    setExecutingCall(call.key);
    try {
      const response = await fetch("/api/needle/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userApproved: true, toolId: tool.id, arguments: call.args }),
      });
      const result = await response.json() as { error?: string; result?: unknown; status?: string; toolId?: string; commandId?: string; approvalToken?: string; arguments?: Record<string, unknown> };
      if (!response.ok) throw new Error(result.error ?? `Не удалось выполнить ${tool.title}.`);
      if (result.status === "pending_approval" && result.toolId && result.commandId && result.approvalToken && result.arguments) {
        setPendingApprovals((current) => ({ ...current, [call.key]: { toolId: result.toolId!, commandId: result.commandId!, approvalToken: result.approvalToken!, arguments: result.arguments! } }));
      } else setExecutions((current) => ({ ...current, [call.key]: result.result }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally { setBusy("idle"); setExecutingCall(null); }
  };

  const confirmStart = async (call: ProposedCall) => {
    const approval = pendingApprovals[call.key];
    if (!approval) return;
    setError(null);
    setBusy("executing");
    setExecutingCall(call.key);
    try {
      const response = await fetch("/api/needle/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userConfirmed: true, ...approval }),
      });
      const result = await response.json() as { error?: string } & Record<string, unknown>;
      if (!response.ok) throw new Error(result.error ?? "Подтверждение запуска не принято.");
      setExecutions((current) => ({ ...current, [call.key]: result }));
      setPendingApprovals((current) => { const next = { ...current }; delete next[call.key]; return next; });
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setBusy("idle"); setExecutingCall(null); }
  };

  const visibleTools = catalog.filter((tool) => {
    const matchesProfile = catalogFilter === "all" || tool.profile === catalogFilter;
    const text = `${tool.name} ${tool.title} ${tool.description}`.toLocaleLowerCase();
    return matchesProfile && text.includes(catalogSearch.toLocaleLowerCase());
  });

  const applyQueryPreset = (value: string) => {
    setQuery(value);
    setProposal(null);
    setExecutions({});
    setError(null);
  };

  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="right" className="z-[120] w-[min(100vw,1360px)] overflow-y-auto sm:max-w-none">
      <SheetHeader className="border-b border-border px-6 py-5 pr-14">
        <div className="flex items-center gap-2"><Sparkles className="size-5 text-primary" /><SheetTitle>Needle · MMSS</SheetTitle></div>
        <SheetDescription>Пять универсальных инструментов Automation и Run Inspector. Needle только предлагает вызовы; запуск требует отдельного подтверждения.</SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 gap-4 p-4 xl:grid-cols-[minmax(245px,0.82fr)_minmax(280px,0.95fr)_minmax(340px,1.15fr)]">
        <section className="flex min-h-[520px] flex-col overflow-hidden rounded-lg border border-border bg-card/40">
          <div className="space-y-3 border-b border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <div><h3 className="text-sm font-semibold">Каталог инструментов</h3><p className="mt-0.5 text-[11px] text-muted-foreground">Всего: {catalog.length} · только утверждённые операции</p></div>
              <button type="button" onClick={() => void refreshCatalog()} disabled={catalogStatus === "loading"} className="rounded-md border border-border p-2 text-muted-foreground hover:bg-accent disabled:opacity-50" aria-label="Обновить каталог"><RefreshCw className={`size-3.5 ${catalogStatus === "loading" ? "animate-spin" : ""}`} /></button>
            </div>
            <label className="flex h-8 items-center gap-2 rounded-md border border-border bg-background px-2"><Search className="size-3.5 text-muted-foreground" /><input value={catalogSearch} onChange={(event) => setCatalogSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent text-xs outline-none" placeholder="Фильтр каталога" aria-label="Фильтр каталога" /></label>
            <div className="flex flex-wrap gap-1">{(["all", "read", "actions", "app"] as const).map((filter) => <button key={filter} type="button" onClick={() => setCatalogFilter(filter)} className={`rounded-full border px-2 py-1 text-[10px] ${catalogFilter === filter ? "border-primary/50 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent"}`}>{filter === "all" ? "Все" : filter}</button>)}</div>
          </div>
          {catalogStatus === "loading" ? <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />Загружаю live MCP schemas…</div> : null}
          {catalogStatus === "error" ? <div className="m-3 rounded-md border border-destructive/40 p-3 text-xs text-destructive">{catalogError}</div> : null}
          {catalogStatus === "loaded" ? <div className="flex-1 space-y-2 overflow-y-auto p-2">
            {visibleTools.map((tool) => <article key={tool.id} className="rounded-md border border-border bg-background p-2.5">
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="break-all font-mono text-[11px] font-semibold">{tool.name}</div><div className="mt-0.5 text-[10px] text-muted-foreground">{tool.title}</div></div><span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] uppercase ${tool.category === "read" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : tool.category === "prepare" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : tool.category === "run" ? "bg-red-500/10 text-red-700 dark:text-red-300" : "bg-orange-500/10 text-orange-700 dark:text-orange-300"}`}>{tool.category}</span></div>
              <p className="mt-2 line-clamp-4 text-[10px] leading-relaxed text-muted-foreground">{tool.description}</p>
              <details className="mt-2"><summary className="cursor-pointer text-[10px] text-primary">Формат Defined tools для Needle</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[9px]">{JSON.stringify(toNeedleToolDefinition(tool), null, 2)}</pre></details>
            </article>)}
            {!visibleTools.length ? <div className="p-3 text-xs text-muted-foreground">Совпадений нет.</div> : null}
          </div> : null}
        </section>

        <section className="flex min-h-[520px] flex-col gap-4 rounded-lg border border-border bg-card/40 p-4">
          <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold">Запрос</h3><p className="mt-1 text-xs text-muted-foreground">{catalogStatus === "loaded" ? `Needle видит ${catalog.length} инструментов. Формулируйте запрос по-английски.` : "Ожидаю каталог MCP."}</p></div><WhistleButton value={query} onTranscript={setQuery} /></div>
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-muted-foreground">Пресеты запросов · клик только вставляет текст</div>
            <div className="flex flex-wrap gap-1.5">
              {queryPresets.map((preset) => <button
                key={preset.label}
                type="button"
                title={preset.description}
                aria-label={`Вставить пресет: ${preset.label}`}
                disabled={busy !== "idle"}
                onClick={() => applyQueryPreset(preset.query)}
                className="rounded-md border border-border bg-background px-2.5 py-1.5 text-[10px] font-medium text-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
              >{preset.label}</button>)}
            </div>
            <p className="text-[10px] text-muted-foreground">Для чтения или поиска одного артефакта замените placeholder на ID из результатов. Пресеты ничего не запускают.</p>
          </div>
          <textarea aria-label="Запрос для Needle" value={query} onChange={(event) => { setQuery(event.target.value); setProposal(null); setExecutions({}); }} placeholder="Введите запрос на английском…" maxLength={8000} className="min-h-44 flex-1 resize-y rounded-md border border-border bg-background px-3 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary" />
          <div className="flex flex-wrap items-center justify-between gap-3"><div className="text-xs text-muted-foreground">{query.length.toLocaleString()} / 8 000 · Needle: {engineStatus === "ready" ? "готов" : engineStatus === "loading" ? "загрузка модели" : "не загружен"}</div><button type="button" onClick={() => void propose()} disabled={!query.trim() || busy !== "idle" || catalogStatus !== "loaded"} className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{busy === "proposing" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Предложить</button></div>
        </section>

        <section className="flex min-h-[520px] flex-col gap-4 rounded-lg border border-border bg-card/40 p-4">
          <div><h3 className="text-sm font-semibold">Предложение и выполнение</h3><p className="mt-1 text-xs text-muted-foreground">Вызовы показаны как черновики. Никакой инструмент не исполняется самим Needle.</p></div>
          {!proposal && !error ? <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border text-sm text-muted-foreground">Введите запрос и нажмите «Предложить».</div> : null}
          {proposal ? <div className="space-y-3 overflow-y-auto">
            <div className="grid grid-cols-2 gap-2 text-xs"><Metric label="Уверенность" value={proposal.confidence === null ? "не сообщена" : `${(proposal.confidence * 100).toFixed(1)}%`} /><Metric label="Decode" value={proposal.decodeTps === null ? "—" : `${proposal.decodeTps.toFixed(1)} tok/s`} /></div>
            {proposal.answer ? <div className="whitespace-pre-wrap rounded-md border border-border bg-background p-3 text-xs">{proposal.answer}</div> : null}
            {proposal.calls.map((call) => {
              const tool = catalog.find((item) => item.cactusName === call.name);
              const result = executions[call.key];
              return <article key={call.key} className="rounded-md border border-primary/25 bg-background p-3">
                <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="break-all font-mono text-xs font-semibold">{call.name}</div><div className="mt-1 text-[10px] text-muted-foreground">{tool ? `${tool.profile} · ${tool.title}` : "Нет в актуальном каталоге"}</div></div><span className="rounded bg-primary/10 px-2 py-1 text-[9px] uppercase text-primary">предложено</span></div>
                <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[10px]">{JSON.stringify(call.args, null, 2)}</pre>
                <button type="button" onClick={() => void execute(call)} disabled={!tool || busy !== "idle" || result !== undefined || Boolean(pendingApprovals[call.key])} className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50">{executingCall === call.key ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}{tool?.category === "run" ? "Запросить подтверждение запуска" : tool?.category === "prepare" ? "Выполнить проверку готовности" : "Выполнить инструмент"}</button>
                {tool?.name === "start_automation_scenario" && pendingApprovals[call.key] ? <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3"><p className="text-xs font-semibold">Требуется подтверждение запуска</p><p className="mt-1 break-all font-mono text-[10px]">{pendingApprovals[call.key].commandId}</p><button type="button" onClick={() => void confirmStart(call)} disabled={busy !== "idle"} className="mt-2 inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">{executingCall === call.key ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}Подтвердить и запустить</button></div> : null}
                {result !== undefined ? <div className="mt-3"><div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-emerald-600"><Check className="size-3" />Ответ MMSS</div><pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[10px]">{JSON.stringify(result, null, 2)}</pre></div> : null}
              </article>;
            })}
            {proposal.suppressed.length ? <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3"><h4 className="text-xs font-semibold">Удержанные или отклонённые вызовы ({proposal.suppressed.length})</h4>{proposal.suppressed.map((call) => {
              const tool = catalog.find((item) => item.cactusName === call.name);
              return <article key={call.key} className="rounded border border-border bg-background p-2"><div className="font-mono text-[10px] font-semibold">{call.name}</div><p className="mt-1 text-[10px] text-muted-foreground">{call.reason}</p><pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[10px]">{JSON.stringify(call.args, null, 2)}</pre>{call.source === "needle" && call.executable && tool ? <button type="button" onClick={() => void execute({ key: call.key, name: call.name, args: call.args })} disabled={busy !== "idle" || executions[call.key] !== undefined} className="mt-2 inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 text-xs font-semibold text-foreground hover:bg-amber-500/15 disabled:cursor-not-allowed disabled:opacity-50">{executingCall === call.key ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}{tool.category === "prepare" ? "Вручную запустить проверку готовности" : tool.category === "run" ? "Запросить подтверждение запуска" : "Вручную выполнить инструмент"}</button> : null}{tool?.name === "start_automation_scenario" && pendingApprovals[call.key] ? <button type="button" onClick={() => void confirmStart({ key: call.key, name: call.name, args: call.args })} disabled={busy !== "idle"} className="mt-2 inline-flex h-9 w-full items-center justify-center rounded-md bg-amber-600 px-3 text-xs font-semibold text-white">Подтвердить и запустить</button> : null}{executions[call.key] !== undefined ? <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[10px]">{JSON.stringify(executions[call.key], null, 2)}</pre> : null}</article>;
            })}</div> : null}
            {!proposal.calls.length && !proposal.answer ? <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">Needle не вернул ни текст, ни вызов. Уточните запрос.</div> : null}
            <details><summary className="cursor-pointer text-[10px] text-muted-foreground">Полный ответ Needle</summary><pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-[9px]">{JSON.stringify(proposal.raw, null, 2)}</pre></details>
          </div> : null}
          {error ? <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">{error}</div> : null}
        </section>
      </div>
    </SheetContent>
  </Sheet>;
}

function parseProposal(raw: unknown, catalog: CatalogTool[]): Proposal {
  let parsed = raw;
  if (typeof raw === "string") { try { parsed = JSON.parse(raw) as unknown; } catch { return { confidence: null, decodeTps: null, answer: raw, calls: [], suppressed: [], raw }; } }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { confidence: null, decodeTps: null, answer: String(parsed ?? ""), calls: [], suppressed: [], raw };
  const value = parsed as Record<string, unknown>;
  const parsedCalls = Array.isArray(value.function_calls) ? value.function_calls.flatMap((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const call = item as Record<string, unknown>;
    if (typeof call.name !== "string") return [];
    let args: unknown = call.arguments;
    if (typeof args === "string") { try { args = JSON.parse(args) as unknown; } catch { args = {}; } }
    return [{ key: `${index}-${call.name}`, name: call.name, args: args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {} }];
  }) : [];
  const answer = typeof value.reasoning === "string" ? value.reasoning : typeof value.response === "string" ? value.response : typeof value.text === "string" ? value.text : null;
  const confidence = typeof value.confidence === "number" ? value.confidence : null;
  const decodeTps = typeof value.decode_tps === "number" ? value.decode_tps : null;
  const suppressed: SuppressedCall[] = Array.isArray(value.suppressed_calls) ? value.suppressed_calls.flatMap((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const call = item as Record<string, unknown>;
    if (typeof call.name !== "string") return [];
    let args: unknown = call.arguments;
    if (typeof args === "string") { try { args = JSON.parse(args) as unknown; } catch { args = {}; } }
    const normalizedArgs = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
    const tool = catalog.find((candidate) => candidate.cactusName === call.name);
    const issue = tool ? validateTopLevelArguments(normalizedArgs, toNeedleToolDefinition(tool).parameters) : "Tool is not present in the current catalog.";
    return [{ key: `held-${index}-${call.name}`, name: call.name, args: normalizedArgs, reason: issue ?? "Needle withheld this call. Review its arguments and approve it manually if it matches your request.", executable: !issue, source: "needle" as const }];
  }) : [];
  const calls: ProposedCall[] = [];
  for (const call of parsedCalls) {
    const tool = catalog.find((item) => item.cactusName === call.name);
    const issue = tool ? validateTopLevelArguments(call.args, toNeedleToolDefinition(tool).parameters) : "Tool is not present in the current catalog.";
    if (issue) suppressed.push({ key: `schema-${call.key}`, name: call.name, args: call.args, reason: issue, executable: false, source: "schema" });
    else calls.push(call);
  }
  return { confidence, decodeTps, answer, calls, suppressed, raw: parsed };
}

function validateTopLevelArguments(args: Record<string, unknown>, schema: Record<string, unknown>): string | null {
  return validateSchemaValue(args, schema, "arguments");
}

function validateSchemaValue(value: unknown, schema: Record<string, unknown>, path: string): string | null {
  const expected = schema.type;
  const allowedTypes = Array.isArray(expected) ? expected : typeof expected === "string" ? [expected] : [];
  const matchesType = (type: unknown) => type === "null" ? value === null
    : type === "object" ? Boolean(value && typeof value === "object" && !Array.isArray(value))
      : type === "array" ? Array.isArray(value)
        : type === "integer" ? typeof value === "number" && Number.isInteger(value)
          : type === "number" ? typeof value === "number" && Number.isFinite(value)
            : type === "string" ? typeof value === "string"
              : type === "boolean" ? typeof value === "boolean"
                : true;
  if (allowedTypes.length && !allowedTypes.some(matchesType)) return `${path} has the wrong type (expected ${allowedTypes.join(" or ")}).`;
  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => Object.is(candidate, value))) return `${path} is not an allowed value.`;
  if ("const" in schema && !Object.is(schema.const, value)) return `${path} does not match its required value.`;

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return `${path} is shorter than minLength.`;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return `${path} exceeds maxLength.`;
    if (typeof schema.pattern === "string") {
      try { if (!new RegExp(schema.pattern).test(value)) return `${path} does not match the required pattern.`; }
      catch { return `${path} uses an invalid pattern in its schema.`; }
    }
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) return `${path} is below minimum.`;
    if (typeof schema.maximum === "number" && value > schema.maximum) return `${path} exceeds maximum.`;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) return `${path} has fewer than minItems.`;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return `${path} exceeds maxItems.`;
    if (schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)) {
      for (let index = 0; index < value.length; index++) {
        const issue = validateSchemaValue(value[index], schema.items as Record<string, unknown>, `${path}[${index}]`);
        if (issue) return issue;
      }
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? schema.properties as Record<string, unknown>
      : {};
    const required = Array.isArray(schema.required) ? schema.required.filter((key): key is string => typeof key === "string") : [];
    const missing = required.filter((key) => !(key in record));
    if (missing.length) return `${path} is missing required parameter(s): ${missing.join(", ")}.`;
    const extras = Object.keys(record).filter((key) => !(key in properties));
    if (schema.additionalProperties === false && extras.length) return `${path} has undeclared parameter(s): ${extras.join(", ")}.`;
    for (const [key, child] of Object.entries(record)) {
      const childSchema = properties[key];
      if (!childSchema || typeof childSchema !== "object" || Array.isArray(childSchema)) continue;
      const issue = validateSchemaValue(child, childSchema as Record<string, unknown>, `${path}.${key}`);
      if (issue) return issue;
    }
  }
  return null;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-md border border-border bg-background p-3"><div className="text-muted-foreground">{label}</div><div className="mt-1 font-medium">{value}</div></div>;
}

function WhistleButton({ value, onTranscript }: { value: string; onTranscript: (value: string) => void }) {
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, PendingReply>());
  const nextIdRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loadedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "recording" | "transcribing">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    streamRef.current?.getTracks().forEach((track) => track.stop());
    workerRef.current?.terminate();
    pendingRef.current.forEach((pending) => pending.reject(new Error("Whistle worker stopped.")));
    pendingRef.current.clear();
  }, []);

  const getWorker = () => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker("/api/cactus/worker", { name: "mmss-whistle" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const data = event.data;
      if (typeof data.id !== "number") return;
      const pending = pendingRef.current.get(data.id);
      if (!pending) return;
      pendingRef.current.delete(data.id);
      if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.result);
    };
    worker.onerror = () => {
      pendingRef.current.forEach((pending) => pending.reject(new Error("Whistle worker failed.")));
      pendingRef.current.clear();
      loadedRef.current = false;
      worker.terminate();
      workerRef.current = null;
    };
    workerRef.current = worker;
    return worker;
  };

  const rpc = (type: string, payload: Record<string, unknown> = {}) => new Promise<unknown>((resolve, reject) => {
    const worker = getWorker();
    const id = ++nextIdRef.current;
    pendingRef.current.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...payload });
  });
  const stop = () => { if (recorderRef.current?.state === "recording") recorderRef.current.stop(); };

  const start = async () => {
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Этот браузер не поддерживает запись аудио.");
      setState("loading");
      getWorker();
      if (!loadedRef.current) { await rpc("load", { mode: "whistle" }); loadedRef.current = true; }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { setError("Не удалось записать аудио."); setState("idle"); stream.getTracks().forEach((track) => track.stop()); };
      recorder.onstop = async () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
        setState("transcribing");
        try {
          const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
          const length = Math.min(audio.length, 16000 * 30);
          const pcm = new Float32Array(length);
          for (let channel = 0; channel < audio.numberOfChannels; channel++) {
            const samples = audio.getChannelData(channel);
            for (let index = 0; index < length; index++) pcm[index] += samples[index] / audio.numberOfChannels;
          }
          const transcript = await rpc("transcribe", { pcm });
          const recognized = typeof transcript === "string" ? transcript.trim() : "";
          if (!recognized) throw new Error("Whistle не распознал речь.");
          onTranscript([value.trim(), recognized].filter(Boolean).join(" "));
        } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
        finally { setState("idle"); }
      };
      recorder.start(200);
      setState("recording");
      timerRef.current = window.setTimeout(stop, 30_000);
    } catch (caught) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setState("idle");
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return <div className="flex flex-col items-end gap-1">
    <button type="button" onClick={() => state === "recording" ? stop() : void start()} disabled={state === "loading" || state === "transcribing"} className={`inline-flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-medium ${state === "recording" ? "border-red-500/50 bg-red-500/10 text-red-500" : "border-border bg-background hover:bg-accent"}`} aria-label={state === "recording" ? "Остановить запись Whistle" : "Записать голос через Whistle"}>
      {state === "loading" || state === "transcribing" ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
      {state === "loading" ? "Загрузка Whistle…" : state === "recording" ? "Стоп · Whistle" : state === "transcribing" ? "Распознавание…" : "Голос · Whistle"}
    </button>
    {state === "recording" ? <span className="text-right text-[10px] text-muted-foreground">До 30 секунд. Needle ожидает английский. Текст вставляется без вызова Needle.</span> : null}
    {error ? <span role="alert" className="max-w-xs text-right text-[10px] text-destructive">{error}</span> : null}
  </div>;
}
