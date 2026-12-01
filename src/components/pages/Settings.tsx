"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FieldHint } from "@/components/ui/field-hint";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { AMIcon } from "@/components/ui/am-icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Cpu,
  Database,
  Info,
  Loader2,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Square,
  Wifi,
  WifiOff,
  XCircle,
} from "@/components/icons";
import { useToast } from "@/hooks/use-toast";
import { apiPost, apiPut, useFetch } from "@/hooks/use-fetch";
import { AppearanceEditor } from "@/components/settings/AppearanceEditor";
import { ParameterTitlePreference } from "@/components/settings/ParameterTitlePreference";
import { InterfaceLanguagePreference } from "@/components/settings/InterfaceLanguagePreference";
import { UiRenderingPreferences } from "@/components/settings/UiRenderingPreferences";
import { DEFAULT_CAPABILITY_REGISTRY, MODEL_SLOT_IDS, normalizeCapabilityRegistry, type CapabilityRegistry, type ModelSlotId } from "@/lib/capability-registry";
import { useUiText } from "@/lib/ui-i18n";

interface SettingsData {
  ok: boolean;
  llm: {
    provider: "ollama" | "freellmapi" | "atomic-chat" | "mock";
    ollamaUrl: string;
    freeLLMApiUrl: string;
    freeLLMApiModel: string;
    chatModel: string;
    embedModel: string;
    temperature: number;
    topP: number;
    maxTokens: number;
    atomicBaseUrl: string;
    atomicAgentModel: string;
    atomicEmbeddingModel: string;
    atomicDecisionBaseUrl: string;
    atomicDecisionModel: string;
    capabilityRegistry: CapabilityRegistry;
  };
}

interface ModelsData {
  ok: boolean;
  provider: string;
  reachable: boolean;
  currentChatModel: string;
  currentEmbedModel: string;
  models: Array<{
    id: string;
    name: string;
    size?: number;
    quantization?: string;
    family?: string;
    capabilities?: string[];
    inputModalities?: string[];
    outputModalities?: string[];
    ownedBy?: string;
    local?: boolean;
  }>;
}

interface AtomicModelsData {
  roles: Record<"llm" | "embedding" | "decision", { status: string; message: string; models: Array<{ id: string; name: string }> }>;
}

interface AtomicEmbeddingCheck {
  model: string;
  dimensions: number;
}

interface IndexTaskEvent {
  event: "log" | "progress" | "data" | "error" | "done" | "closed";
  level?: "info" | "warn" | "error" | "success";
  msg?: string;
  value?: number;
  step?: string;
  payload?: { processed?: number; total?: number };
  result?: {
    total?: number;
    processed?: number;
    embedded?: number;
    skipped?: number;
    failed?: number;
    cancelled?: boolean;
    elapsedMs?: number;
  };
}

const MODEL_SLOT_HELP: Record<ModelSlotId, string> = {
  textEmbedding: "Qwen-style text retrieval, composite index, and Qwen anchors.",
  multimodalEmbedding: "Gemma text, audio, and image queries and Gemma index banks.",
  textLlm: "Strict JSON and catalogue enrichment.",
  audioLlm: "LFM3 audio description and transcription tasks.",
  clap: "Audio-to-parameter similarity model and local device.",
  siglip2: "Spectrogram or image-to-parameter model and local CPU path.",
  helm: "Audio gate classification; disabled until the runtime is available.",
  voice: "Voice presentation and has-vocals analysis.",
  indic: "Indic language identification.",
  atomicEmbedding: "Atomic Chat embedding endpoint; explicit role only, no automatic reindexing.",
  atomicDecision: "Laya typed-decision API at /v1/systemone; separate from text generation.",
  atomicAgent: "Atomic Chat text and agent calls through OpenAI-compatible chat completions.",
  classicDsp: "Classic DSP and MIR feature extraction, such as librosa.",
};

const CAPABILITY_HELP: Record<string, string> = {
  "text.qwen.resolved": "Qwen text retrieval with resolved values.",
  "text.gemma.awtd": "Gemma text query retrieves parameters and selects candidate values with explicit status and reason.",
  "text.gemma.resolved": "Reselects values for the explicit Gemma AWTD parameter bank using the current Brief and available value candidates.",
  "audio.clap.resolved": "CLAP audio retrieval and values.",
  "audio.gemma.awtd": "Gemma audio query retrieves parameters and selects candidate values with explicit status and reason.",
  "audio.gemma.resolved": "Selects values for the explicit Gemma audio AWTD parameter bank using the current Brief and matching-window CLAP values.",
  "spec.siglip.resolved": "SigLIP spectrogram retrieval.",
  "spec.gemma.*": "Search the current SigLIP spectrogram frame with Gemma against the existing Gemma text-parameter index. Explicit action only; the model is unloaded after the query.",
  "side-meta.helm": "Optional audio gates; unavailable by default.",
  "side-meta.voice": "Voice presentation classification.",
  "side-meta.indic": "Indic language identification.",
  "side-meta.librosa": "On-demand acoustic and MIR features.",
  "side-meta.lfm3": "LFM3 audio-to-text.",
};

