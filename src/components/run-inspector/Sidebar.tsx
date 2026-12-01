"use client";

import { ChevronRight, Search, X } from "lucide-react";
import { useMemo, useState } from "react";

import { formatBytes } from "@/lib/run-inspector/format";
import { cn } from "@/lib/run-inspector/cn";
import type { PublicArtifact, RunMeta } from "@/lib/run-inspector/types";

import { Badge } from "./ui";

type ValidityFilter = "all" | "valid" | "partial";

export function Sidebar({
  runs,
  artifacts,
  selectedId,
  onSelect,
  onRefresh,
  refreshing,
}: {
  runs: RunMeta[];
  artifacts: PublicArtifact[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [query, setQuery] = useState("");
  const [validity, setValidity] = useState<ValidityFilter>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return artifacts.filter((artifact) => {
      if (validity !== "all" && artifact.validity !== validity) return false;
      if (!needle) return true;
      return [artifact.kind, artifact.actionId, artifact.bankId, artifact.descriptionBrief, artifact.id, artifact.runId]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(needle));
    });
  }, [artifacts, query, validity]);

  const grouped = useMemo(() => {
    const map = new Map<string, PublicArtifact[]>();
    for (const artifact of filtered) {
      const bucket = map.get(artifact.runId);
      if (bucket) bucket.push(artifact);
      else map.set(artifact.runId, [artifact]);
    }
    return runs
      .map((run) => ({ run, items: map.get(run.id) ?? [] }))
      .filter((group) => group.items.length > 0);
  }, [filtered, runs]);

  const selectedRunId = artifacts.find((item) => item.id === selectedId)?.runId ?? null;
  const autoExpanded = useMemo(() => {
    const set = new Set<string>();
    if (selectedRunId) set.add(selectedRunId);
    else if (grouped[0]) set.add(grouped[0].run.id);
    return set;
  }, [grouped, selectedRunId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-line px-3 py-3">
        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted2" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Поиск: kind, action, id…"
            className="w-full rounded-md border border-line bg-panel2 py-1.5 pl-8 pr-7 text-xs text-fg outline-none placeholder:text-muted2 focus:border-accent/60"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted2 hover:text-fg"
              aria-label="Очистить"
            >
              <X size={12} />
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {(["all", "valid", "partial"] as ValidityFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setValidity(value)}
              className={cn(
                "flex-1 rounded-md border px-1.5 py-1 text-[10.5px] font-medium transition-colors",
                validity === value
                  ? "border-accent/50 bg-accent/10 text-accent"
                  : "border-line bg-panel2 text-muted hover:text-fg",
              )}
            >
              {value === "all" ? "Все" : value === "valid" ? "valid" : "partial"}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between text-[10.5px] text-muted2">
          <span>
            {filtered.length} из {artifacts.length}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="rounded px-1.5 py-0.5 text-muted2 transition-colors hover:text-accent disabled:opacity-50"
          >
            {refreshing ? "обновление…" : "обновить индекс"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {grouped.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted2">Ничего не найдено</p>
        ) : (
          grouped.map(({ run, items }) => {
            const isCollapsed = collapsed[run.id] ?? !autoExpanded.has(run.id);
            const isOpen = !isCollapsed;
            return (
              <div key={run.id} className="mb-1">
                <button
                  type="button"
                  onClick={() => setCollapsed((current) => ({ ...current, [run.id]: isOpen }))}
                  className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left hover:bg-hover"
                >
                  <ChevronRight
                    size={12}
                    className={cn("shrink-0 text-muted2 transition-transform", isOpen && "rotate-90")}
                  />
                  <span className="truncate font-mono text-[11px] text-fg">{run.id.slice(0, 8)}</span>
                  <span className="ml-auto shrink-0 text-[10px] text-muted2">{items.length}</span>
                  <span className="shrink-0 text-[10px] text-muted2">· {formatBytes(run.totalBytes)}</span>
                </button>
                {isOpen ? (
                  <div className="ml-2 border-l border-line pl-1">
                    {items.map((artifact) => (
                      <ArtifactRow
                        key={artifact.id}
                        artifact={artifact}
                        selected={artifact.id === selectedId}
                        onSelect={() => onSelect(artifact.id)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ArtifactRow({
  artifact,
  selected,
  onSelect,
}: {
  artifact: PublicArtifact;
  selected: boolean;
  onSelect: () => void;
}) {
  const tone = artifact.validity === "partial" ? "warn" : artifact.parseError ? "err" : "ok";
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
        selected ? "bg-accent/12 ring-1 ring-inset ring-accent/40" : "hover:bg-hover",
      )}
    >
      <span
        className={cn(
          "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
          tone === "ok" ? "bg-ok/70" : tone === "warn" ? "bg-warn/80" : "bg-err/80",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium leading-4 text-fg">
          {artifact.kind ?? "—"}
        </span>
        <span className="mt-0.5 block truncate font-mono text-[10px] leading-3.5 text-muted2">
          {artifact.actionId ?? "—"}
        </span>
      </span>
      <span className="shrink-0 pt-0.5 text-[10px] text-muted2">{formatBytes(artifact.sizeBytes)}</span>
    </button>
  );
}

export function ValidityBadge({ validity }: { validity: string | null }) {
  if (!validity) return <Badge>—</Badge>;
  return (
    <Badge tone={validity === "valid" ? "ok" : validity === "partial" ? "warn" : "neutral"}>{validity}</Badge>
  );
}
