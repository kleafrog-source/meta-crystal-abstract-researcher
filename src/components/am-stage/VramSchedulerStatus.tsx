"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AdmissionDecision, VramHolder, VramTelemetry } from "@/lib/vram/types";

interface VramStatusResponse {
  ok: boolean;
  mode: "off" | "observe" | "enforce";
  telemetry: VramTelemetry;
  holders: VramHolder[];
  holderNotes: string[];
  lease: { ownerInstanceId: string; holder: string; runId: string | null; expiresAt: number } | null;
  estimate: { bytes: number; basis: string };
  reserveBytes: number;
  admission: AdmissionDecision;
}

const mib = (bytes: number | null | undefined) => bytes == null ? "неизвестно" : `${(bytes / 1024 ** 2).toFixed(0)} MiB`;

export function VramSchedulerStatus() {
  const [snapshot, setSnapshot] = useState<VramStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/vram/status", { cache: "no-store" });
      const payload = await response.json() as VramStatusResponse & { error?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
      setSnapshot(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const telemetry = snapshot?.telemetry;
  const decision = snapshot?.admission;
  const decisionClass = decision?.kind === "admit" ? "text-emerald-300" : decision?.kind === "wait" ? "text-amber-200" : "text-rose-300";

  return <section className="space-y-2 rounded-md border border-cyan-400/25 bg-cyan-950/10 p-2 text-[11px]" aria-label="Состояние планировщика VRAM" aria-live="polite" aria-busy={loading}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="font-semibold">Планировщик VRAM <span className="ml-1 rounded border border-border px-1.5 py-0.5 font-normal">{snapshot?.mode ?? "…"}</span></div>
      <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[10px]" onClick={() => void refresh()} disabled={loading}>
        <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
        {loading ? "Проверка…" : "Обновить статус"}
      </Button>
    </div>
    {error && <p role="alert" className="rounded border border-rose-500/30 bg-rose-950/20 p-2 text-rose-200">Статус недоступен: {error}</p>}
    {snapshot && telemetry && decision && <>
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        <div>Источник: <strong>{telemetry.source}</strong> · {telemetry.freshness}/{telemetry.confidence}</div>
        <div>VRAM занято: <strong>{mib(telemetry.usedBytes)}</strong> / {mib(telemetry.totalBytes)}</div>
        <div>Свободно (total − used): <strong>{mib(telemetry.freeBytes)}</strong> · резерв {mib(snapshot.reserveBytes)}</div>
        <div>Оценка пика: <strong>{mib(snapshot.estimate.bytes)}</strong> · {snapshot.estimate.basis}</div>
        <div>Снимок: {new Date(telemetry.observedAt).toLocaleTimeString()} · возраст {Math.max(0, Date.now() - telemetry.observedAt)} ms</div>
        <div>Lease: {snapshot.lease ? `${snapshot.lease.holder} · до ${new Date(snapshot.lease.expiresAt).toLocaleTimeString()}` : "свободен"}</div>
      </div>
      <div className={`rounded border border-border/70 bg-background/40 p-2 ${decisionClass}`}>
        <strong>Решение: {decision.kind}</strong> · {decision.reason}
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">Обнаруженные GPU-держатели · {snapshot.holders.length}</summary>
        <ul className="mt-1 space-y-1">
          {snapshot.holders.map((holder) => <li key={holder.id} className="rounded border border-border/50 px-2 py-1">
            <strong>{holder.label}</strong> · {holder.activity} · {mib(holder.usedBytes)}{holder.model ? ` · ${holder.model}` : ""}
            {holder.pinnedReason && <span className="block text-amber-200">Закреплён: {holder.pinnedReason}</span>}
          </li>)}
          {snapshot.holders.length === 0 && <li className="text-muted-foreground">Активные держатели не обнаружены этим снимком.</li>}
        </ul>
        {snapshot.holderNotes.map((note) => <p key={note} className="mt-1 text-amber-200">{note}</p>)}
      </details>
      <p className="text-[10px] text-muted-foreground">Проверка статуса только читает телеметрию. Автоматическая выгрузка моделей не выполняется; «свободно» вычислено как total − used и может не учитывать резерв драйвера.</p>
    </>}
    {!snapshot && !error && <p className="text-muted-foreground">Получение первого снимка VRAM…</p>}
  </section>;
}
