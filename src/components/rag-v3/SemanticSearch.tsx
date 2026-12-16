"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { ArrowRightLeft, ChevronDown, Info, RefreshCw, RotateCcw, Save, Search, Sparkles, Split, X, Undo2, Redo2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { SpeechInputButtons } from "@/components/SpeechInputButtons";
import { mergeQueryWithCrystal } from "@/lib/rag-v3/crystal-query";
import { useRagV3Store } from "@/store/rag-v3-store";
import { InstructionSettingsDialog } from "./InstructionSettingsDialog";
import { MetaCrystalPickerDialog } from "./MetaCrystalPickerDialog";
import { TransitionFlowReport } from "./TransitionFlowReport";
import { V3InfoTip, V3Tooltip } from "./V3Tooltip";
import { AMIcon } from "@/components/ui/am-icon";
import { useUiText } from "@/lib/ui-i18n";
import { useCapabilityEnabled } from "@/hooks/use-capability-registry";

const TRANSITION_PRESETS = [0, 25, 50, 75, 100] as const;
const SOURCE_HINTS = {
  library: "Параметры опубликованного каталога.",
  atoms: "Комбинаторные атомы, доступные для структурного поиска.",
  generated: "Опубликованные параметры из Combinatorial Synthesis.",
} as const;
const SCOPE_HINTS = {
  sound: "Звуковые характеристики: тембр, динамика, спектр и пространство.",
  structure: "Музыкальная и генеративная структура: ритм, последовательности и формы.",
  metadata: "Описательные и классификационные поля.",
  provenance: "Поля происхождения и источников данных.",
  administrative: "Служебные и административные параметры.",
} as const;

