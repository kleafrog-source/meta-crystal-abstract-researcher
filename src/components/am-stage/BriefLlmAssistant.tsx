"use client";

import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiText } from "@/lib/ui-i18n";

type BriefProvider = "freellmapi" | "ollama";

export function BriefLlmAssistant({ onApply }: { onApply: (brief: string) => void }) {
  const t = useUiText();
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState<BriefProvider>("freellmapi");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completedBy, setCompletedBy] = useState("");

  const generate = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError("");
    setCompletedBy("");
    try {
      const response = await fetch("/api/am-stage/brief-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: prompt.trim(), provider }),
      });
      const result = await response.json() as { brief?: string; provider?: string; model?: string; error?: string };
      if (!response.ok || !result.brief) throw new Error(result.error || `HTTP ${response.status}`);
      onApply(result.brief);
      setCompletedBy(`${result.provider ?? provider} · ${result.model ?? ""}`.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details open aria-labelledby="am-stage-brief-assistant-title" className="mb-2 rounded-lg border border-cyan-400/20 bg-cyan-950/10 p-3">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <div>
          <h3 id="am-stage-brief-assistant-title" className="text-xs font-semibold text-zinc-200">{t("Brief assistant")}</h3>
          <p className="mt-0.5 text-[10px] text-zinc-500">{t("Describe the sound you want; the generated text will replace the Brief below.")}</p>
        </div>
        <ChevronDown className="am-stage-disclosure-chevron size-3.5 shrink-0 text-zinc-400" />
      </summary>
      <div className="mt-2 space-y-2">
        <div className="flex justify-end">
        <label className="flex items-center gap-2 text-[10px] text-zinc-400">
          <span>{t("Provider")}</span>
          <select aria-label={t("Brief assistant provider")} value={provider} disabled={busy} onChange={(event) => setProvider(event.target.value as BriefProvider)} className="h-8 rounded-md border border-white/15 bg-zinc-950 px-2 text-xs text-zinc-100">
            <option value="freellmapi">FreeLLMAPI</option>
            <option value="ollama">Ollama</option>
          </select>
        </label>
        </div>
      <label className="sr-only" htmlFor="am-stage-brief-assistant-prompt">{t("Prompt for Brief")}</label>
      <textarea id="am-stage-brief-assistant-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={4000} rows={2} disabled={busy} placeholder={t("Example: write a polished drum and bass sound Brief")}
        className="w-full resize-y rounded-md border border-white/15 bg-black/40 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="h-8 border-cyan-400/30 text-cyan-100 hover:bg-cyan-950/40" onClick={() => void generate()} disabled={busy || !prompt.trim()}>
          <Sparkles className="mr-1.5 size-3.5" />{busy ? t("Generating Brief…") : t("Generate and fill Brief")}
        </Button>
        {completedBy ? <span role="status" className="text-[10px] text-emerald-300">{t("Brief filled")}: {completedBy}</span> : null}
        {error ? <span role="alert" className="text-[10px] text-rose-300">{error}</span> : null}
      </div>
      </div>
    </details>
  );
}
