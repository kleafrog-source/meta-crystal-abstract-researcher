"use client";

import { ArrowRight, Bot, Play, Terminal } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { cn } from "@/lib/run-inspector/cn";
import type { ArtifactOverview } from "@/lib/run-inspector/types";

import { Badge, CopyButton } from "./ui";

const TABS = ["контракт", "запрос", "результат"] as const;
type Tab = (typeof TABS)[number];

export function AgentPanel({
  artifactId,
  overview,
  selected,
}: {
  artifactId: string | null;
  overview: ArtifactOverview | null;
  selected: string[];
}) {
  const [tab, setTab] = useState<Tab>("контракт");
  const [depth, setDepth] = useState(3);
  const [maxChars, setMaxChars] = useState(6000);
  const [result, setResult] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const suggestedPaths = useMemo(() => {
    if (selected.length > 0) return selected.slice(0, 8);
    if (!overview) return [];
    const biggest = overview.sections
      .slice()
      .sort((a, b) => b.size - a.size)
      .slice(0, 2)
      .map((section) => section.path);
    return biggest;
  }, [overview, selected]);

  const pathsParam = suggestedPaths.join(",");
  const requestUrl = artifactId
    ? `/api/run-inspector/agent/artifact?id=${artifactId}&paths=${encodeURIComponent(pathsParam)}&depth=${depth}&maxChars=${maxChars}`
    : "/api/run-inspector/agent/artifact?id=<artifactId>&paths=data";

  const curl = `curl "${new URL(requestUrl, window.location.origin).toString()}"`;

  const run = useCallback(async () => {
    if (!artifactId) {
      setStatus({ ok: false, text: "Сначала выберите артефакт слева." });
      return;
    }
    setStatus(null);
    setResult(null);
    try {
      const response = await fetch(requestUrl);
      const payload = await response.json();
      setResult(JSON.stringify(payload, null, 2));
      const budget = payload?.budget;
      setStatus({
        ok: response.ok,
        text: response.ok
          ? `ok · отдано ${budget?.used ?? 0} из ${budget?.maxChars ?? maxChars} симв.${budget?.truncated ? " · усечено" : ""}`
          : payload?.error ?? "Ошибка",
      });
      setTab("результат");
    } catch (cause) {
      setStatus({ ok: false, text: cause instanceof Error ? cause.message : String(cause) });
    }
  }, [artifactId, maxChars, requestUrl]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <Bot size={13} className="text-accent2" />
        <h2 className="text-[12px] font-semibold text-fg">Агент</h2>
        <Badge tone="violet">/api/run-inspector/agent/*</Badge>
        <div className="ml-auto flex items-center gap-1">
          {TABS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                "rounded px-2 py-1 text-[10.5px] transition-colors",
                tab === value ? "bg-panel3 text-fg" : "text-muted2 hover:text-fg",
              )}
            >
              {value}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {tab === "контракт" ? (
          <div className="space-y-3 text-[11.5px] leading-5 text-muted">
            <p className="text-fg/90">
              Агент никогда не получает артефакт целиком. Он читает метаданные, выбирает пути и получает
              проекцию с явным бюджетом.
            </p>
            <ol className="space-y-2">
              <Step n={1} title="GET /api/run-inspector/agent/artifacts" text="Список артефактов: kind, action, размер, сегменты, карта секций (path + bytes)." />
              <Step n={2} title="GET /api/run-inspector/agent/artifact?id=…" text="Без paths — только запись артефакта и подсказка. С paths — проекция значений с depth и maxChars." />
              <Step n={3} title="GET /api/run-inspector/agent/search?id=…&q=…" text="Поиск по ключам и строкам без выгрузки данных: возвращает пути." />
            </ol>
            <div className="rounded-md border border-line bg-panel2/60 px-2.5 py-2 font-mono text-[10.5px] leading-4 text-muted">
              <div>contract: run-inspector.agent/v1</div>
              <div>projection: depth→{`{…N}`}, arrays→maxItems, strings→maxString</div>
              <div>always: budget.used / budget.truncated / missing[]</div>
            </div>
            <div className="flex items-center gap-1.5">
              <CopyButton
                getText={async () => {
                  const response = await fetch("/api/run-inspector/agent/manifest");
                  return response.text();
                }}
                label="manifest"
              />
              <a
                href="/api/run-inspector/agent/manifest"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2/70 px-2 py-1 text-[11px] text-muted hover:text-fg"
              >
                открыть manifest <ArrowRight size={11} />
              </a>
            </div>
          </div>
        ) : null}

        {tab === "запрос" ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] uppercase tracking-wide text-muted2">depth</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={depth}
                  onChange={(event) => setDepth(Math.max(1, Math.min(8, Number(event.target.value) || 3)))}
                  className="mt-1 w-full rounded border border-line bg-panel2 px-2 py-1 font-mono text-[11px] text-fg outline-none focus:border-accent/60"
                />
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-wide text-muted2">maxChars</span>
                <input
                  type="number"
                  min={500}
                  max={200000}
                  step={500}
                  value={maxChars}
                  onChange={(event) => setMaxChars(Math.max(500, Number(event.target.value) || 6000))}
                  className="mt-1 w-full rounded border border-line bg-panel2 px-2 py-1 font-mono text-[11px] text-fg outline-none focus:border-accent/60"
                />
              </label>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wide text-muted2">paths</span>
              <p className="mt-1 break-all rounded border border-line bg-panel2/60 px-2 py-1.5 font-mono text-[10.5px] text-muted">
                {pathsParam || "— выберите узлы или секции, чтобы подставить пути"}
              </p>
            </div>
            <div className="rounded border border-line bg-panel2/60 px-2 py-1.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted2">
                  <Terminal size={10} /> curl
                </span>
                <CopyButton text={curl} />
              </div>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] text-fg/80">
                {curl}
              </pre>
            </div>
            <button
              type="button"
              onClick={run}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2 py-1.5 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent/15"
            >
              <Play size={12} /> Выполнить запрос
            </button>
            {status ? (
              <p className={cn("text-[10.5px]", status.ok ? "text-ok" : "text-err")}>{status.text}</p>
            ) : null}
          </div>
        ) : null}

        {tab === "результат" ? (
          <div className="space-y-2">
            {status ? (
              <p className={cn("text-[10.5px]", status.ok ? "text-ok" : "text-err")}>{status.text}</p>
            ) : (
              <p className="text-[11px] text-muted2">Запрос ещё не выполнялся.</p>
            )}
            {result ? (
              <div className="rounded border border-line bg-panel2/60">
                <div className="flex items-center justify-between border-b border-line px-2 py-1">
                  <span className="font-mono text-[10px] text-muted2">response</span>
                  <CopyButton text={result} />
                </div>
                <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words px-2 py-1.5 font-mono text-[10px] leading-4 text-fg/85">
                  {result}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Step({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <li className="flex gap-2">
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent/10 text-[9.5px] font-semibold text-accent">
        {n}
      </span>
      <span className="min-w-0">
        <span className="block font-mono text-[10.5px] text-fg/90">{title}</span>
        <span className="block text-[11px] text-muted">{text}</span>
      </span>
    </li>
  );
}
