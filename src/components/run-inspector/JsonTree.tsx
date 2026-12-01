"use client";

import { ChevronRight, Copy, CornerDownRight, Hash, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/run-inspector/cn";
import { formatBytes } from "@/lib/run-inspector/format";
import { formatPath, parsePath } from "@/lib/run-inspector/path";
import type { NodePage, NodeType } from "@/lib/run-inspector/types";

import { copyText } from "./ui";
import { useToast } from "./Toast";

const TYPE_STYLE: Record<NodeType, string> = {
  string: "text-ok",
  number: "text-accent",
  boolean: "text-accent2",
  null: "text-muted2",
  object: "text-warn",
  array: "text-warn",
};

function ancestorsOf(path: string): string[] {
  try {
    const segments = parsePath(path);
    const out: string[] = [];
    for (let index = 1; index <= segments.length; index += 1) {
      out.push(formatPath(segments.slice(0, index)));
    }
    return out;
  } catch {
    return [];
  }
}

export function JsonTree({
  artifactId,
  focusPath,
  selected,
  onToggleSelect,
}: {
  artifactId: string;
  focusPath: string;
  selected: string[];
  onToggleSelect: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(ancestorsOf(focusPath)));
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setExpanded(new Set(ancestorsOf(focusPath)));
  }, [focusPath, artifactId]);

  useEffect(() => {
    if (!focusPath || !containerRef.current) return;
    const timer = setTimeout(() => {
      const node = containerRef.current?.querySelector<HTMLElement>(
        `[data-node-path="${focusPath.replace(/["\\]/g, "\\$&")}"]`,
      );
      node?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 320);
    return () => clearTimeout(timer);
  }, [focusPath, expanded]);

  const toggle = useCallback((path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <div ref={containerRef} className="font-mono text-[12px] leading-5">
      <div className="mb-2 flex items-center gap-2 text-[10.5px] text-muted2">
        <span className="rounded border border-line bg-panel2 px-1.5 py-0.5">корень</span>
        <span>клик по имени — раскрыть, чекбокс слева — добавить в выбор</span>
      </div>
      <NodeBlock
        artifactId={artifactId}
        path=""
        depth={0}
        expanded={expanded}
        onToggle={toggle}
        selectedSet={selectedSet}
        onToggleSelect={onToggleSelect}
        isRoot
      />
    </div>
  );
}

function NodeBlock({
  artifactId,
  path,
  depth,
  expanded,
  onToggle,
  selectedSet,
  onToggleSelect,
  isRoot,
}: {
  artifactId: string;
  path: string;
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  selectedSet: Set<string>;
  onToggleSelect: (path: string) => void;
  isRoot?: boolean;
}) {
  const [page, setPage] = useState<NodePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(200);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/run-inspector/artifacts/${artifactId}/node?path=${encodeURIComponent(path)}&limit=${limit}`)
      .then(async (response) => {
        const payload = await response.json();
        if (cancelled) return;
        if (!response.ok) {
          setError(payload?.error ?? "Ошибка чтения узла");
          return;
        }
        setPage(payload as NodePage);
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
  }, [artifactId, path, limit]);

  if (error) {
    return (
      <div className="py-1 text-[11px] text-err" style={{ paddingLeft: depth * 14 + 8 }}>
        {error}
      </div>
    );
  }

  if (!page) {
    return (
      <div
        className="flex items-center gap-2 py-1 text-[11px] text-muted2"
        style={{ paddingLeft: depth * 14 + 8 }}
      >
        <Loader2 size={11} className="animate-spin" />
        {isRoot ? "Загрузка корня…" : "Загрузка…"}
      </div>
    );
  }

  if (page.items.length === 0) {
    return (
      <div className="py-1 text-[11px] text-muted2" style={{ paddingLeft: depth * 14 + 8 }}>
        пустой {page.type === "array" ? "массив" : "объект"}
      </div>
    );
  }

  return (
    <div>
      {page.items.map((child) => {
        const isOpen = expanded.has(child.path);
        const isContainer = child.childCount !== null;
        const isSelected = selectedSet.has(child.path);
        return (
          <div key={child.path}>
            <NodeRow
              artifactId={artifactId}
              path={child.path}
              name={child.key}
              type={child.type}
              size={child.size}
              preview={child.preview}
              childCount={child.childCount}
              depth={depth}
              open={isOpen}
              selected={isSelected}
              isContainer={isContainer}
              onToggleOpen={() => onToggle(child.path)}
              onToggleSelect={() => onToggleSelect(child.path)}
            />
            {isOpen && isContainer ? (
              <NodeBlock
                artifactId={artifactId}
                path={child.path}
                depth={depth + 1}
                expanded={expanded}
                onToggle={onToggle}
                selectedSet={selectedSet}
                onToggleSelect={onToggleSelect}
              />
            ) : null}
          </div>
        );
      })}
      {page.hasMore ? (
        <button
          type="button"
          onClick={() => setLimit((current) => current + 200)}
          className="my-1 ml-4 rounded border border-line bg-panel2 px-2 py-0.5 text-[10.5px] text-muted hover:text-fg"
        >
          {loading ? "загрузка…" : `показать ещё (${(page.childCount ?? 0) - page.items.length})`}
        </button>
      ) : null}
    </div>
  );
}

function NodeRow({
  artifactId,
  path,
  name,
  type,
  size,
  preview,
  childCount,
  depth,
  open,
  selected,
  isContainer,
  onToggleOpen,
  onToggleSelect,
}: {
  artifactId: string;
  path: string;
  name: string;
  type: NodeType;
  size: number;
  preview: string;
  childCount: number | null;
  depth: number;
  open: boolean;
  selected: boolean;
  isContainer: boolean;
  onToggleOpen: () => void;
  onToggleSelect: () => void;
}) {
  const toast = useToast();

  const copyValue = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/run-inspector/artifacts/${artifactId}/value?path=${encodeURIComponent(path)}&maxChars=200000`,
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "не удалось прочитать значение");
      const text = payload.text ?? JSON.stringify(payload.value, null, 2);
      await copyText(text);
      toast(payload.truncated ? "Скопировано (усечено)" : "Значение скопировано", "ok");
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Ошибка копирования", "err");
    }
  }, [artifactId, path, toast]);

  const copyPath = useCallback(async () => {
    await copyText(path);
    toast(`Путь скопирован: ${path}`, "ok");
  }, [path, toast]);

  return (
    <div
      data-node-path={path}
      className={cn(
        "group flex items-start gap-1.5 rounded pr-2 transition-colors",
        selected ? "bg-accent/12" : "hover:bg-hover",
      )}
      style={{ paddingLeft: depth * 14 + 4 }}
    >
      <button
        type="button"
        onClick={onToggleOpen}
        disabled={!isContainer}
        className={cn(
          "mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted2",
          isContainer ? "hover:bg-panel3 hover:text-fg" : "opacity-0",
        )}
        aria-label={open ? "Свернуть" : "Развернуть"}
      >
        <ChevronRight size={12} className={cn("transition-transform", open && "rotate-90")} />
      </button>

      <button
        type="button"
        onClick={onToggleSelect}
        title={selected ? "Убрать из выбора" : "Добавить в выбор"}
        className={cn(
          "mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
          selected
            ? "border-accent bg-accent text-app"
            : "border-line2 text-transparent opacity-0 group-hover:opacity-100 hover:border-accent/70",
        )}
      >
        <CornerDownRight size={9} strokeWidth={3} />
      </button>

      <span className={cn("shrink-0 cursor-pointer select-none", TYPE_STYLE[type])} onClick={onToggleOpen}>
        {name}
      </span>
      <span className="shrink-0 text-muted2">:</span>
      {isContainer ? (
        <span className="shrink-0 text-muted2">
          {type === "array" ? `[${childCount}]` : `{${childCount}}`}
          <span className="ml-1.5 text-[10px] text-muted2/70">{formatBytes(size)}</span>
        </span>
      ) : (
        <span className={cn("min-w-0 flex-1 truncate", type === "string" ? "text-fg/85" : TYPE_STYLE[type])}>
          {type === "string" ? `"${preview}"` : preview}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <button
          type="button"
          onClick={copyPath}
          title="Копировать путь"
          className="rounded p-1 text-muted2 hover:bg-panel3 hover:text-fg"
        >
          <Hash size={10} />
        </button>
        <button
          type="button"
          onClick={copyValue}
          title="Копировать значение"
          className="rounded p-1 text-muted2 hover:bg-panel3 hover:text-fg"
        >
          <Copy size={10} />
        </button>
      </span>
    </div>
  );
}
