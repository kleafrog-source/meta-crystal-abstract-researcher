"use client";

import { Check, Download, FileText, Layers3, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { cn } from "@/lib/run-inspector/cn";
import { formatNumber } from "@/lib/run-inspector/format";
import type { ArtifactOverview } from "@/lib/run-inspector/types";

import { Badge, CopyButton } from "./ui";
import { useToast } from "./Toast";

type ExportFormat = "json" | "md" | "txt";

export function SelectionPanel({
  artifactId,
  overview,
  selected,
  onRemove,
  onClear,
  onOpenPath,
}: {
  artifactId: string;
  overview: ArtifactOverview | null;
  selected: string[];
  onRemove: (path: string) => void;
  onClear: () => void;
  onOpenPath: (path: string) => void;
}) {
  const [format, setFormat] = useState<ExportFormat>("json");
  const [preview, setPreview] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{ truncated: boolean; chars: number; missing: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const query = useMemo(() => selected.map(encodeURIComponent).join(","), [selected]);

  const fetchExport = useCallback(
    async (target: ExportFormat) => {
      const response = await fetch(
        `/api/run-inspector/artifacts/${artifactId}/export?paths=${query}&format=${target}&maxChars=400000`,
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "Ошибка экспорта");
      return payload as { text: string; truncated: boolean; chars: number; missing: unknown[] };
    },
    [artifactId, query],
  );

  const buildPreview = useCallback(async () => {
    if (selected.length === 0) return;
    setLoading(true);
    try {
      const payload = await fetchExport(format);
      setPreview(payload.text);
      setPreviewMeta({ truncated: payload.truncated, chars: payload.chars, missing: payload.missing.length });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Ошибка", "err");
    } finally {
      setLoading(false);
    }
  }, [fetchExport, format, selected.length, toast]);

  const download = useCallback(async () => {
    if (selected.length === 0) return;
    try {
      const response = await fetch(
        `/api/run-inspector/artifacts/${artifactId}/export?paths=${query}&format=${format}&download=1&maxChars=20000000`,
      );
      if (!response.ok) throw new Error("Ошибка скачивания");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${artifactId}-selection.${format === "md" ? "md" : format === "json" ? "json" : "txt"}`;
      link.click();
      URL.revokeObjectURL(url);
      toast("Файл сохранён", "ok");
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Ошибка", "err");
    }
  }, [artifactId, format, query, selected.length, toast]);

  const sectionBytes = useCallback(
    (path: string) => overview?.sections.find((section) => section.path === path)?.size ?? null,
    [overview],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <Layers3 size={13} className="text-accent2" />
        <h2 className="text-[12px] font-semibold text-fg">Выбор</h2>
        <Badge tone={selected.length > 0 ? "accent" : "neutral"}>{selected.length}</Badge>
        <div className="ml-auto flex items-center gap-1">
          {selected.length > 0 ? (
            <button
              type="button"
              onClick={onClear}
              title="Очистить выбор"
              className="rounded p-1 text-muted2 hover:bg-panel3 hover:text-err"
            >
              <Trash2 size={12} />
            </button>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {selected.length === 0 ? (
          <div className="mx-1 mt-2 rounded-lg border border-dashed border-line px-3 py-6 text-center">
            <p className="text-[11.5px] text-muted">Отмечайте узлы в дереве или секции в обзоре</p>
            <p className="mt-1 text-[10.5px] text-muted2">
              Выбор собирается в один файл и копируется в буфер одной кнопкой.
            </p>
          </div>
        ) : (
          <ul className="space-y-1">
            {selected.map((path) => (
              <li
                key={path}
                className="group flex items-start gap-1 rounded-md border border-line bg-panel2/60 px-2 py-1.5"
              >
                <Check size={11} className="mt-0.5 shrink-0 text-accent" />
                <button
                  type="button"
                  onClick={() => onOpenPath(path)}
                  className="min-w-0 flex-1 break-all text-left font-mono text-[10.5px] leading-4 text-fg/90 hover:text-accent"
                  title="Открыть в дереве"
                >
                  {path}
                </button>
                <span className="shrink-0 text-[9.5px] text-muted2">
                  {sectionBytes(path) !== null ? bytesLabel(sectionBytes(path) as number) : ""}
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(path)}
                  className="shrink-0 rounded p-0.5 text-muted2 opacity-0 hover:text-err group-hover:opacity-100"
                  aria-label="Убрать"
                >
                  <X size={11} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <div className="flex items-center gap-1">
          {(["json", "md", "txt"] as ExportFormat[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setFormat(value)}
              className={cn(
                "flex-1 rounded border px-1.5 py-1 font-mono text-[10.5px] transition-colors",
                format === value
                  ? "border-accent/50 bg-accent/10 text-accent"
                  : "border-line bg-panel2 text-muted hover:text-fg",
              )}
            >
              {value}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <CopyButton
            getText={async () => {
              if (selected.length === 0) return null;
              const payload = await fetchExport(format);
              toast(payload.truncated ? "Скопировано с усечением" : "Скопировано", payload.truncated ? "err" : "ok");
              return payload.text;
            }}
            label="Копировать"
            className="flex-1 justify-center py-1.5"
          />
          <button
            type="button"
            onClick={download}
            disabled={selected.length === 0}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2 px-2 py-1.5 text-[11px] text-muted transition-colors hover:text-fg disabled:opacity-40"
            title="Скачать файл"
          >
            <Download size={12} />
          </button>
          <button
            type="button"
            onClick={buildPreview}
            disabled={selected.length === 0 || loading}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2 px-2 py-1.5 text-[11px] text-muted transition-colors hover:text-fg disabled:opacity-40"
            title="Предпросмотр"
          >
            <FileText size={12} />
          </button>
        </div>
        {preview !== null ? (
          <div className="rounded-md border border-line bg-panel2/60">
            <div className="flex items-center justify-between border-b border-line px-2 py-1 text-[10px] text-muted2">
              <span>
                {previewMeta ? formatNumber(previewMeta.chars) : 0} симв.
                {previewMeta?.truncated ? " · усечено" : ""}
                {previewMeta && previewMeta.missing > 0 ? ` · не найдено: ${previewMeta.missing}` : ""}
              </span>
              <div className="flex items-center gap-1">
                <CopyButton text={preview} />
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setPreviewMeta(null);
                  }}
                  className="rounded p-0.5 hover:text-fg"
                  aria-label="Закрыть предпросмотр"
                >
                  <X size={11} />
                </button>
              </div>
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words px-2 py-1.5 font-mono text-[10px] leading-4 text-fg/85">
              {preview.slice(0, 4000)}
              {preview.length > 4000 ? "\n…" : ""}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