export function SemanticSearch({ primaryLabel = "Query A", secondaryLabel = "Query B", collapsible = false, dataScope, selectedDomainLayers, onSearchResults, onTextIndexChange, primaryValueOverride, primaryReadOnly = false }: { primaryLabel?: string; secondaryLabel?: string; collapsible?: boolean; dataScope?: "am-stage"; selectedDomainLayers?: string[]; onSearchResults?: (textIndex: "qwen3" | "embeddinggemma2", parameters: import("@/lib/rag-v3/types").ActiveParameter[]) => void; onTextIndexChange?: (textIndex: "qwen3" | "embeddinggemma2") => void; primaryValueOverride?: string; primaryReadOnly?: boolean } = {}) {
  const t = useUiText();
  const textIndex = useRagV3Store((state) => state.textIndex);
  const capabilityEnabled = useCapabilityEnabled(textIndex === "embeddinggemma2" ? "text.gemma.awtd" : "text.qwen.resolved");
  const query = useRagV3Store((state) => state.query);
  const queryB = useRagV3Store((state) => state.queryB);
  const topK = useRagV3Store((state) => state.topK);
  const setTextIndex = useRagV3Store((state) => state.setTextIndex);
  const sources = useRagV3Store((state) => state.sources);
  const scopes = useRagV3Store((state) => state.scopes);
  const toggleSource = useRagV3Store((state) => state.toggleSource);
  const toggleScope = useRagV3Store((state) => state.toggleScope);
  const vocalMatrixMode = useRagV3Store((state) => state.vocalMatrixMode);
  const toggleVocalMatrixMode = useRagV3Store((state) => state.toggleVocalMatrixMode);
  const [topKDraft, setTopKDraft] = useState(String(topK));
  const searchMode = useRagV3Store((state) => state.searchMode);
  const transitionRatio = useRagV3Store((state) => state.transitionRatio);
  const setQuery = useRagV3Store((state) => state.setQuery);
  const setQueryB = useRagV3Store((state) => state.setQueryB);
  const queryValues = useRef({ a: query, b: queryB });
  const queryInputs = useRef<{ a: HTMLTextAreaElement | null; b: HTMLTextAreaElement | null }>({ a: null, b: null });
  const undoStack = useRef<Array<{ target: "a" | "b"; start: number; removed: string; inserted: string }>>([]);
  const redoStack = useRef<Array<{ target: "a" | "b"; start: number; removed: string; inserted: string; expected: string }>>([]);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const syncHistoryState = () => setHistoryState({ canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0 });
  useEffect(() => { queryValues.current = { a: query, b: queryB }; }, [query, queryB]);
  const updateQuery = (target: "a" | "b", value: string) => {
    queryValues.current[target] = value;
    (target === "a" ? setQuery : setQueryB)(value);
    syncHistoryState();
  };
  const pasteQuery = (target: "a" | "b", event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    const input = event.currentTarget;
    const inserted = event.clipboardData.getData("text/plain");
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (!inserted) return;
    const current = input.value;
    undoStack.current.push({ target, start, removed: current.slice(start, end), inserted });
    undoStack.current = undoStack.current.slice(-10);
    redoStack.current = [];
    updateQuery(target, current.slice(0, start) + inserted + current.slice(end));
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + inserted.length, start + inserted.length); });
  };
  const insertQueryBlock = (target: "a" | "b", next: string) => {
    const current = queryValues.current[target];
    if (next.startsWith(current) && next.length > current.length) {
      undoStack.current.push({ target, start: current.length, removed: "", inserted: next.slice(current.length) });
      undoStack.current = undoStack.current.slice(-10);
      redoStack.current = [];
    }
    updateQuery(target, next);
  };
  const undoPaste = () => {
    const op = undoStack.current.pop();
    if (!op) return;
    const current = queryValues.current[op.target];
    const end = op.start + op.inserted.length;
    if (current.slice(op.start, end) !== op.inserted) { syncHistoryState(); return; }
    const next = current.slice(0, op.start) + op.removed + current.slice(end);
    redoStack.current.push({ ...op, expected: next });
    redoStack.current = redoStack.current.slice(-10);
    updateQuery(op.target, next);
    requestAnimationFrame(() => { const input = queryInputs.current[op.target]; input?.focus(); input?.setSelectionRange(op.start + op.removed.length, op.start + op.removed.length); });
  };
  const redoPaste = () => {
    const op = redoStack.current.pop();
    if (!op) return;
    const current = queryValues.current[op.target];
    if (current !== op.expected || current.slice(op.start, op.start + op.removed.length) !== op.removed) { syncHistoryState(); return; }
    const next = current.slice(0, op.start) + op.inserted + current.slice(op.start + op.removed.length);
    undoStack.current.push(op);
    undoStack.current = undoStack.current.slice(-10);
    updateQuery(op.target, next);
    requestAnimationFrame(() => { const input = queryInputs.current[op.target]; input?.focus(); input?.setSelectionRange(op.start + op.inserted.length, op.start + op.inserted.length); });
  };
  const { canUndo, canRedo } = historyState;
  const resetWorkspace = useRagV3Store((state) => state.resetWorkspace);
  const setTopK = useRagV3Store((state) => state.setTopK);
  const setSearchMode = useRagV3Store((state) => state.setSearchMode);
  const setTransitionRatio = useRagV3Store((state) => state.setTransitionRatio);
  const applyTransitionBlend = useRagV3Store((state) => state.applyTransitionBlend);
  const proposeParameters = useRagV3Store((state) => state.proposeParameters);
  const isSearching = useRagV3Store((state) => state.isSearching);
  const searchError = useRagV3Store((state) => state.searchError);
  const activeCount = useRagV3Store((state) => state.activeParameters.length);
  const primaryCount = useRagV3Store((state) => state.searchResults.length);
  const secondaryCount = useRagV3Store((state) => state.secondaryResults.length);
  const instructionCount = useRagV3Store(
    (state) => state.instructionSlots.filter((slot) => slot.enabled && slot.content.trim()).length,
  );
  const status = useRagV3Store((state) => state.status);
  const handleCrystalInsert = (target: "primary" | "secondary", crystalText: string) => {
    if (target === "primary") {
      insertQueryBlock("a", mergeQueryWithCrystal(query, crystalText));
      return;
    }
    insertQueryBlock("b", mergeQueryWithCrystal(queryB, crystalText));
  };
  const submitSearch = async (value: string, target: "primary" | "secondary") => {
    const results = await proposeParameters(value, target, { ...(selectedDomainLayers === undefined ? {} : { selectedDomainLayers }), textIndex });
    if (results) onSearchResults?.(textIndex, results);
  };
  const changeTextIndex = (value: string) => {
    const nextIndex = value === "embeddinggemma2" ? "embeddinggemma2" : "qwen3";
    setTextIndex(nextIndex);
    onTextIndexChange?.(nextIndex);
  };

  const panel = (
    <section data-am-stage-density={dataScope ? "compact" : undefined} className={`console-query-panel rounded-lg border border-border bg-black/65 ${dataScope ? "space-y-2 p-2" : "space-y-3 p-3"}`}>
      <div className={`flex flex-col lg:flex-row lg:items-center lg:justify-between ${dataScope ? "gap-1.5" : "gap-2"}`}>
        {!collapsible ? <div className="space-y-1">
          <div className="flex items-center gap-2">
            <AMIcon name="search" size="sm" bright />
            <h2 className="font-mono text-sm font-semibold uppercase tracking-[0.12em] text-white">{t("Semantic Search")}</h2>
            <V3InfoTip content="Выполняет независимый semantic retrieval и выбор значений для каждого отправленного запроса." />
            <V3InfoTip content="Single target or dual-state interpolation. Search runs only on explicit submit." />
          </div>
        </div> : null}
        <div className="console-mode-buttons flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">dataset: {status?.total_parameters ?? 0}</Badge>
          <Badge variant="secondary">active: {activeCount}</Badge>
          <Badge variant="outline">Top-K: {topK}</Badge>
          <Badge variant="outline">instructions: {instructionCount}</Badge>
          <V3Tooltip content={t("Resets the current workspace queries, results, and manual changes.")}>
            <Button type="button" variant="outline" size="sm" className="semantic-control" onClick={resetWorkspace}><RotateCcw className="size-4" />{t("Reset search")}</Button>
          </V3Tooltip>
        </div>
      </div>

      <div className={`flex flex-wrap items-center ${dataScope ? "gap-1" : "gap-1.5"}`}>
        <label className="flex items-center gap-2 rounded border border-white/15 bg-white/[0.025] px-2 py-1 text-xs text-muted-foreground">
          {t("Text index")}
          <select aria-label={t("Text index")} value={textIndex} onChange={(event) => changeTextIndex(event.target.value)} className="h-7 rounded border border-white/15 bg-black/60 px-2 text-foreground">
            <option value="qwen3">Qwen3 · existing</option>
            <option value="embeddinggemma2">EmbeddingGemma 2 · multimodal</option>
          </select>
          <V3InfoTip content={t("The selected text index is searched independently. Qwen3 remains the default and its vectors are never mixed with Gemma vectors.")} />
        </label>
        <V3Tooltip content={t("Один независимый запрос заново формирует полный набор параметров и значений.")}>
          <Button type="button" size="sm" variant={searchMode === "single" ? "default" : "outline"} aria-pressed={searchMode === "single"} onClick={() => setSearchMode("single")} className="semantic-control">
            <AMIcon name="single" size="sm" bright />Single query
          </Button>
        </V3Tooltip>
        <V3Tooltip content="Строит два независимых состояния A и B, затем интерполирует их значения.">
          <Button type="button" size="sm" variant={searchMode === "transition" ? "default" : "outline"} aria-pressed={searchMode === "transition"} onClick={() => setSearchMode("transition")} className="semantic-control">
            <AMIcon name="transition" size="sm" bright />Transition mode
          </Button>
        </V3Tooltip>
        <InstructionSettingsDialog />
        <V3Tooltip content={t("Vocal Matrix targets language, TECH4, FX4, vocal layers, and I/S/E/A. Standard semantic search remains available when it is off.")}>
          <Button type="button" size="sm" variant={vocalMatrixMode ? "default" : "outline"} aria-pressed={vocalMatrixMode} className="semantic-control" onClick={toggleVocalMatrixMode}>Vocal Matrix</Button>
        </V3Tooltip>
        <div className="flex flex-wrap items-center gap-1">
          {([
            ["library", "Library"],
            ["atoms", "Atoms"],
            ["generated", "Published combinations"],
          ] as const).map(([source, label]) => (
            <V3Tooltip key={source} content={t(SOURCE_HINTS[source])}>
              <Button type="button" size="sm" variant={sources[source] ? "default" : "outline"} aria-pressed={sources[source]} className="semantic-control" onClick={() => toggleSource(source)}>{label}</Button>
            </V3Tooltip>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1 rounded border border-white/20 bg-white/[0.04] p-1">
          <span className="flex items-center gap-1 px-2 text-[11px] text-muted-foreground">Top-K<V3InfoTip content={t("Максимальное число параметров, возвращаемых одним semantic search.")} /></span>
          <V3Tooltip content={t("Введите Top-K от 1 до 200. Значение применяется только после нажатия Save.")}>
            <Input type="number" min={1} max={200} value={topKDraft} onChange={(event) => setTopKDraft(event.target.value)} className="h-7 w-20 bg-black/60 font-mono text-xs" />
          </V3Tooltip>
          <V3Tooltip content="Сохраняет введённое значение Top-K для последующих запросов.">
            <Button type="button" size="sm" className="semantic-control h-7 px-2" onClick={() => setTopK(Number(topKDraft) || topK)}><Save className="size-3.5" />Save</Button>
          </V3Tooltip>
          <V3Tooltip content="Возвращает поле к последнему сохранённому Top-K.">
            <Button type="button" size="sm" variant="ghost" className="semantic-control h-7 px-2" onClick={() => setTopKDraft(String(topK))}><RefreshCw className="size-3.5" /></Button>
          </V3Tooltip>
        </div>
      </div>

      <div className={`flex flex-wrap items-center rounded border border-white/15 bg-white/[0.025] ${dataScope ? "gap-1 p-1.5" : "gap-1.5 p-2"}`}>
        <span className="mr-1 flex items-center gap-1 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Retrieval scope<V3InfoTip content="Ограничивает поиск выбранными смысловыми классами параметров." /></span>
        {([
          ["sound", "Sound"],
          ["structure", "Structure"],
          ["metadata", "Metadata"],
          ["provenance", "Provenance"],
          ["administrative", "Administrative"],
        ] as const).map(([scope, label]) => (
          <V3Tooltip key={scope} content={t(SCOPE_HINTS[scope])}>
            <Button type="button" size="sm" variant={scopes[scope] ? "default" : "outline"} aria-pressed={scopes[scope]} className="semantic-control" onClick={() => toggleScope(scope)}>{label}</Button>
          </V3Tooltip>
        ))}
      </div>

      <div className={`grid ${dataScope ? "gap-1.5" : "gap-2"} ${searchMode === "transition" ? "xl:grid-cols-2" : ""}`}>
        <QueryPanel
          title={primaryLabel}
          dataScope={dataScope}
          value={primaryValueOverride ?? query}
          placeholder="Describe the first target sound state..."
          resultCount={primaryCount}
          isSearching={isSearching}
          onChange={(value) => { if (!primaryReadOnly) updateQuery("a", value); }}
          onPaste={(event) => { if (primaryReadOnly) event.preventDefault(); else pasteQuery("a", event); }}
          onUndo={undoPaste}
          onRedo={redoPaste}
          canUndo={canUndo}
          canRedo={canRedo}
          inputRef={(element) => { queryInputs.current.a = element; }}
          onClear={() => { if (!primaryReadOnly) setQuery(""); }}
          onSubmit={() => { if (!primaryReadOnly) void submitSearch(query, "primary"); }}
          capabilityEnabled={capabilityEnabled === true}
          readOnly={primaryReadOnly}
          actions={primaryReadOnly ? undefined :
            <MetaCrystalPickerDialog
              targetLabel={primaryLabel}
              onSelect={(value) => handleCrystalInsert("primary", value)}
            />
          }
        />
        {searchMode === "transition" ? (
          <QueryPanel
            title={secondaryLabel}
            dataScope={dataScope}
            value={queryB}
            placeholder="Describe the second target sound state..."
            resultCount={secondaryCount}
            isSearching={isSearching}
            onChange={(value) => updateQuery("b", value)}
            onPaste={(event) => pasteQuery("b", event)}
            onUndo={undoPaste}
            onRedo={redoPaste}
            canUndo={canUndo}
            canRedo={canRedo}
            inputRef={(element) => { queryInputs.current.b = element; }}
            onClear={() => setQueryB("")}
            onSubmit={() => void submitSearch(queryB, "secondary")}
            capabilityEnabled={capabilityEnabled === true}
            actions={
              <MetaCrystalPickerDialog
                targetLabel={secondaryLabel}
                onSelect={(value) => handleCrystalInsert("secondary", value)}
              />
            }
          />
        ) : null}
      </div>

      {searchMode === "transition" ? (
        <div className="space-y-2">
          <div className="space-y-2 rounded border border-white/25 bg-black/40 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Split className="size-4 text-primary" />
                  Transition stage
                  <V3InfoTip content="Определяет положение между независимо рассчитанными состояниями Query A и Query B." />
                </div>
                <p className="text-xs text-muted-foreground">
                  Blend the anchored results between Query A and Query B.
                </p>
              </div>
              <Badge variant="outline">{transitionRatio}% toward Query B</Badge>
            </div>

            <V3Tooltip content="0% соответствует Query A, 100% — Query B; промежуточные значения интерполируют совместимые параметры.">
              <Slider value={[transitionRatio]} min={0} max={100} step={1} onValueChange={(values) => setTransitionRatio(values[0] ?? 50)} />
            </V3Tooltip>

            <div className="flex flex-wrap items-center gap-2">
              {TRANSITION_PRESETS.map((preset) => (
                <V3Tooltip key={preset} content={`Устанавливает положение перехода на ${preset}% к состоянию Query B.`}>
                  <Button type="button" size="sm" variant={transitionRatio === preset ? "default" : "outline"} onClick={() => setTransitionRatio(preset)}>{preset}%</Button>
                </V3Tooltip>
              ))}
              <V3Tooltip content="Применяет выбранную пропорцию к результатам A и B и обновляет Anchored control bank.">
                <Button type="button" size="sm" className="ml-auto" onClick={() => applyTransitionBlend()} disabled={primaryCount === 0 || secondaryCount === 0}>
                  <Sparkles className="size-4" />Build transition stage
                </Button>
              </V3Tooltip>
            </div>

            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Query A</span>
              <span>Midpoint</span>
              <span>Query B</span>
            </div>
          </div>
          <details className="rounded border border-white/15 bg-black/35 p-2">
            <V3Tooltip content="Показывает, какие параметры растут, уменьшаются, переключаются или смешиваются между A и B.">
              <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-wide text-zinc-400">Transition flow report</summary>
            </V3Tooltip>
            <div className="pt-2"><TransitionFlowReport /></div>
          </details>
        </div>
      ) : null}

      {searchError ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {searchError}
        </div>
      ) : null}

    </section>
  );
  return collapsible ? <details open data-am-stage-disclosure={dataScope ? "semantic-search" : undefined} className={`min-w-0 rounded-lg border border-border bg-black/65 ${dataScope ? "p-2" : "p-3"}`}><summary className="flex list-none cursor-pointer items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.12em] text-zinc-200 [&::-webkit-details-marker]:hidden"><AMIcon name="search" size="sm" bright />{primaryLabel === "Brief" ? t("Semantic Search · Brief") : `${t("Semantic Search")} · ${primaryLabel}`}<V3Tooltip content={t("Single target or dual-state interpolation. Search runs only on explicit submit.")}><span className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"><Info className="size-3.5" /></span></V3Tooltip><ChevronDown className="am-stage-disclosure-chevron size-3.5" /></summary><div className="mt-1.5">{panel}</div></details> : panel;
}

function QueryPanel(props: {
  title: string;
  dataScope?: "am-stage";
  value: string;
  placeholder: string;
  resultCount: number;
  isSearching: boolean;
  onChange: (value: string) => void;
  onClear: () => void;
  onSubmit: () => void;
  capabilityEnabled: boolean;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  inputRef: (element: HTMLTextAreaElement | null) => void;
  actions?: ReactNode;
  readOnly?: boolean;
}) {
  const t = useUiText();
  const { title, value, placeholder, resultCount, isSearching, onChange, onClear, onSubmit, capabilityEnabled, onPaste, onUndo, onRedo, canUndo, canRedo, inputRef, actions, dataScope, readOnly = false } = props;
  return (
    <div data-am-stage-zone={dataScope ? `query-${title === "Brief" ? "a" : "b"}` : undefined} className={`rounded border border-white/20 bg-black/40 ${dataScope ? "space-y-1 p-1.5" : "space-y-2 p-2.5"}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-1 font-mono text-xs font-medium uppercase tracking-wide">{title}<V3InfoTip content={t("Опишите целевое звучание. Каждый запуск выполняется независимо от предыдущих запросов.")} /></div>
          <div className="font-mono text-[10px] text-muted-foreground">
            scoped results: {resultCount}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
        {actions}
          <Button type="button" variant="outline" size="sm" title="Undo paste (Ctrl/⌘+Z)" aria-label="Undo paste" disabled={readOnly || !canUndo} onClick={onUndo}><Undo2 className="size-4" /></Button>
        <Button type="button" variant="outline" size="sm" title="Redo paste (Ctrl/⌘+Shift+Z, Ctrl+Y)" aria-label="Redo paste" disabled={readOnly || !canRedo} onClick={onRedo}><Redo2 className="size-4" /></Button>
        <V3Tooltip content={t("Запускает semantic retrieval и anchoring только для содержимого этого поля.")}>
          <Button type="button" data-am-stage-action={dataScope ? `search-${title === "Brief" ? "a" : "b"}` : undefined} size="sm" className="console-search-button h-8 rounded border border-fuchsia-400/50 bg-fuchsia-700/80 font-mono text-[10px] uppercase tracking-wide" onClick={onSubmit} disabled={readOnly || !value.trim() || isSearching || !capabilityEnabled} title={readOnly ? "Automation artifact is read-only." : !capabilityEnabled ? t("Disabled in Settings") : undefined}>
            <AMIcon name="search" size="sm" bright />{isSearching ? "Searching..." : "Search"}
          </Button>
        </V3Tooltip>
        </div>
      </div>

      <div className="flex items-stretch gap-1.5">
        <div className="relative min-w-0 flex-1">
          <V3Tooltip content={t("Введите независимое описание цели. Ctrl+Enter запускает поиск.")}>
          <Textarea ref={inputRef} value={value} readOnly={readOnly} rows={2} className={`resize-none border-white/15 bg-black/70 py-1.5 pr-10 font-mono text-xs ${dataScope ? "min-h-[48px]" : "min-h-[62px]"}`} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} onPaste={onPaste} onKeyDown={(event) => {
              if (readOnly) { event.preventDefault(); return; }
              const mod = event.ctrlKey || event.metaKey;
              if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) onRedo(); else onUndo(); return; }
              if (event.ctrlKey && event.key.toLowerCase() === "y") { event.preventDefault(); onRedo(); return; }
              if (mod && event.key === "Enter") { event.preventDefault(); onSubmit(); }
            }} />
          </V3Tooltip>
          {value && !readOnly ? (
            <V3Tooltip content="Очищает только это поле запроса.">
              <button type="button" aria-label={`Clear ${title}`} className="absolute right-2 top-2 inline-flex size-6 items-center justify-center rounded-md text-muted-foreground" onClick={onClear}><X className="size-4" /></button>
            </V3Tooltip>
          ) : null}
        </div>
        {!readOnly ? <SpeechInputButtons value={value} onChange={onChange} label={title} dataScope={dataScope} /> : null}
      </div>
    </div>
  );
}


