"use client";

import {
  AlertCircle,
  Bot,
  ChevronRight,
  Code2,
  Copy as CopyIcon,
  Database,
  Download,
  FileJson,
  FolderTree,
  Info,
  Layers3,
  ListTree,
  Menu,
  Moon,
  ArrowLeft,
  Search,
  Sun,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/run-inspector/cn";
import { formatBytes, formatDateTime, formatNumber, shortId } from "@/lib/run-inspector/format";
import type { ArtifactOverview, PublicArtifact, RunMeta, SearchHit } from "@/lib/run-inspector/types";

import { AgentPanel } from "./AgentPanel";
import { JsonTree } from "./JsonTree";
import { OverviewPanel } from "./OverviewPanel";
import { SelectionPanel } from "./SelectionPanel";
import { Sidebar } from "./Sidebar";
import { Badge, CopyButton, IconButton, Spinner } from "./ui";
import { useToast } from "./Toast";

type Tab = "overview" | "tree" | "raw" | "search" | "agent";

const TABS: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Обзор", icon: <Info size={12} /> },
  { id: "tree", label: "Дерево", icon: <ListTree size={12} /> },
  { id: "search", label: "Поиск", icon: <Search size={12} /> },
  { id: "raw", label: "Сырой JSON", icon: <Code2 size={12} /> },
  { id: "agent", label: "Агент", icon: <Bot size={12} /> },
];

