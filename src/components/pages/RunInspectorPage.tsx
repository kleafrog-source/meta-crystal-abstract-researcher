"use client";

import { useEffect, useState } from "react";
import { Workspace } from "@/components/run-inspector/Workspace";
import { ToastProvider } from "@/components/run-inspector/Toast";
import type { PublicArtifact, RunMeta } from "@/lib/run-inspector/types";

type CatalogResponse = {
  root: string;
  rootSource: string;
  builtAt: number;
  buildMs: number;
  runs: RunMeta[];
  artifacts: PublicArtifact[];
  totals: { runs: number; artifacts: number; bytes: number; partial: number; parseErrors: number };
};

export function RunInspectorPage({ onBack }: { onBack?: () => void }) {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialArtifactId, setInitialArtifactId] = useState<string | null>(null);

  useEffect(() => {
    setInitialArtifactId(new URLSearchParams(window.location.search).get("a"));
    let active = true;
    fetch("/api/run-inspector/catalog", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error ?? "Не удалось загрузить каталог запусков");
        if (active) setCatalog(payload as CatalogResponse);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => { active = false; };
  }, []);

  if (error) return <div role="alert" className="m-6 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{error}</div>;
  if (!catalog) return <div className="p-6 text-sm text-muted-foreground" role="status">Загружаю каталог запусков…</div>;

  return (
    <ToastProvider>
      <Workspace {...catalog} initialArtifactId={initialArtifactId} onBack={onBack} />
    </ToastProvider>
  );
}