function ModelSelect({ ariaLabel, value, models, onChange, placeholder }: { ariaLabel: string; value: string; models: Array<{ id: string; name: string }>; onChange: (value: string) => void; placeholder: string }) {
  return <select aria-label={ariaLabel} className="h-9 w-full rounded border border-input bg-background px-2 font-mono text-sm" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{placeholder}</option>
    {models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
  </select>;
}

function atomicRoleStatusLabel(status: string): string {
  switch (status) {
    case "available": return "доступен";
    case "available_unverified": return "список доступен; источник не подтверждён";
    case "manual": return "модель задаётся вручную";
    case "auth_required": return "ключ не принят";
    case "unsupported": return "нет поддержки";
    case "unavailable": return "недоступен";
    default: return status;
  }
}

export function Settings() {
  const t = useUiText();
  const { data, refresh } = useFetch<SettingsData>("/api/settings");
  const [llm, setLlm] = useState<SettingsData["llm"] | null>(null);
  const [models, setModels] = useState<ModelsData | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [atomicModels, setAtomicModels] = useState<AtomicModelsData | null>(null);
  const [atomicLoading, setAtomicLoading] = useState(false);
  const [atomicEmbeddingLoading, setAtomicEmbeddingLoading] = useState(false);
  const [atomicEmbeddingCheck, setAtomicEmbeddingCheck] = useState<AtomicEmbeddingCheck | null>(null);
  const [kbIndexing, setKbIndexing] = useState(false);
  const [kbIndexProgress, setKbIndexProgress] = useState<{ total: number; embedded: number } | null>(null);
  const [crystalIndexTaskId, setCrystalIndexTaskId] = useState<string | null>(null);
  const [crystalIndexStatus, setCrystalIndexStatus] = useState<"idle" | "running" | "done" | "failed" | "cancelled">("idle");
  const [crystalIndexProgress, setCrystalIndexProgress] = useState<{ processed: number; total: number; percent: number }>({
    processed: 0,
    total: 0,
    percent: 0,
  });
  const [crystalIndexSummary, setCrystalIndexSummary] = useState<IndexTaskEvent["result"] | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    // Hydrate editable settings from the server response once it is available.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data?.llm) setLlm(data.llm);
  }, [data]);

  useEffect(() => {
    if (!crystalIndexTaskId) return;
    const es = new EventSource(`/api/llm/index_crystals/stream/${crystalIndexTaskId}`);
    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as IndexTaskEvent;
        if (payload.event === "progress") {
          const processed = payload.payload?.processed ?? crystalIndexProgress.processed;
          const total = payload.payload?.total ?? crystalIndexProgress.total;
          setCrystalIndexProgress({
            processed,
            total,
            percent: payload.value ?? (total > 0 ? Math.round((processed / total) * 100) : 0),
          });
        }
        if (payload.event === "done") {
          const result = payload.result ?? null;
          setCrystalIndexSummary(result);
          setCrystalIndexStatus(result?.cancelled ? "cancelled" : "done");
          es.close();
          toast({
            title: result?.cancelled ? "Индексация остановлена" : "Индексация завершена",
            description: result
              ? `Обработано ${result.processed ?? 0}/${result.total ?? 0}, embedding: ${result.embedded ?? 0}, ошибок: ${result.failed ?? 0}`
              : "Фоновая задача завершилась.",
          });
        }
        if (payload.event === "error") {
          setCrystalIndexStatus("failed");
          es.close();
          toast({
            title: "Ошибка индексации кристаллов",
            description: payload.msg ?? "Неизвестная ошибка",
            variant: "destructive",
          });
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [crystalIndexTaskId, crystalIndexProgress.processed, crystalIndexProgress.total, toast]);

  const refreshModels = async () => {
    setModelsLoading(true);
    try {
      const params = new URLSearchParams({ provider: llm?.provider ?? "ollama", ...(llm?.provider === "freellmapi" ? { baseUrl: llm.freeLLMApiUrl } : {}) });
      const response = await fetch(`/api/llm/models?${params}`, { cache: "no-store" });
      const payload = await response.json();
      setModels(payload);
      if (payload.reachable) {
        toast({
          title: "Список моделей обновлен",
          description: `Найдено ${payload.models.length} моделей.`,
        });
      } else {
        toast({
          title: `${payload.provider ?? "LLM"} недоступен`,
          description: payload.error ?? "Проверьте сервер и настройки провайдера.",
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({
        title: "Ошибка",
        description: (error as Error).message,
        variant: "destructive",
      });
    } finally {
      setModelsLoading(false);
    }
  };

  const refreshAtomicModels = async () => {
    if (!llm) return;
    setAtomicLoading(true);
    try {
      const response = await fetch(`/api/atomic-chat/models?atomicBaseUrl=${encodeURIComponent(llm.atomicBaseUrl)}&decisionBaseUrl=${encodeURIComponent(llm.atomicDecisionBaseUrl)}`, { cache: "no-store" });
      const payload = await response.json() as AtomicModelsData;
      setAtomicModels(payload);
    } catch {
      setAtomicModels({ roles: { llm: { status: "unavailable", message: "Atomic Chat недоступен", models: [] }, embedding: { status: "unsupported", message: "Каталог не опубликован API", models: [] }, decision: { status: "unavailable", message: "Decision API недоступен", models: [] } } });
    } finally { setAtomicLoading(false); }
  };

  const checkAtomicEmbedding = async () => {
    if (!llm?.atomicEmbeddingModel.trim()) return;
    const model = llm.atomicEmbeddingModel.trim();
    setAtomicEmbeddingLoading(true);
    setAtomicEmbeddingCheck(null);
    try {
      const response = await fetch("/api/atomic-chat/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, text: "MMSS Atomic Chat embedding connection check." }),
      });
      const result = await response.json() as { ok?: boolean; model?: string; dimensions?: number; error?: string };
      if (!response.ok || !result.ok || !result.model || !result.dimensions) throw new Error(result.error ?? "Atomic embedding request failed");
      setAtomicEmbeddingCheck({ model, dimensions: result.dimensions });
      toast({ title: "Atomic Embedding подключён", description: `${model} · ${result.dimensions} измерения`, duration: 10000 });
    } catch (error) {
      toast({ title: "Проверка Atomic Embedding не прошла", description: (error as Error).message, variant: "destructive" });
    } finally {
      setAtomicEmbeddingLoading(false);
    }
  };

  const save = async () => {
    if (!llm) return;
    try {
      const normalizedRegistry = normalizeCapabilityRegistry(llm.capabilityRegistry);
      const updated = { ...llm, capabilityRegistry: normalizedRegistry };
      await apiPut("/api/settings", updated);
      window.dispatchEvent(new CustomEvent("am-model-aliases:changed", { detail: { registry: normalizedRegistry } }));
      setLlm(updated);
      toast({ title: "Настройки сохранены" });
      refresh();
    } catch (error) {
      toast({
        title: "Ошибка сохранения",
        description: (error as Error).message,
        variant: "destructive",
      });
    }
  };

  const indexKB = async (force: boolean) => {
    setKbIndexing(true);
    setKbIndexProgress(null);
    try {
      const payload = await apiPost<{
        synced: { total: number; byKind: Record<string, number> };
        embedded: { total: number; embedded: number; skipped: number };
      }>("/api/llm/index_kb", { force });
      setKbIndexProgress({
        total: payload.embedded.total,
        embedded: payload.embedded.embedded,
      });
      toast({
        title: "Индексация базы знаний завершена",
        description: `Синхронизировано ${payload.synced.total}, новых embedding ${payload.embedded.embedded}.`,
      });
    } catch (error) {
      toast({
        title: "Ошибка индексации базы знаний",
        description: (error as Error).message,
        variant: "destructive",
      });
    } finally {
      setKbIndexing(false);
    }
  };

  const startCrystalIndex = async (force: boolean) => {
    try {
      setCrystalIndexSummary(null);
      setCrystalIndexStatus("running");
      setCrystalIndexProgress({ processed: 0, total: 0, percent: 0 });
      const payload = await apiPost<{ taskId: string }>("/api/llm/index_crystals/start", { force });
      setCrystalIndexTaskId(payload.taskId);
      toast({
        title: "Фоновая индексация кристаллов запущена",
        description: force ? "Будут пересчитаны все embedding." : "Будут обработаны только записи без embedding.",
      });
    } catch (error) {
      setCrystalIndexStatus("failed");
      toast({
        title: "Не удалось запустить индексацию",
        description: (error as Error).message,
        variant: "destructive",
      });
    }
  };

  const stopCrystalIndex = async () => {
    if (!crystalIndexTaskId) return;
    try {
      await apiPost(`/api/llm/index_crystals/stop/${crystalIndexTaskId}`, {});
      toast({ title: "Команда остановки отправлена" });
    } catch (error) {
      toast({
        title: "Не удалось остановить индексацию",
        description: (error as Error).message,
        variant: "destructive",
      });
    }
  };

  const presetModels = useMemo(
    () => [
      "mmss-qwen2.5-3b-cpu2:latest",
      "mmss-qwen2.5-3b:latest",
      "hermes3-3b-cpu2:latest",
      "hermes3:3b",
      "llama3:latest",
      "qwen2.5-coder-3b-cpu:latest",
      "qwen2.5-coder-7b-cpu:latest",
      "mmss-qwen3.5-0.8b:latest",
      "mmss-qwen2.5-0.5b:latest",
    ],
    [],
  );
  const embedPresets = useMemo(
    () => [
      "qwen3-embedding:0.6b",
      "embeddinggemma:300m",
      "nomic-embed-text",
      "all-minilm",
    ],
    [],
  );
  const textModel = llm?.provider === "freellmapi" ? llm.freeLLMApiModel : llm?.chatModel;
  const setTextModel = (chatModel: string) => setLlm((current) => current ? current.provider === "freellmapi" ? { ...current, freeLLMApiModel: chatModel } : { ...current, chatModel } : current);
  const capabilityRegistry = llm?.capabilityRegistry ?? DEFAULT_CAPABILITY_REGISTRY;
  const updateCapabilityRegistry = (registry: CapabilityRegistry) => setLlm((current) => current ? { ...current, capabilityRegistry: registry } : current);
  const updateModelSlot = (id: ModelSlotId, patch: Partial<CapabilityRegistry["modelSlots"][ModelSlotId]>) => setLlm((current) => {
    if (!current) return current;
    const previous = current.capabilityRegistry.modelSlots[id];
    const nextModelId = patch.modelId;
    return {
      ...current,
      ...(id === "atomicEmbedding" && nextModelId !== undefined ? { atomicEmbeddingModel: nextModelId } : {}),
      ...(id === "atomicDecision" && nextModelId !== undefined ? { atomicDecisionModel: nextModelId } : {}),
      ...(id === "atomicAgent" && nextModelId !== undefined ? { atomicAgentModel: nextModelId, ...(current.provider === "atomic-chat" ? { chatModel: nextModelId } : {}) } : {}),
      capabilityRegistry: { ...current.capabilityRegistry, modelSlots: { ...current.capabilityRegistry.modelSlots, [id]: { ...previous, ...patch } } },
    };
  });

  if (!llm) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-border bg-card/30 px-6 py-5 backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-glow-emerald"><AMIcon name="settings" size="md" bright />Настройки</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Конфигурация LLM, моделей и фоновой индексации для чата и интерпретации.
            </p>
          </div>
          <Button onClick={save}>
            <Save className="mr-1.5 h-3.5 w-3.5" />
            Сохранить
          </Button>
        </div>
      </header>

      <div className="max-w-5xl flex-1 space-y-4 overflow-y-auto p-6">
        <InterfaceLanguagePreference />
        <ParameterTitlePreference />
        <UiRenderingPreferences />
        <AppearanceEditor />
        <Card>
          <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm"><Cpu className="h-4 w-4 text-cyan-400" />{t("Model & capability registry")}</CardTitle>
              <CardDescription>{t("Choose model IDs and providers, then enable the product banks and optional analysis features. Changes take effect after Save.")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-2 md:grid-cols-2">
              {MODEL_SLOT_IDS.map((id) => {
                const slot = capabilityRegistry.modelSlots[id];
                return <div key={id} className="grid min-w-0 grid-cols-1 items-center gap-2 rounded border border-border p-2 sm:grid-cols-[minmax(0,1fr)_7rem_4.5rem_8rem_auto]">
                  <Input aria-label={`${id} model`} title={t("Model ID or local model path")} placeholder={t("Model ID")} value={slot.modelId} onChange={(event) => updateModelSlot(id, { modelId: event.target.value })} />
                  <Input aria-label={`${id} short name`} title={t("Visible lowercase model alias")} placeholder={t("Short name")} maxLength={32} pattern="[a-z0-9_-]+" value={slot.shortName} onChange={(event) => updateCapabilityRegistry({ ...capabilityRegistry, modelSlots: { ...capabilityRegistry.modelSlots, [id]: { ...slot, shortName: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") } } })} />
                  <Input aria-label={`${id} glyph`} title={t("1–3 character UI mark; blank auto-generates on Save")} placeholder={t("Glyph")} maxLength={3} value={slot.glyph} onChange={(event) => updateCapabilityRegistry({ ...capabilityRegistry, modelSlots: { ...capabilityRegistry.modelSlots, [id]: { ...slot, glyph: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) } } })} />
                  <select aria-label={`${id} provider`} title="Provider" className="h-9 rounded border border-input bg-background px-2 text-sm" value={slot.provider} onChange={(event) => updateModelSlot(id, { provider: event.target.value as typeof slot.provider })}><option value="ollama">Ollama</option><option value="local">Local</option><option value="atomic-chat">Atomic Chat</option><option value="none">None</option></select>
                  <div className="flex items-center gap-2"><span className="truncate text-xs text-muted-foreground" title={t(MODEL_SLOT_HELP[id])}>{id}</span><input aria-label={`Enable ${id}`} title={`Enable ${id}`} type="checkbox" checked={slot.enabled} onChange={(event) => updateCapabilityRegistry({ ...capabilityRegistry, modelSlots: { ...capabilityRegistry.modelSlots, [id]: { ...slot, enabled: event.target.checked } } })} /></div>
                </div>;
              })}
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t("Banks and capabilities")}</h3>
              <div className="divide-y divide-border rounded border border-border">
                {Object.entries(capabilityRegistry.capabilities).map(([id, setting]) => <div key={id} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(9rem,14rem)] items-center gap-3 p-2 text-sm">
                  <input aria-label={`Enable ${id}`} title={`Enable ${id}`} type="checkbox" checked={setting.enabled} onChange={(event) => updateCapabilityRegistry({ ...capabilityRegistry, capabilities: { ...capabilityRegistry.capabilities, [id]: { ...setting, enabled: event.target.checked } } })} />
                  <code className="truncate" title={t(CAPABILITY_HELP[id] ?? id)}>{id}</code>
                  <select aria-label={`${id} model slot`} title="Bound model slot" className="h-8 rounded border border-input bg-background px-2 text-xs" value={setting.modelSlot} onChange={(event) => updateCapabilityRegistry({ ...capabilityRegistry, capabilities: { ...capabilityRegistry.capabilities, [id]: { ...setting, modelSlot: event.target.value as ModelSlotId } } })}>{MODEL_SLOT_IDS.map((slotId) => <option key={slotId} value={slotId}>{slotId}</option>)}</select>
                </div>)}
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Cpu className="h-4 w-4 text-emerald-400" />
              LLM-провайдер
            </CardTitle>
            <CardDescription>Выбор текстового провайдера. Embedding остаётся на Ollama.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <ProviderCard
                label="Ollama"
                description="Локальный сервер моделей. Нужен для чата, интерпретации и embedding."
                icon={<Server className="h-5 w-5" />}
                active={llm.provider === "ollama"}
                onClick={() => setLlm({ ...llm, provider: "ollama" })}
              />
              <ProviderCard
                label="FreeLLMAPI"
                description="Серверная маршрутизация текстовых моделей; ключ хранится только в окружении сервера."
                icon={<Wifi className="h-5 w-5" />}
                active={llm.provider === "freellmapi"}
                onClick={() => setLlm({ ...llm, provider: "freellmapi" })}
              />
              <ProviderCard
                label="Atomic Chat llama.cpp"
                description="Локальный OpenAI-совместимый API для отдельно выбранной Atomic Agent / текстовой модели."
                icon={<Server className="h-5 w-5" />}
                active={llm.provider === "atomic-chat"}
                onClick={() => setLlm({ ...llm, provider: "atomic-chat", chatModel: llm.atomicAgentModel })}
              />
              <ProviderCard
                label="Mock"
                description="Безопасный fallback без реальной локальной модели."
                icon={<Brain className="h-5 w-5" />}
                active={llm.provider === "mock"}
                onClick={() => setLlm({ ...llm, provider: "mock" })}
              />
            </div>

            {(llm.provider === "ollama" || llm.provider === "freellmapi") && (
              <div className="space-y-3 border-t border-border pt-2">
                {llm.provider === "ollama" ? <div className="space-y-1.5">
                  <HintLabel
                    label="URL Ollama"
                    hint="Адрес локального Ollama API. Обычно это http://127.0.0.1:11434."
                  />
                  <Input
                    value={llm.ollamaUrl}
                    onChange={(e) => setLlm({ ...llm, ollamaUrl: e.target.value })}
                    placeholder="http://127.0.0.1:11434"
                    className="font-mono text-sm"
                  />
                </div> : <div className="space-y-1.5">
                  <HintLabel label="FreeLLMAPI URL" hint="OpenAI-совместимый endpoint API. Для локального FreeLLMAPI по умолчанию используется http://localhost:3001/v1." />
                  <Input value={llm.freeLLMApiUrl} onChange={(e) => setLlm({ ...llm, freeLLMApiUrl: e.target.value })} placeholder="http://localhost:3001/v1" className="font-mono text-sm" />
                </div>}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={refreshModels} disabled={modelsLoading}>
                    {modelsLoading ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Обновить список моделей
                  </Button>
                  {models && (
                    <Badge
                      variant="outline"
                      className={
                        models.reachable
                          ? "border-emerald-500/30 text-emerald-300"
                          : "border-rose-500/30 text-rose-300"
                      }
                    >
                      {models.reachable ? <Wifi className="mr-1 h-3 w-3" /> : <WifiOff className="mr-1 h-3 w-3" />}
                      {models.reachable ? "доступен" : "недоступен"}
                    </Badge>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm"><Cpu className="h-4 w-4 text-cyan-400" />Atomic Chat llama.cpp</CardTitle>
            <CardDescription>Три независимые роли. Модели сохраняются общей кнопкой «Сохранить». API key читается только сервером из ATOMIC_CHAT_API_KEY и не возвращается в Settings.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2 rounded border border-border p-3">
                <Label>Embedding — Atomic Chat</Label>
                <p className="text-xs text-muted-foreground">Прямой вызов {llm.atomicBaseUrl}/embeddings по llama.cpp API. Atomic не публикует отдельный embedding-каталог; наличие этого маршрута в текущей конфигурации проверяется только реальным ответом API. Эта роль не меняет текущий путь поиска и не переиндексирует данные; смена модели может нарушить совместимость векторов.</p>
                <Input aria-label="Atomic embedding model" placeholder="Model ID из конфигурации Atomic" value={llm.atomicEmbeddingModel} onChange={(e) => setLlm({ ...llm, atomicEmbeddingModel: e.target.value, capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicEmbedding: { ...llm.capabilityRegistry.modelSlots.atomicEmbedding, modelId: e.target.value } } } })} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={checkAtomicEmbedding} disabled={!llm.atomicEmbeddingModel.trim() || atomicEmbeddingLoading}>
                    {atomicEmbeddingLoading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}
                    Проверить Embedding
                  </Button>
                  {atomicEmbeddingCheck && <span role="status" aria-live="polite" className="text-xs text-emerald-300">Проверено: отправлена модель {atomicEmbeddingCheck.model}; получен вектор размерности {atomicEmbeddingCheck.dimensions}.</span>}
                </div>
                <p className="text-xs text-muted-foreground">{atomicModels?.roles.embedding.message ?? "Каталог embeddings не опубликован; доступность конкретной модели проверяется кнопкой выше."}</p>
              </div>
              <div className="space-y-2 rounded border border-border p-3">
                <Label>Decision — Laya / typed decision</Label>
                <p className="text-xs text-muted-foreground">POST {llm.atomicDecisionBaseUrl}/systemone. Изолирован от текстовой модели; возвращает только типизированное решение из allowlist.</p>
                <Input aria-label="Decision API base URL" value={llm.atomicDecisionBaseUrl} onChange={(e) => setLlm({ ...llm, atomicDecisionBaseUrl: e.target.value })} />
                {atomicModels?.roles.decision.models.some((model) => model.id === llm.atomicDecisionModel) ? <ModelSelect ariaLabel="Decision model" value={llm.atomicDecisionModel} models={atomicModels.roles.decision.models} onChange={(value) => setLlm({ ...llm, atomicDecisionModel: value, capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicDecision: { ...llm.capabilityRegistry.modelSlots.atomicDecision, modelId: value } } } })} placeholder="ID активной Decision-модели" /> : atomicModels?.roles.decision.models.length ? <ModelSelect ariaLabel="Decision model" value={llm.atomicDecisionModel} models={atomicModels.roles.decision.models} onChange={(value) => setLlm({ ...llm, atomicDecisionModel: value, capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicDecision: { ...llm.capabilityRegistry.modelSlots.atomicDecision, modelId: value } } } })} placeholder="Выберите доступную Decision-модель" /> : <Input aria-label="Decision model ID" placeholder="Model ID из конфигурации Decision-сервера" value={llm.atomicDecisionModel} onChange={(e) => setLlm({ ...llm, atomicDecisionModel: e.target.value, capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicDecision: { ...llm.capabilityRegistry.modelSlots.atomicDecision, modelId: e.target.value } } } })} />}
                <p className="text-xs text-muted-foreground">{atomicModels?.roles.decision.message ?? "Отдельный список проверяется через GET /v1/models."}</p>
              </div>
              <div className="space-y-2 rounded border border-border p-3 md:col-span-2">
                <Label>LLM-agent / текст — Atomic Chat</Label>
                <p className="text-xs text-muted-foreground">POST {llm.atomicBaseUrl}/chat/completions. Используется текстовыми вызовами, когда выбран Atomic Chat как LLM-провайдер. Streaming поддерживается; инструменты приложения не передаются модели.</p>
                <Input aria-label="Atomic Chat API base URL" value={llm.atomicBaseUrl} onChange={(e) => setLlm({ ...llm, atomicBaseUrl: e.target.value })} />
                {atomicModels?.roles.llm.models.length ? <ModelSelect ariaLabel="Atomic Agent model" value={llm.atomicAgentModel} models={atomicModels.roles.llm.models} onChange={(value) => setLlm({ ...llm, atomicAgentModel: value, ...(llm.provider === "atomic-chat" ? { chatModel: value } : {}), capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicAgent: { ...llm.capabilityRegistry.modelSlots.atomicAgent, modelId: value } } } })} placeholder="Выберите модель Atomic Chat" /> : <Input aria-label="Atomic Agent model ID" placeholder="Model ID из списка сервера" value={llm.atomicAgentModel} onChange={(e) => setLlm({ ...llm, atomicAgentModel: e.target.value, ...(llm.provider === "atomic-chat" ? { chatModel: e.target.value } : {}), capabilityRegistry: { ...llm.capabilityRegistry, modelSlots: { ...llm.capabilityRegistry.modelSlots, atomicAgent: { ...llm.capabilityRegistry.modelSlots.atomicAgent, modelId: e.target.value } } } })} />}
                <p className="text-xs text-muted-foreground">{atomicModels?.roles.llm.message ?? "Список загружается из GET /v1/models."}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" onClick={refreshAtomicModels} disabled={atomicLoading}>{atomicLoading ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}Обновить список моделей</Button>
              {atomicModels && <span className="text-xs text-muted-foreground">LLM: {atomicRoleStatusLabel(atomicModels.roles.llm.status)} · Embedding: {atomicEmbeddingCheck ? "проверен" : atomicRoleStatusLabel(atomicModels.roles.embedding.status)} · Decision: {atomicRoleStatusLabel(atomicModels.roles.decision.status)}</span>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-violet-400" />
              Модели
            </CardTitle>
            <CardDescription>{llm.provider === "freellmapi" ? "Для FreeLLMAPI выберите Auto или доступную модель маршрутизатора." : "Список локальных моделей Ollama и embedding-модель."}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <HintLabel
                label="Chat-модель"
                hint="Основная модель для LLM-чата и интерпретации кристаллов."
              />
              <div className="flex gap-2">
                <Input
                  value={textModel ?? ""}
                  onChange={(e) => setTextModel(e.target.value)}
                  className="flex-1 font-mono text-sm"
                />
                <Select value={textModel ?? ""} onValueChange={setTextModel}>
                  <SelectTrigger className="w-72">
                    <SelectValue placeholder="Выбрать..." />
                  </SelectTrigger>
                  <SelectContent>
                    {llm.provider === "freellmapi" && <SelectItem value="auto">Auto — серверная маршрутизация</SelectItem>}
                    {(models?.models?.length ? models.models : llm.provider === "ollama" ? presetModels.map((id) => ({ id, name: id })) : []).map((model) => (
                      <SelectItem key={model.id} value={model.id}>
                        {model.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <HintLabel
                label="Embedding-модель"
                hint="Embedding всегда выполняется через Ollama и не меняется при выборе FreeLLMAPI. Смена модели может требовать перестройки индекса."
              />
              <div className="flex gap-2">
                <Input
                  value={llm.embedModel}
                  onChange={(e) => setLlm({ ...llm, embedModel: e.target.value })}
                  className="flex-1 font-mono text-sm"
                />
                <Select value={llm.embedModel} onValueChange={(value) => setLlm({ ...llm, embedModel: value })}>
                  <SelectTrigger className="w-72">
                    <SelectValue placeholder="Выбрать..." />
                  </SelectTrigger>
                  <SelectContent>
                    {embedPresets.map((model) => (
                      <SelectItem key={model} value={model}>
                        {model}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Cpu className="h-4 w-4 text-cyan-400" />
              Параметры генерации
            </CardTitle>
            <CardDescription>Эти параметры влияют на все LLM-вызовы в web-приложении.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <SliderField
              label="Temperature"
              value={llm.temperature}
              min={0}
              max={1.5}
              step={0.05}
              hint="Чем выше значение, тем менее детерминирован и более свободен ответ модели."
              format={(value) => value.toFixed(2)}
              onChange={(value) => setLlm({ ...llm, temperature: value })}
            />
            <SliderField
              label="Top-P"
              value={llm.topP}
              min={0.1}
              max={1}
              step={0.05}
              hint="Nucleus sampling. Оставляйте ближе к 0.8-0.95 для практичного баланса."
              format={(value) => value.toFixed(2)}
              onChange={(value) => setLlm({ ...llm, topP: value })}
            />
            <SliderField
              label="Max Tokens"
              value={llm.maxTokens}
              min={128}
              max={8192}
              step={128}
              hint="Лимит размера ответа. Слишком большие значения на слабом железе часто замедляют ответ."
              format={(value) => String(Math.round(value))}
              onChange={(value) => setLlm({ ...llm, maxTokens: Math.round(value) })}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <BookOpen className="h-4 w-4 text-amber-400" />
              База знаний
            </CardTitle>
            <CardDescription>
              Отдельная индексация словаря доменов, операторов, паттернов и фокусов для RAG по знаниям движка.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {kbIndexProgress && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Embedding базы знаний</span>
                  <span className="font-mono">
                    {kbIndexProgress.embedded} / {kbIndexProgress.total}
                  </span>
                </div>
                <Progress
                  value={kbIndexProgress.total > 0 ? (kbIndexProgress.embedded / kbIndexProgress.total) * 100 : 0}
                  className="h-1.5"
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => indexKB(false)} disabled={kbIndexing}>
                {kbIndexing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Database className="mr-1.5 h-3.5 w-3.5" />}
                Индексировать недостающие
              </Button>
              <Button variant="outline" size="sm" onClick={() => indexKB(true)} disabled={kbIndexing}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Переиндексировать все
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Brain className="h-4 w-4 text-emerald-400" />
              Индексация кристаллов
            </CardTitle>
            <CardDescription>
              Безопасная фоновая индексация embedding по SQLite без блокировки refresh. Ее можно запускать вручную и останавливать.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {crystalIndexStatus === "running" && (
                <Badge variant="outline" className="border-emerald-500/30 text-emerald-300">
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  выполняется
                </Badge>
              )}
              {crystalIndexStatus === "done" && (
                <Badge variant="outline" className="border-cyan-500/30 text-cyan-300">
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  завершено
                </Badge>
              )}
              {crystalIndexStatus === "failed" && (
                <Badge variant="outline" className="border-rose-500/30 text-rose-300">
                  <XCircle className="mr-1 h-3 w-3" />
                  ошибка
                </Badge>
              )}
              {crystalIndexStatus === "cancelled" && (
                <Badge variant="outline" className="border-amber-500/30 text-amber-300">
                  <Square className="mr-1 h-3 w-3" />
                  остановлено
                </Badge>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Прогресс</span>
                <span className="font-mono">
                  {crystalIndexProgress.processed} / {crystalIndexProgress.total || "?"}
                </span>
              </div>
              <Progress value={crystalIndexProgress.percent} className="h-1.5" />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={crystalIndexStatus === "running"}
                onClick={() => startCrystalIndex(false)}
              >
                <Database className="mr-1.5 h-3.5 w-3.5" />
                Индексировать недостающие
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={crystalIndexStatus === "running"}
                onClick={() => startCrystalIndex(true)}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Переиндексировать все
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={crystalIndexStatus !== "running"}
                onClick={stopCrystalIndex}
              >
                <Square className="mr-1.5 h-3.5 w-3.5" />
                Остановить
              </Button>
            </div>

            {crystalIndexSummary && (
              <div className="grid grid-cols-2 gap-2 rounded-md border border-border/60 bg-card/40 p-3 text-xs md:grid-cols-5">
                <Stat label="Всего" value={String(crystalIndexSummary.total ?? 0)} />
                <Stat label="Обработано" value={String(crystalIndexSummary.processed ?? 0)} />
                <Stat label="Embedding" value={String(crystalIndexSummary.embedded ?? 0)} />
                <Stat label="Пропущено" value={String(crystalIndexSummary.skipped ?? 0)} />
                <Stat label="Ошибок" value={String(crystalIndexSummary.failed ?? 0)} />
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              Рекомендуемый режим: сначала “Индексировать недостающие”. Полную переиндексацию запускайте после смены embedding-модели.
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card/40">
          <CardHeader>
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">Текущее состояние</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <dt className="text-muted-foreground">Провайдер</dt>
              <dd className="font-mono">{llm.provider}</dd>
              <dt className="text-muted-foreground">Chat-модель</dt>
              <dd className="font-mono">{llm.chatModel}</dd>
              <dt className="text-muted-foreground">Embed-модель</dt>
              <dd className="font-mono">{llm.embedModel}</dd>
              <dt className="text-muted-foreground">Temperature</dt>
              <dd className="font-mono">{llm.temperature.toFixed(2)}</dd>
              <dt className="text-muted-foreground">Top-P</dt>
              <dd className="font-mono">{llm.topP.toFixed(2)}</dd>
              <dt className="text-muted-foreground">Max tokens</dt>
              <dd className="font-mono">{llm.maxTokens}</dd>
              {models && (
                <>
                  <dt className="text-muted-foreground">Ollama</dt>
                  <dd className="flex items-center gap-1 font-mono">
                    {models.reachable ? (
                      <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <XCircle className="h-3 w-3 text-rose-400" />
                    )}
                    {models.reachable ? "online" : "offline"}
                  </dd>
                  <dt className="text-muted-foreground">Моделей доступно</dt>
                  <dd className="font-mono">{models.models.length}</dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ProviderCard({
  label,
  description,
  icon,
  active,
  onClick,
}: {
  label: string;
  description: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg border p-4 text-left transition-all ${
        active
          ? "border-primary bg-primary/5 shadow-sm shadow-primary/10"
          : "border-border bg-card/40 hover:border-border/80"
      }`}
    >
      <div className="mb-1 flex items-center gap-2">
        <span className={active ? "text-primary" : "text-muted-foreground"}>{icon}</span>
        <span className="text-sm font-medium">{label}</span>
        {active && <CheckCircle2 className="ml-auto h-3.5 w-3.5 text-primary" />}
      </div>
      <p className="text-[11px] text-muted-foreground">{description}</p>
    </button>
  );
}

function SliderField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
  hint,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  hint: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <HintLabel label={label} hint={hint} />
        <span className="text-xs font-mono text-emerald-300">{format(value)}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={(values) => onChange(values[0])} />
      <p className="text-[10px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function HintLabel({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="text-muted-foreground hover:text-foreground">
            <Info className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-left">{hint}</TooltipContent>
      </Tooltip>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-0.5">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-mono">{value}</div>
    </div>
  );
}