export function Workspace({
  root,
  rootSource,
  builtAt,
  buildMs,
  runs,
  artifacts,
  totals,
  initialArtifactId,
  onBack,
}: {
  root: string;
  rootSource: string;
  builtAt: number;
  buildMs: number;
  runs: RunMeta[];
  artifacts: PublicArtifact[];
  totals: { runs: number; artifacts: number; bytes: number; partial: number; parseErrors: number };
  initialArtifactId: string | null;
  onBack?: () => void;
}) {
  const [artifactId, setArtifactId] = useState<string | null>(() => {
    if (initialArtifactId && artifacts.some((item) => item.id === initialArtifactId)) return initialArtifactId;
    return artifacts[0]?.id ?? null;
  });
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<ArtifactOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [focusPath, setFocusPath] = useState<string>("");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [mobilePanel, setMobilePanel] = useState<"runs" | "selection" | null>(null);
  const toast = useToast();

  useEffect(() => {
    const stored = (localStorage.getItem("ri-theme") as "dark" | "light" | null) ?? "dark";
    setTheme(stored);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next = current === "dark" ? "light" : "dark";
      localStorage.setItem("ri-theme", next);
      return next;
    });
  }, []);

  const meta = useMemo(() => artifacts.find((item) => item.id === artifactId) ?? null, [artifactId, artifacts]);

  useEffect(() => {
    if (!artifactId) return;
    setSelectedPaths([]);
    setOverview(null);
    setOverviewError(null);
    setFocusPath("");
    const url = new URL(window.location.href);
    url.searchParams.set("a", artifactId);
    window.history.replaceState(null, "", url.toString());
  }, [artifactId]);

  useEffect(() => {
    if (!artifactId) return;
    let cancelled = false;
    setLoadingOverview(true);
    fetch(`/api/run-inspector/artifacts/${artifactId}`)
      .then(async (response) => {
        const payload = await response.json();
        if (cancelled) return;
        if (!response.ok) {
          setOverviewError(payload?.error ?? "Не удалось прочитать артефакт");
          return;
        }
        if (payload?.parseError) {
          setOverviewError(`Файл не разбирается как JSON: ${payload.parseError}`);
          return;
        }
        setOverview(payload as ArtifactOverview);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setOverviewError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoadingOverview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId]);

  const toggleSelect = useCallback((path: string) => {
    setSelectedPaths((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path],
    );
  }, []);

  const openInTree = useCallback((path: string) => {
    setFocusPath(path);
    setTab("tree");
  }, []);

  const copySelected = useCallback(async () => {
    if (!artifactId || selectedPaths.length === 0) return;
    try {
      const response = await fetch(
        `/api/run-inspector/artifacts/${artifactId}/export?paths=${selectedPaths.map(encodeURIComponent).join(",")}&format=json&maxChars=2000000`,
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "Ошибка экспорта");
      await navigator.clipboard.writeText(payload.text);
      toast(
        payload.truncated
          ? `Скопировано с усечением (${formatNumber(payload.chars)} симв.)`
          : `Скопировано: ${selectedPaths.length} путей`,
        payload.truncated ? "err" : "ok",
      );
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Ошибка", "err");
    }
  }, [artifactId, selectedPaths, toast]);

  return (
    <div className={`run-inspector ${theme === "light" ? "ri-light" : ""} flex h-screen min-h-0 flex-col bg-app text-fg`}>
      <TopBar
        root={root}
        rootSource={rootSource}
        totals={totals}
        builtAt={builtAt}
        buildMs={buildMs}
        theme={theme}
        onToggleTheme={toggleTheme}
        selectedCount={selectedPaths.length}
        onCopySelected={copySelected}
        onOpenRuns={() => setMobilePanel("runs")}
        onOpenSelection={() => setMobilePanel("selection")}
      onBack={onBack}
      />

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 border-r border-line bg-panel/60 lg:block">
          <Sidebar
            runs={runs}
            artifacts={artifacts}
            selectedId={artifactId}
            onSelect={setArtifactId}
            onRefresh={() => window.location.reload()}
            refreshing={false}
          />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {meta ? (
            <>
              <ArtifactHeader
                meta={meta}
                tab={tab}
                onTab={setTab}
                overview={overview}
                focusPath={focusPath}
                onFocusChange={setFocusPath}
              />
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                {loadingOverview && !overview ? (
                  <OverviewSkeleton />
                ) : overviewError ? (
                  <div className="rounded-lg border border-err/40 bg-err/5 px-4 py-3 text-[12px] text-err">
                    {overviewError}
                  </div>
                ) : tab === "overview" ? (
                  overview ? (
                    <OverviewPanel
                      overview={overview}
                      onOpenPath={openInTree}
                      onSelectPath={toggleSelect}
                      selectedPaths={selectedPaths}
                    />
                  ) : null
                ) : tab === "tree" ? (
                  <JsonTree
                    artifactId={meta.id}
                    focusPath={focusPath}
                    selected={selectedPaths}
                    onToggleSelect={toggleSelect}
                  />
                ) : tab === "search" ? (
                  <SearchPanel artifactId={meta.id} onOpenPath={openInTree} onSelectPath={toggleSelect} />
                ) : tab === "raw" ? (
                  <RawPanel artifactId={meta.id} fileName={meta.fileName} bytes={meta.sizeBytes} />
                ) : (
                  <AgentPanel artifactId={meta.id} overview={overview} selected={selectedPaths} />
                )}
              </div>
            </>
          ) : (
            <EmptyState root={root} />
          )}
        </main>

        <aside className="hidden w-[320px] shrink-0 border-l border-line bg-panel/60 xl:block">
          <SelectionPanel
            artifactId={artifactId ?? ""}
            overview={overview}
            selected={selectedPaths}
            onRemove={toggleSelect}
            onClear={() => setSelectedPaths([])}
            onOpenPath={openInTree}
          />
        </aside>
      </div>

      {mobilePanel ? (
        <div className="fixed inset-0 z-50 xl:hidden">
          <button
            type="button"
            aria-label="Закрыть панель"
            onClick={() => setMobilePanel(null)}
            className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
          />
          <div
            className={cn(
              "absolute bottom-0 top-12 flex w-[86vw] max-w-[360px] flex-col border-line bg-panel shadow-2xl",
              mobilePanel === "runs" ? "left-0 border-r lg:hidden" : "right-0 border-l",
            )}
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted2">
                {mobilePanel === "runs" ? "Артефакты" : "Выбор"}
              </span>
              <button
                type="button"
                onClick={() => setMobilePanel(null)}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:text-fg"
              >
                закрыть
              </button>
            </div>
            <div className="min-h-0 flex-1">
              {mobilePanel === "runs" ? (
                <Sidebar
                  runs={runs}
                  artifacts={artifacts}
                  selectedId={artifactId}
                  onSelect={(id) => {
                    setArtifactId(id);
                    setMobilePanel(null);
                  }}
                  onRefresh={() => window.location.reload()}
                  refreshing={false}
                />
              ) : (
                <SelectionPanel
                  artifactId={artifactId ?? ""}
                  overview={overview}
                  selected={selectedPaths}
                  onRemove={toggleSelect}
                  onClear={() => setSelectedPaths([])}
                  onOpenPath={(path) => {
                    openInTree(path);
                    setMobilePanel(null);
                  }}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TopBar({
  root,
  rootSource,
  totals,
  builtAt,
  buildMs,
  theme,
  onToggleTheme,
  selectedCount,
  onCopySelected,
  onOpenRuns,
  onOpenSelection,
  onBack,
}: {
  root: string;
  rootSource: string;
  totals: { runs: number; artifacts: number; bytes: number; partial: number; parseErrors: number };
  builtAt: number;
  buildMs: number;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  selectedCount: number;
  onCopySelected: () => void;
  onOpenRuns: () => void;
  onOpenSelection: () => void;
  onBack?: () => void;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <button
        type="button"
        onClick={onBack ?? (() => { window.location.assign("/"); })}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-panel2 px-2.5 text-[11px] font-medium text-fg transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label="Назад в приложение Abstract-Mindfreak"
        title="Вернуться в приложение; открытая страница сохранит состояние"
      >
        <ArrowLeft size={13} /> Назад
      </button>
      <IconButton title="Список артефактов" onClick={onOpenRuns} className="lg:hidden">
        <Menu size={14} />
      </IconButton>
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md border border-accent/40 bg-accent/10 text-accent">
          <Database size={13} />
        </span>
        <div className="leading-none">
          <div className="text-[12.5px] font-semibold tracking-tight">Run Inspector</div>
          <div className="mt-0.5 text-[9.5px] uppercase tracking-widest text-muted2">AM-Stage artifacts</div>
        </div>
      </div>

      <div className="mx-1 hidden h-6 w-px bg-line md:block" />

      <div className="hidden min-w-0 flex-1 items-center gap-2 md:flex">
        <span className="truncate font-mono text-[10.5px] text-muted2" title={root}>
          {root || "корень не найден"}
        </span>
        <Badge title={`Источник пути: ${rootSource}`}>{rootSource}</Badge>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        <Badge tone="accent">{formatNumber(totals.runs)} запусков</Badge>
        <Badge tone="violet">{formatNumber(totals.artifacts)} артефактов</Badge>
        <Badge>{formatBytes(totals.bytes)}</Badge>
        {totals.partial > 0 ? <Badge tone="warn">{totals.partial} partial</Badge> : null}
        {totals.parseErrors > 0 ? <Badge tone="err">{totals.parseErrors} ошибок</Badge> : null}
        <span className="hidden text-[10px] text-muted2 xl:inline" title={`Индекс собран ${formatDateTime(builtAt)}`}>
          {buildMs} мс
        </span>

        {selectedCount > 0 ? (
          <button
            type="button"
            onClick={onCopySelected}
            className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-[10.5px] font-medium text-accent hover:bg-accent/15"
            title="Скопировать выбранное как JSON"
          >
            <CopyIcon size={11} /> {selectedCount}
          </button>
        ) : null}

        <IconButton title="Панель выбора" onClick={onOpenSelection} className="xl:hidden">
          <Layers3 size={14} />
        </IconButton>

        <IconButton title={theme === "dark" ? "Светлая тема" : "Тёмная тема"} onClick={onToggleTheme}>
          {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
        </IconButton>
        <a
          href="/api/run-inspector/agent/manifest"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2 px-2 py-1 text-[10.5px] text-muted transition-colors hover:text-fg"
          title="Открыть агентский manifest"
        >
          <Bot size={11} /> agent
        </a>
      </div>
    </header>
  );
}

function ArtifactHeader({
  meta,
  tab,
  onTab,
  overview,
  focusPath,
  onFocusChange,
}: {
  meta: PublicArtifact;
  tab: Tab;
  onTab: (tab: Tab) => void;
  overview: ArtifactOverview | null;
  focusPath: string;
  onFocusChange: (path: string) => void;
}) {
  return (
    <div className="shrink-0 border-b border-line bg-panel/40 px-4 pt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <FileJson size={14} className="text-accent" />
        <h1 className="text-[13px] font-semibold text-fg">{meta.kind ?? "без kind"}</h1>
        <Badge tone="violet">{meta.actionId ?? "—"}</Badge>
        {meta.validity ? <Badge tone={meta.validity === "valid" ? "ok" : "warn"}>{meta.validity}</Badge> : null}
        <span className="font-mono text-[10px] text-muted2">
          {shortId(meta.runId, 8)} / {shortId(meta.id, 8)}
        </span>
        <span className="text-[10px] text-muted2">{formatBytes(meta.sizeBytes)}</span>
        <div className="ml-auto flex items-center gap-1">
          <CopyButton getText={async () => meta.id} label="id" />
          <a
            href={`/api/run-inspector/artifacts/${meta.id}/raw?download=1`}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2/70 px-2 py-1 text-[11px] text-muted transition-colors hover:text-fg"
            title="Скачать исходный файл"
          >
            <Download size={11} /> файл
          </a>
        </div>
      </div>

      <nav className="mt-2 flex items-center gap-0.5 overflow-x-auto">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTab(item.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
              tab === item.id ? "text-fg" : "text-muted2 hover:text-fg",
            )}
          >
            {item.icon}
            {item.label}
            {tab === item.id ? <span className="absolute inset-x-1 -bottom-px h-0.5 rounded bg-accent" /> : null}
          </button>
        ))}
        {focusPath && tab === "tree" ? (
          <span className="ml-2 flex min-w-0 items-center gap-1 rounded border border-line bg-panel2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
            <ChevronRight size={9} />
            <span className="max-w-[280px] truncate" title={focusPath}>
              {focusPath}
            </span>
            <button
              type="button"
              onClick={() => onFocusChange("")}
              className="text-muted2 hover:text-fg"
              aria-label="Сбросить фокус"
            >
              ×
            </button>
          </span>
        ) : null}
        {overview?.segments ? (
          <span className="ml-auto hidden shrink-0 items-center gap-1 text-[10px] text-muted2 sm:flex">
            <FolderTree size={10} /> {formatNumber(overview.segments.count)} сегментов
          </span>
        ) : null}
      </nav>
    </div>
  );
}

function SearchPanel({
  artifactId,
  onOpenPath,
  onSelectPath,
}: {
  artifactId: string;
  onOpenPath: (path: string) => void;
  onSelectPath: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const run = useCallback(async () => {
    if (query.trim().length < 2) {
      setError("Введите минимум 2 символа");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: query, limit: "100" });
      if (scope.trim()) params.set("scope", scope.trim());
      const response = await fetch(`/api/run-inspector/artifacts/${artifactId}/search?${params}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "Ошибка поиска");
      setHits(payload.hits as SearchHit[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setHits(null);
    } finally {
      setLoading(false);
    }
  }, [artifactId, query, scope]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[240px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted2" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") run();
            }}
            placeholder="Поиск по ключам и строковым значениям…"
            className="w-full rounded-md border border-line bg-panel2 py-1.5 pl-8 pr-2 text-xs text-fg outline-none placeholder:text-muted2 focus:border-accent/60"
          />
        </div>
        <input
          value={scope}
          onChange={(event) => setScope(event.target.value)}
          placeholder="scope: data.segments[0]"
          className="w-56 rounded-md border border-line bg-panel2 px-2 py-1.5 font-mono text-[11px] text-fg outline-none placeholder:text-muted2 focus:border-accent/60"
        />
        <button
          type="button"
          onClick={run}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11.5px] font-medium text-accent hover:bg-accent/15 disabled:opacity-50"
        >
          {loading ? <Spinner size={11} /> : <Search size={11} />} Найти
        </button>
      </div>

      {error ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-err">
          <AlertCircle size={12} /> {error}
        </p>
      ) : null}

      {hits ? (
        hits.length === 0 ? (
          <p className="text-[11.5px] text-muted2">Совпадений нет.</p>
        ) : (
          <>
            <p className="text-[10.5px] text-muted2">
              Найдено: {hits.length} (лимит 100). Клик по пути открывает узел в дереве.
            </p>
            <ul className="divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-panel">
              {hits.map((hit) => (
                <li key={`${hit.path}-${hit.match}`} className="group flex items-start gap-2 px-3 py-1.5">
                  <Badge tone={hit.match === "key" ? "accent" : "neutral"} className="mt-0.5 shrink-0">
                    {hit.match}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => onOpenPath(hit.path)}
                    className="min-w-0 flex-1 break-all text-left font-mono text-[10.5px] text-fg/90 hover:text-accent"
                    title="Открыть в дереве"
                  >
                    {hit.path}
                  </button>
                  <span className="hidden max-w-[38%] shrink-0 truncate text-right font-mono text-[10px] text-muted2 sm:block">
                    {hit.preview}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectPath(hit.path)}
                    className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[9.5px] text-muted2 opacity-0 transition-opacity hover:text-fg group-hover:opacity-100"
                  >
                    в выбор
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      ) : null}
    </div>
  );
}

function RawPanel({ artifactId, fileName, bytes }: { artifactId: string; fileName: string; bytes: number }) {
  const [text, setText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/run-inspector/artifacts/${artifactId}/raw?maxBytes=2097152`)
      .then(async (response) => {
        const payload = await response.json();
        if (cancelled) return;
        if (!response.ok) {
          setError(payload?.error ?? "Ошибка чтения файла");
          return;
        }
        setText(payload.text);
        setTruncated(payload.truncated);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId]);

  if (loading) return <p className="text-[11.5px] text-muted2">Чтение файла…</p>;
  if (error) return <p className="text-[11.5px] text-err">{error}</p>;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10.5px] text-muted2">{fileName}</span>
        <Badge>{formatBytes(bytes)}</Badge>
        {truncated ? <Badge tone="warn">показаны первые 2 МБ</Badge> : null}
        <div className="ml-auto flex items-center gap-1.5">
          <CopyButton getText={async () => text ?? ""} label="копировать" />
          <a
            href={`/api/run-inspector/artifacts/${artifactId}/raw?download=1&maxBytes=8000000`}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2/70 px-2 py-1 text-[11px] text-muted hover:text-fg"
          >
            <Download size={11} /> скачать
          </a>
        </div>
      </div>
      <pre className="max-h-[calc(100vh-220px)] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-panel p-3 font-mono text-[10.5px] leading-4 text-fg/80">
        {text}
      </pre>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-3">
      <div className="skeleton h-24 w-full" />
      <div className="skeleton h-40 w-full" />
      <div className="skeleton h-32 w-full" />
    </div>
  );
}

function EmptyState({ root }: { root: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-md rounded-lg border border-line bg-panel px-5 py-4 text-center">
        <p className="text-[13px] font-semibold text-fg">Артефакты не найдены</p>
        <p className="mt-1 text-[11.5px] leading-5 text-muted">
          Проверьте путь к данным. Инспектор ожидает структуру <code className="font-mono">runs/&lt;runId&gt;/artifacts/*.json</code>.
        </p>
        <p className="mt-2 break-all font-mono text-[10.5px] text-muted2">{root || "путь не определён"}</p>
        <p className="mt-2 text-[10.5px] text-muted2">
          Задайте переменную окружения <code className="font-mono">AM_STAGE_ROOT</code> и перезапустите dev-сервер.
        </p>
      </div>
    </div>
  );
}

function FolderTreeIcon() {
  return <FolderTree size={12} />;
}

void FolderTreeIcon;
