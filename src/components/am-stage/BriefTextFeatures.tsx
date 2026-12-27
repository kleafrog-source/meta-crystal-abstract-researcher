"use client";

import { useMemo, useState } from "react";
import type { ActiveParameter } from "@/lib/rag-v3/types";
import { Button } from "@/components/ui/button";
import { useUiText } from "@/lib/ui-i18n";

type TextIndex = "qwen3" | "embeddinggemma2";

function valueText(value: unknown): string {
  if (value === undefined) return "unset";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function BriefTextFeatures({
  brief,
  qwenParameters,
  gemmaParameters,
}: {
  brief: string;
  qwenParameters: ActiveParameter[];
  gemmaParameters: ActiveParameter[];
}) {
  const t = useUiText();
  const [index, setIndex] = useState<TextIndex>("qwen3");
  const [limit, setLimit] = useState(12);
  const [exclude, setExclude] = useState("");
  const [output, setOutput] = useState("");
  const parameters = index === "qwen3" ? qwenParameters : gemmaParameters;
  const visible = useMemo(() => parameters.slice(0, Math.max(1, Math.min(100, limit))), [parameters, limit]);

  const build = () => {
    const excluded = new Set(exclude.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean));
    const entries = visible.map((parameter) => ({
      technical_name: parameter.technical_name,
      name: parameter.name_ru || parameter.technical_name,
      current_value: parameter.selected_value ?? parameter.current_value ?? parameter.suggested_value,
      tags: [...parameter.lyria_prompt_tags, ...parameter.semantic_keywords].filter((tag) => !excluded.has(tag.toLowerCase())),
      description: parameter.description_en || parameter.description_ru || "",
    }));
    const body = [
      `Index: ${index}`,
      `Brief: ${brief.trim() || "(empty)"}`,
      `Parameters: ${entries.length}`,
      "",
      ...entries.map((entry) => `${entry.technical_name} = ${valueText(entry.current_value)}${entry.tags.length ? ` | ${entry.tags.join(", ")}` : ""}${entry.description ? ` | ${entry.description}` : ""}`),
    ].join("\n");
    setOutput(body);
  };

  const exportFile = (format: "json" | "md") => {
    const excluded = new Set(exclude.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean));
    const payload = { index, brief, parameter_count: visible.length, parameters: visible.map((parameter) => ({ technical_name: parameter.technical_name, name_ru: parameter.name_ru, value: parameter.selected_value ?? parameter.current_value ?? parameter.suggested_value, tags: [...parameter.lyria_prompt_tags, ...parameter.semantic_keywords].filter((tag) => !excluded.has(tag.toLowerCase())) })) };
    const content = format === "json" ? JSON.stringify(payload, null, 2) : [`# Brief text features`, ``, `Index: ${index}`, ``, `## Brief`, brief || "(empty)", ``, `## Parameters`, ...payload.parameters.map((parameter) => `- **${parameter.technical_name}**: ${valueText(parameter.value)}${parameter.tags.length ? ` — ${parameter.tags.join(", ")}` : ""}`)].join("\n");
    const url = URL.createObjectURL(new Blob([content], { type: format === "json" ? "application/json" : "text/markdown" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `brief-${index}-text-features.${format === "json" ? "json" : "md"}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <details className="rounded-lg border border-cyan-400/20 bg-black/30 p-3">
      <summary className="cursor-pointer list-none font-mono text-[10px] uppercase tracking-wider text-cyan-200 [&::-webkit-details-marker]:hidden">{t("Brief text features")}</summary>
      <div className="mt-3 space-y-2">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,2fr)]">
          <label className="text-[10px] text-zinc-400">{t("Text index")}<select className="mt-1 h-8 w-full rounded border border-white/15 bg-zinc-950 px-2 text-xs text-zinc-100" value={index} onChange={(event) => { setIndex(event.target.value as TextIndex); setOutput(""); }}><option value="qwen3">Qwen3</option><option value="embeddinggemma2">EmbeddingGemma 2</option></select></label>
          <label className="text-[10px] text-zinc-400">Top-K<input className="mt-1 h-8 w-full rounded border border-white/15 bg-black/50 px-2 text-xs text-zinc-100" type="number" min={1} max={100} value={limit} onChange={(event) => setLimit(Math.max(1, Math.min(100, Number(event.target.value) || 1)))} /></label>
          <label className="text-[10px] text-zinc-400">{t("Exclude tags (comma-separated)")}<input className="mt-1 h-8 w-full rounded border border-white/15 bg-black/50 px-2 text-xs text-zinc-100" value={exclude} onChange={(event) => setExclude(event.target.value)} /></label>
        </div>
        <p className="text-[10px] text-zinc-500">{parameters.length ? `${visible.length} / ${parameters.length} · ${index}` : t("No search results in this index yet.")}</p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={build} disabled={!parameters.length}>{t("Build text features")}</Button>
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(output)} disabled={!output}>{t("Copy text")}</Button>
          <Button size="sm" variant="outline" onClick={() => exportFile("json")} disabled={!parameters.length}>{t("Export JSON")}</Button>
          <Button size="sm" variant="outline" onClick={() => exportFile("md")} disabled={!parameters.length}>{t("Export Markdown")}</Button>
        </div>
        {output ? <textarea readOnly aria-label={t("Brief text features")} value={output} className="min-h-48 w-full resize-y rounded border border-white/10 bg-black/50 p-2 font-mono text-[10px] leading-relaxed text-zinc-200" /> : null}
      </div>
    </details>
  );
}
