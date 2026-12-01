"use client";

import { AlertTriangle, AudioLines, Boxes, ChevronRight, FileJson2, Info, Layers } from "lucide-react";
import { useCallback } from "react";

import { cn } from "@/lib/run-inspector/cn";
import { formatBytes, formatDateTime, formatNumber } from "@/lib/run-inspector/format";
import type { ArtifactOverview, NodeType } from "@/lib/run-inspector/types";

import { Badge, CopyButton, IconButton } from "./ui";
import { useToast } from "./Toast";

const TYPE_STYLE: Record<NodeType, string> = {
  string: "text-ok",
  number: "text-accent",
  boolean: "text-accent2",
  null: "text-muted2",
  object: "text-warn",
  array: "text-warn",
};

export function OverviewPanel({
  overview,
  onOpenPath,
  onSelectPath,
  selectedPaths,
}: {
  overview: ArtifactOverview;
  onOpenPath: (path: string) => void;
  onSelectPath: (path: string) => void;
  selectedPaths: string[];
}) {
  const { meta } = overview;
  const toast = useToast();

  const handleCopy = useCallback(
    async (value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        toast(`${label} скопировано`, "ok");
      } catch {
        toast("Не удалось скопировать", "err");
      }
    },
    [toast],
  );

  const maxSection = Math.max(1, ...overview.sections.map((section) => section.size));

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-line bg-panel">
        <header className="flex items-start gap-2 border-b border-line px-3 py-2.5">
          <FileJson2 size={14} className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm font-semibold text-fg">{meta.kind ?? "без kind"}</h2>
              <Badge tone="violet">{meta.actionId ?? "—"}</Badge>
              {meta.validity ? (
                <Badge tone={meta.validity === "valid" ? "ok" : "warn"}>{meta.validity}</Badge>
              ) : null}
              {meta.warningsCount > 0 ? (
                <Badge tone="warn" title="Количество предупреждений">
                  <AlertTriangle size={9} /> {meta.warningsCount}
                </Badge>
              ) : null}
              {meta.parseError ? <Badge tone="err">parse error</Badge> : null}
            </div>
            <p className="mt-1 truncate font-mono text-[10.5px] text-muted2">{meta.id}</p>
          </div>
          <CopyButton getText={async () => meta.id} label="id" />
        </header>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 px-3 py-2.5 text-[11px] sm:grid-cols-4">
          <Field label="Размер" value={formatBytes(meta.sizeBytes)} />
          <Field label="Схема" value={meta.schemaVersion === null ? "—" : `v${meta.schemaVersion}`} />
          <Field label="Сегментов" value={meta.segmentCount === null ? "—" : formatNumber(meta.segmentCount)} />
          <Field label="Изменён" value={formatDateTime(meta.mtimeMs)} />
          <Field label="Запуск" value={meta.runId.slice(0, 8)} mono />
          <Field label="Форма data" value={meta.dataShape} mono />
          <Field label="bankId" value={meta.bankId ?? "—"} mono />
          <Field label="modality" value={meta.modality ?? "—"} mono />
        </dl>

        {meta.descriptionBrief ? (
          <div className="flex items-start gap-2 border-t border-line px-3 py-2 text-[11px]">
            <Info size={12} className="mt-0.5 shrink-0 text-muted2" />
            <span className="min-w-0 flex-1 text-muted">{meta.descriptionBrief}</span>
          </div>
        ) : null}
      </section>

      {overview.text ? (
        <section className="rounded-lg border border-line bg-panel">
          <header className="flex items-center justify-between border-b border-line px-3 py-2">
            <h3 className="text-[12px] font-semibold text-fg">Текстовый результат</h3>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-muted2">{overview.text.path}</span>
              <Badge>{formatNumber(overview.text.chars)} симв.</Badge>
              <CopyButton
                getText={async () => {
                  const response = await fetch(
                    `/api/run-inspector/artifacts/${meta.id}/value?path=${encodeURIComponent(overview.text!.path)}&maxChars=5000000`,
                  );
                  const payload = await response.json();
                  return payload.text ?? JSON.stringify(payload.value, null, 2);
                }}
                label="текст"
              />
            </div>
          </header>
          <p className="max-h-72 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-[12px] leading-5 text-fg/90">
            {overview.text.preview}
          </p>
        </section>
      ) : null}

      <section className="rounded-lg border border-line bg-panel">
        <header className="flex items-center justify-between border-b border-line px-3 py-2">
          <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
            <Layers size={12} className="text-muted2" /> Секции — где лежит объём
          </h3>
          <span className="text-[10px] text-muted2">клик — открыть в дереве</span>
        </header>
        <ul className="divide-y divide-line/60">
          {overview.sections
            .slice()
            .sort((a, b) => b.size - a.size)
            .map((section) => {
              const selected = selectedPaths.includes(section.path);
              return (
                <li key={section.path} className="group flex items-center gap-2 px-3 py-1.5">
                  <span className={cn("w-28 shrink-0 truncate font-mono text-[11px]", TYPE_STYLE[section.type])}>
                    {section.key}
                  </span>
                  <span className="w-16 shrink-0 text-[10.5px] text-muted2">{section.type}</span>
                  <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-panel3">
                    <span
                      className="absolute inset-y-0 left-0 rounded-full bg-accent/60"
                      style={{ width: `${Math.max(2, (section.size / maxSection) * 100)}%` }}
                    />
                  </span>
                  <span className="w-16 shrink-0 text-right font-mono text-[10.5px] text-muted">
                    {formatBytes(section.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectPath(section.path)}
                    title={selected ? "Убрать из выбора" : "Добавить в выбор"}
                    className={cn(
                      "h-4 w-4 shrink-0 rounded border transition-colors",
                      selected ? "border-accent bg-accent" : "border-line2 hover:border-accent/70",
                    )}
                  />
                  <IconButton title="Открыть в дереве" onClick={() => onOpenPath(section.path)}>
                    <ChevronRight size={12} />
                  </IconButton>
                </li>
              );
            })}
        </ul>
      </section>

      {overview.segments ? (
        <section className="rounded-lg border border-line bg-panel">
          <header className="flex items-center justify-between border-b border-line px-3 py-2">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
              <AudioLines size={12} className="text-muted2" /> Сегменты
            </h3>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-muted2">{overview.segments.path}</span>
              <Badge tone="accent">{formatNumber(overview.segments.count)}</Badge>
              <button
                type="button"
                onClick={() => onSelectPath(overview.segments!.path)}
                className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted hover:text-fg"
              >
                выбрать все
              </button>
            </div>
          </header>
          <div className="flex flex-wrap gap-1 px-3 py-2">
            {overview.segments.sample.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => onOpenPath(item.path)}
                title={`${item.path} · ${formatBytes(item.size)}`}
                className="rounded border border-line bg-panel2 px-2 py-1 text-[10.5px] text-muted transition-colors hover:border-accent/50 hover:text-fg"
              >
                {item.label}
                <span className="ml-1 text-muted2">{formatBytes(item.size)}</span>
              </button>
            ))}
            {overview.segments.count > overview.segments.sample.length ? (
              <span className="px-2 py-1 text-[10.5px] text-muted2">
                +{formatNumber(overview.segments.count - overview.segments.sample.length)}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-line bg-panel">
          <header className="border-b border-line px-3 py-2">
            <h3 className="text-[12px] font-semibold text-fg">Настройки запуска</h3>
          </header>
          <dl className="divide-y divide-line/60">
            {overview.settings.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-muted2">effectiveSettings отсутствует</p>
            ) : (
              overview.settings.map((item) => (
                <div key={item.key} className="flex items-start gap-2 px-3 py-1.5">
                  <dt className="w-40 shrink-0 truncate font-mono text-[10.5px] text-muted2" title={item.key}>
                    {item.key}
                  </dt>
                  <dd className="min-w-0 flex-1 break-words font-mono text-[11px] text-fg/90">{item.value}</dd>
                  <CopyButton getText={async () => item.value} />
                </div>
              ))
            )}
          </dl>
        </section>

        <section className="rounded-lg border border-line bg-panel">
          <header className="border-b border-line px-3 py-2">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
              <Boxes size={12} className="text-muted2" /> Связи
            </h3>
          </header>
          <div className="space-y-2 px-3 py-2 text-[11px]">
            <RefList label="inputRefs" values={overview.refs.inputRefs} onCopy={handleCopy} />
            <RefList label="sourceAssetRefs" values={overview.refs.sourceAssetRefs} onCopy={handleCopy} />
            <div className="flex items-center gap-2">
              <span className="w-32 shrink-0 font-mono text-[10.5px] text-muted2">segmentRefs</span>
              <span className="text-muted">{overview.refs.segmentRefs}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-32 shrink-0 font-mono text-[10.5px] text-muted2">audioRange</span>
              <span className="text-muted">{overview.refs.hasAudioRange ? "есть" : "нет"}</span>
            </div>
          </div>
        </section>
      </div>

      {overview.warnings.total > 0 ? (
        <section className="rounded-lg border border-warn/30 bg-warn/5">
          <header className="flex items-center justify-between border-b border-warn/20 px-3 py-2">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-warn">
              <AlertTriangle size={12} /> Предупреждения
            </h3>
            <div className="flex items-center gap-1.5">
              <Badge tone="warn">{formatNumber(overview.warnings.total)}</Badge>
              <CopyButton getText={async () => overview.warnings.items.join("\n")} label="все" />
            </div>
          </header>
          <ul className="max-h-64 space-y-1 overflow-y-auto px-3 py-2 font-mono text-[10.5px] leading-4 text-warn/90">
            {overview.warnings.items.map((item, index) => (
              <li key={index} className="break-words">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wide text-muted2">{label}</dt>
      <dd className={cn("truncate text-[11.5px] text-fg/90", mono && "font-mono")} title={value}>
        {value}
      </dd>
    </div>
  );
}

function RefList({
  label,
  values,
  onCopy,
}: {
  label: string;
  values: string[];
  onCopy: (value: string, label: string) => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-32 shrink-0 font-mono text-[10.5px] text-muted2">{label}</span>
      {values.length === 0 ? (
        <span className="text-muted2">—</span>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {values.slice(0, 8).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onCopy(value, label)}
              className="max-w-full truncate rounded border border-line bg-panel2 px-1.5 py-0.5 font-mono text-[10px] text-muted hover:border-accent/50 hover:text-fg"
              title={`${value} — клик, чтобы скопировать`}
            >
              {value.slice(0, 8)}…
            </button>
          ))}
          {values.length > 8 ? <span className="text-[10px] text-muted2">+{values.length - 8}</span> : null}
        </div>
      )}
    </div>
  );
}
