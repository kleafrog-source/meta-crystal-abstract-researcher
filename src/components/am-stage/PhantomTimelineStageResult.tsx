"use client";

import { useMemo } from "react";
import { extractPhantomTimelineContract, projectPhantomTimelineStageView } from "@/lib/am-stage-automation/phantom-timeline-stage-view";

function display(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "—";
  if (value === null) return "null";
  try { return JSON.stringify(value); } catch { return String(value); }
}

function ParameterRows({ title, rows }: { title: string; rows: unknown[] }) {
  return <section className="min-w-0 rounded border border-border/60 p-2" aria-label={`${title} phantom parameters`}>
    <h3 className="flex items-center justify-between gap-2 text-[10px] font-semibold"><span>{title}</span><span>{rows.length}</span></h3>
    {rows.length ? <div className="mt-1 max-h-56 overflow-auto"><table className="w-full text-left text-[9px]"><thead className="text-muted-foreground"><tr><th className="pr-2">Параметр</th><th>Выбранное значение</th></tr></thead><tbody>{rows.slice(0, 100).map((value, index) => {
      const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
      const name = typeof row.technical_name === "string" ? row.technical_name : `row ${index + 1}`;
      const selected = row.current_value ?? row.selected_value ?? row.suggested_value;
      return <tr key={`${name}-${index}`} className="border-t border-border/40"><td className="max-w-48 truncate pr-2 font-mono" title={name}>{name}</td><td className="max-w-48 truncate font-mono" title={display(selected)}>{display(selected)}</td></tr>;
    })}</tbody></table>{rows.length > 100 ? <p className="pt-1 text-[9px] text-muted-foreground">Показаны первые 100 из {rows.length}</p> : null}</div> : <p className="mt-1 text-[9px] text-muted-foreground">В этом окне модель не вернула параметры.</p>}
  </section>;
}

export function PhantomTimelineStageResult({ data, artifactId, selectedWindowId, onWindowChange }: { data: unknown; artifactId: string; selectedWindowId?: string; onWindowChange?: (id: string) => void }) {
  const view = useMemo(() => projectPhantomTimelineStageView(data), [data]);
  if (!view) return null;
  const selected = view.windows.find((window) => window.id === selectedWindowId) ?? view.windows[0]!;
  const exportContract = extractPhantomTimelineContract(data);
  const downloadContract = () => {
    if (!exportContract) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportContract, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "flowmusic-priority-timeline-v3-phantom.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return <section className="mt-2 space-y-2 rounded border border-violet-400/40 bg-violet-950/10 p-2" aria-label="Phantom Timeline V3 fragments" data-am-stage-phantom-timeline>
    <header className="flex flex-wrap items-center justify-between gap-2 text-[10px]"><strong>FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM</strong><span>{view.windows.length} окон · {view.durationSeconds.toFixed(2)} s · только текст</span><button type="button" disabled={!exportContract} onClick={downloadContract} className="rounded border border-violet-300/40 px-2 py-1 text-violet-100 hover:bg-violet-900/40 disabled:opacity-40">Экспорт FlowMusic V3 Phantom JSON</button></header>
    <label className="flex flex-wrap items-center gap-2 text-[10px]"><span>Фантомный фрагмент</span><select className="h-7 min-w-48 flex-1 rounded border border-border bg-background px-2" aria-label="Выбранный фантомный фрагмент" value={selected.id} onChange={(event) => onWindowChange?.(event.target.value)}>{view.windows.map((window) => <option key={window.id} value={window.id}>{window.index}. {window.id} · {window.startSeconds.toFixed(2)}–{window.endSeconds.toFixed(2)} s</option>)}</select><span className="font-mono">{(selected.startNormalized * 100).toFixed(1)}–{(selected.endNormalized * 100).toFixed(1)}%</span></label>
    <div className="rounded border border-border/60 p-2"><h3 className="text-[10px] font-semibold">Введённый Brief этого фрагмента</h3><p className="mt-1 whitespace-pre-wrap text-[10px]">{selected.brief || "Brief пуст."}</p>{selected.retrievalQuery ? <details className="mt-1"><summary className="cursor-pointer text-[9px] text-muted-foreground">Фактический запрос retrieval для окна</summary><pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap text-[9px]">{selected.retrievalQuery}</pre></details> : null}</div>
    <div className="grid gap-2 md:grid-cols-2"><ParameterRows title="Qwen · text" rows={selected.qwen} /><ParameterRows title="EmbeddingGemma · text resolved" rows={selected.gemmaText} /></div>
    <p className="break-all text-[9px] text-muted-foreground">Просмотр только для чтения · без аудио · artifact <code>{artifactId}</code></p>
  </section>;
}
