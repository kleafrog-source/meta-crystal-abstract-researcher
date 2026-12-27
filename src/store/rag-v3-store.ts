import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  DEFAULT_INSTRUCTION_SLOTS,
  normalizeInfluence,
  sanitizeInstructionDraft,
  toInstructionContext,
  type InstructionSlot,
} from "@/lib/rag-v3/instruction-support";
import type {
  ActiveParameter,
  ParameterValue,
  ProposeParametersResponse,
  RetrievalScope,
  StatusResponse,
  UiElement,
} from "@/lib/rag-v3/types";
import { ACOUSTIC_DOMAIN_LAYERS } from "@/lib/domain-layers";

type SearchMode = "single" | "transition";
type SearchTarget = "primary" | "secondary";
interface SearchRetrievalOptions {
  selectedDomainLayers?: string[];
  textIndex?: "qwen3" | "embeddinggemma2";
  signal?: AbortSignal;
}
export interface RagV3Sources {
  library: boolean;
  frozen: boolean;
  atoms: boolean;
  generated: boolean;
}
export type RagV3Scopes = Record<RetrievalScope, boolean>;

interface RagV3State {
  status: StatusResponse | null;
  statusLoading: boolean;
  statusError: string | null;
  query: string;
  queryB: string;
  topK: number;
  textIndex: "qwen3" | "embeddinggemma2";
  sources: RagV3Sources;
  scopes: RagV3Scopes;
  vocalMatrixMode: boolean;
  searchMode: SearchMode;
  transitionRatio: number;
  instructionSlots: InstructionSlot[];
  instructionSettingsSavedAt: number | null;
  searchResults: ActiveParameter[];
  secondaryResults: ActiveParameter[];
  activeParameters: ActiveParameter[];
  isSearching: boolean;
  searchError: string | null;
  macro: string;
  isGeneratingMacro: boolean;
  macroError: string | null;
  fetchStatus: () => Promise<void>;
  startBuildIndex: () => Promise<void>;
  startBuildAnchors: () => Promise<void>;
  proposeParameters: (query: string, target?: SearchTarget, retrievalOptions?: SearchRetrievalOptions) => Promise<ActiveParameter[] | null>;
  applyTransitionBlend: () => void;
  setQuery: (query: string) => void;
  setQueryB: (query: string) => void;
  setTopK: (topK: number) => void;
  setTextIndex: (textIndex: "qwen3" | "embeddinggemma2") => void;
  toggleSource: (source: keyof RagV3Sources) => void;
  toggleScope: (scope: RetrievalScope) => void;
  toggleVocalMatrixMode: () => void;
  setSearchMode: (mode: SearchMode) => void;
  setTransitionRatio: (ratio: number) => void;
  updateInstructionSlot: (
    slotId: string,
    updates: Partial<Pick<InstructionSlot, "title" | "content" | "enabled" | "influence" | "includeInOutput">>,
  ) => void;
  saveInstructionSlots: () => void;
  resetInstructionSlots: () => void;
  updateParameterValue: (technicalName: string, value: ParameterValue) => void;
  removeParameter: (technicalName: string) => void;
  clearActiveParameters: () => void;
  resetWorkspace: () => void;
  generateMacro: () => Promise<void>;
}

function mergeActiveParameters(
  previous: ActiveParameter[],
  incoming: ActiveParameter[],
): ActiveParameter[] {
  const previousMap = new Map(previous.map((parameter) => [parameter.technical_name, parameter]));
  return incoming.map((parameter) => {
    const existing = previousMap.get(parameter.technical_name);
    if (!existing) {
      return parameter;
    }
    if (parameter.value_status !== undefined) return parameter;

    return {
      ...parameter,
      current_value: existing.current_value,
      before: existing.current_value,
    };
  });
}

function normalizeRatio(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function normalizeNumeric(value: ParameterValue | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  if (/^-?\d+(\.\d+)?$/.test(value.trim())) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToStep(value: number, min: number, step?: number): number {
  if (!step || !Number.isFinite(step) || step <= 0) {
    return value;
  }
  const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(step))));
  const rounded = min + Math.round((value - min) / step) * step;
  return Number(rounded.toFixed(decimals));
}

function blendValue(
  a: ParameterValue,
  b: ParameterValue,
  ratio: number,
  uiElement: UiElement,
  min?: number,
  max?: number,
  step?: number,
): ParameterValue {
  const aNum = normalizeNumeric(a);
  const bNum = normalizeNumeric(b);
  if (aNum === null || bNum === null) {
    return ratio < 0.5 ? a : b;
  }

  if (uiElement === "Toggle") {
    return ratio < 0.5 ? Math.round(aNum) : Math.round(bNum);
  }

  const next = aNum + (bNum - aNum) * ratio;
  const rounded = roundToStep(next, min ?? 0, step);
  if (typeof min === "number" && typeof max === "number") {
    return clamp(rounded, min, max);
  }
  return rounded;
}

function uniq(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function buildTransitionResults(
  primary: ActiveParameter[],
  secondary: ActiveParameter[],
  ratioPercent: number,
  limit: number,
): ActiveParameter[] {
  const ratio = normalizeRatio(ratioPercent) / 100;
  const primaryMap = new Map(primary.map((item) => [item.technical_name, item]));
  const secondaryMap = new Map(secondary.map((item) => [item.technical_name, item]));
  const names = uniq([...primaryMap.keys(), ...secondaryMap.keys()]);

  const blended = names.map((name) => {
    const fromA = primaryMap.get(name);
    const fromB = secondaryMap.get(name);
    const score =
      ((fromA?.similarity ?? 0) * (1 - ratio)) + ((fromB?.similarity ?? 0) * ratio);

    if (fromA && fromB) {
      const preferred = ratio < 0.5 ? fromA : fromB;
      const selectedValue = (parameter: ActiveParameter): ParameterValue | undefined => {
        if (parameter.value_status !== undefined) {
          return parameter.value_status === "selected" || parameter.value_status === "selected_matches_default"
            ? parameter.selected_value : undefined;
        }
        return parameter.suggested_value !== undefined ? parameter.suggested_value : parameter.current_value;
      };
      const aValue = selectedValue(fromA);
      const bValue = selectedValue(fromB);
      if (aValue === undefined || bValue === undefined) {
        return {
          parameter: {
            ...preferred,
            selected_value: undefined,
            suggested_value: undefined,
            current_value: undefined,
            value_status: "selection_uncertain",
            source: "unselected",
            selection_detail: "Transition needs selected values from both queries; at least one side has no selected value.",
            detail: "Transition needs selected values from both queries; at least one side has no selected value.",
            similarity: score,
          },
          score,
        };
      }
      const min =
        typeof fromA.min_value === "number" ? fromA.min_value : fromB.min_value;
      const max =
        typeof fromA.max_value === "number" ? fromA.max_value : fromB.max_value;
      const step =
        typeof fromA.step === "number" ? fromA.step : fromB.step;
      const blendedValue = blendValue(
        aValue,
        bValue,
        ratio,
        preferred.ui_element,
        min,
        max,
        step,
      );
      const currentValue = blendValue(
        aValue,
        bValue,
        ratio,
        preferred.ui_element,
        min,
        max,
        step,
      );

      return {
        parameter: {
          ...preferred,
          suggested_value: blendedValue,
          selected_value: blendedValue,
          current_value: currentValue,
          value_status: "selected",
          before: fromA.current_value,
          similarity: score,
          semantic_keywords: uniq([
            ...fromA.semantic_keywords,
            ...fromB.semantic_keywords,
          ]),
          axes: uniq([...fromA.axes, ...fromB.axes]),
          detail: `Transition ${Math.round(ratio * 100)}% from Query A to Query B`,
        },
        score,
      };
    }

    const only = fromA ?? fromB;
    const suffix = fromA
      ? `Present only in Query A at ${Math.round((1 - ratio) * 100)}% weight`
      : `Present only in Query B at ${Math.round(ratio * 100)}% weight`;

    return {
      parameter: only
        ? {
            ...only,
            detail: `${only.detail} | ${suffix}`,
            similarity: score,
          }
        : null,
      score,
    };
  });

  return blended
    .filter((item): item is { parameter: ActiveParameter; score: number } => item.parameter !== null)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((item) => item.parameter);
}

export const useRagV3Store = create<RagV3State>()(persist((set, get) => ({
  status: null,
  statusLoading: false,
  statusError: null,
  query: "",
  queryB: "",
  topK: 50,
  textIndex: "qwen3",
  sources: { library: true, frozen: false, atoms: true, generated: true },
  scopes: { sound: true, structure: true, metadata: false, provenance: false, administrative: false },
  vocalMatrixMode: false,
  searchMode: "single",
  transitionRatio: 50,
  instructionSlots: DEFAULT_INSTRUCTION_SLOTS.map((slot) => ({ ...slot })),
  instructionSettingsSavedAt: null,
  searchResults: [],
  secondaryResults: [],
  activeParameters: [],
  isSearching: false,
  searchError: null,
  macro: "",
  isGeneratingMacro: false,
  macroError: null,

  async fetchStatus() {
    set({ statusLoading: true, statusError: null });
    try {
      const response = await fetch("/api/rag-v3/status", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      set({
        status: (await response.json()) as StatusResponse,
        statusLoading: false,
      });
    } catch (error) {
      set({
        statusLoading: false,
        statusError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  async proposeParameters(query, target = "primary", retrievalOptions) {
    const normalized = query.trim();
    const state = get();
    const requestedTextIndex = retrievalOptions?.textIndex ?? state.textIndex;

    if (!normalized) {
      let nextActive: ActiveParameter[] = [];
      if (target === "primary") {
        nextActive = state.searchMode === "transition" && state.secondaryResults.length > 0
          ? mergeActiveParameters(state.activeParameters, state.secondaryResults.slice(0, state.topK))
          : [];
        set({
          query: "",
          searchResults: [],
          activeParameters: nextActive,
          searchError: null,
        });
      } else {
        nextActive = mergeActiveParameters(state.activeParameters, state.searchResults.slice(0, state.topK));
        set({
          queryB: "",
          secondaryResults: [],
          activeParameters: nextActive,
          searchError: null,
        });
      }
      return nextActive;
    }

    set({ isSearching: true, searchError: null });

    try {
      const response = await fetch(get().vocalMatrixMode ? "/api/vocal-allocation/search" : "/api/rag-v3/propose-parameters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: normalized,
          top_k: get().topK,
          // Every query is an independent synthesis request. Existing control-bank
          // values must not become the starting point for the next search.
          current_values: {},
          instruction_context: toInstructionContext(get().instructionSlots),
          sources: get().sources,
          scopes: get().scopes,
          text_index: retrievalOptions?.textIndex ?? get().textIndex,
          ...(retrievalOptions?.selectedDomainLayers === undefined ? {} : {
            domain_layers: retrievalOptions.selectedDomainLayers,
            domain_layer_weights: Object.fromEntries(ACOUSTIC_DOMAIN_LAYERS.map((layer) => [
              layer.id,
              Number(retrievalOptions.selectedDomainLayers!.includes(layer.id)),
            ])),
          }),
        }),
        signal: retrievalOptions?.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }

      const payload = (await response.json()) as ProposeParametersResponse;
      if (get().textIndex !== requestedTextIndex) return null;
      let nextActive: ActiveParameter[] = [];
      set((current) => {
        const nextPrimary = target === "primary" ? payload.results : current.searchResults;
        const nextSecondary =
          target === "secondary" ? payload.results : current.secondaryResults;
        nextActive =
          current.searchMode === "transition" && nextSecondary.length > 0
            ? buildTransitionResults(
                nextPrimary,
                nextSecondary,
                current.transitionRatio,
                current.topK,
              )
            : nextPrimary.slice(0, current.topK);

        return {
          searchResults: nextPrimary,
          secondaryResults: nextSecondary,
          // Each result carries an explicit selection status; missing values stay missing.
          activeParameters: nextActive,
          isSearching: false,
          searchError: null,
        };
      });
      return nextActive;
    } catch (error) {
      if (retrievalOptions?.signal?.aborted) {
        set({ isSearching: false });
        return null;
      }
      if (get().textIndex === requestedTextIndex) set({
          isSearching: false,
          searchError: error instanceof Error ? error.message : String(error),
        });
      return null;
    }
  },

  applyTransitionBlend() {
    set((state) => {
      const nextActive =
        state.searchMode === "transition" && state.secondaryResults.length > 0
          ? buildTransitionResults(
              state.searchResults,
              state.secondaryResults,
              state.transitionRatio,
              state.topK,
            )
          : state.searchResults.slice(0, state.topK);
      return {
        activeParameters: mergeActiveParameters(state.activeParameters, nextActive),
      };
    });
  },

  async startBuildIndex() {
    set({ statusError: null });
    try {
      const response = await fetch("/api/rag-v3/build-index", {
        method: "POST",
      });
      if (!response.ok && response.status !== 409) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      await get().fetchStatus();
    } catch (error) {
      set({
        statusError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  async startBuildAnchors() {
    set({ statusError: null });
    try {
      const response = await fetch("/api/rag-v3/build-anchors", {
        method: "POST",
      });
      if (!response.ok && response.status !== 409) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      await get().fetchStatus();
    } catch (error) {
      set({
        statusError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  setQuery(query) {
    set({ query });
  },

  setQueryB(queryB) {
    set({ queryB });
  },

  setTopK(topK) {
    topK = Math.max(1, Math.min(200, Math.round(topK)));
    set((state) => {
      const nextActive =
        state.searchMode === "transition" && state.secondaryResults.length > 0
          ? buildTransitionResults(
              state.searchResults,
              state.secondaryResults,
              state.transitionRatio,
              topK,
            )
          : state.searchResults.slice(0, topK);
      return {
        topK,
        activeParameters: mergeActiveParameters(state.activeParameters, nextActive),
      };
    });
  },

  setTextIndex(textIndex) {
    set((state) => state.textIndex === textIndex ? state : {
      textIndex,
      // A transition may contain two queries from different vector spaces.
      // Keep those banks in the AM-Stage view, but never blend their live results.
      searchResults: [],
      secondaryResults: [],
      activeParameters: [],
      isSearching: false,
      macro: "",
      searchError: null,
      macroError: null,
    });
  },

  toggleSource(source) {
    set((state) => ({
      sources: { ...state.sources, [source]: !state.sources[source] },
    }));
  },

  toggleScope(scope) {
    set((state) => ({ scopes: { ...state.scopes, [scope]: !state.scopes[scope] } }));
  },

  toggleVocalMatrixMode() {
    set((state) => ({ vocalMatrixMode: !state.vocalMatrixMode }));
  },

  setSearchMode(searchMode) {
    set((state) => {
      const nextActive =
        searchMode === "transition" && state.secondaryResults.length > 0
          ? buildTransitionResults(
              state.searchResults,
              state.secondaryResults,
              state.transitionRatio,
              state.topK,
            )
          : state.searchResults.slice(0, state.topK);
      return {
        searchMode,
        activeParameters: mergeActiveParameters(state.activeParameters, nextActive),
      };
    });
  },

  setTransitionRatio(transitionRatio) {
    set((state) => {
      const normalized = normalizeRatio(transitionRatio);
      const nextActive =
        state.searchMode === "transition" && state.secondaryResults.length > 0
          ? buildTransitionResults(
              state.searchResults,
              state.secondaryResults,
              normalized,
              state.topK,
            )
          : state.activeParameters;
      return {
        transitionRatio: normalized,
        activeParameters:
          state.searchMode === "transition" && state.secondaryResults.length > 0
            ? mergeActiveParameters(state.activeParameters, nextActive)
            : state.activeParameters,
      };
    });
  },

  updateInstructionSlot(slotId, updates) {
    set((state) => ({
      instructionSlots: state.instructionSlots.map((slot) => {
        if (slot.id !== slotId) {
          return slot;
        }

        return {
          ...slot,
          title:
            typeof updates.title === "string" && updates.title.trim()
              ? updates.title.trim().slice(0, 80)
              : slot.title,
          content:
            typeof updates.content === "string"
              ? sanitizeInstructionDraft(updates.content)
              : slot.content,
          enabled:
            typeof updates.enabled === "boolean" ? updates.enabled : slot.enabled,
          influence:
            typeof updates.influence === "number"
              ? normalizeInfluence(updates.influence)
              : slot.influence,
          includeInOutput:
            typeof updates.includeInOutput === "boolean"
              ? updates.includeInOutput
              : slot.includeInOutput,
        };
      }),
    }));
  },

  saveInstructionSlots() {
    set({ instructionSettingsSavedAt: Date.now() });
  },

  resetInstructionSlots() {
    set({
      instructionSlots: DEFAULT_INSTRUCTION_SLOTS.map((slot) => ({ ...slot })),
      instructionSettingsSavedAt: Date.now(),
    });
  },

  updateParameterValue(technicalName, value) {
    set((state) => ({
      activeParameters: state.activeParameters.map((parameter) =>
        parameter.technical_name === technicalName
          ? {
              ...parameter,
              selected_value: typeof value === "string" && parameter.select_value_mapping && Object.hasOwn(parameter.select_value_mapping, value) ? parameter.select_value_mapping[value] : value,
              current_value: typeof value === "string" && parameter.select_value_mapping && Object.hasOwn(parameter.select_value_mapping, value) ? value : typeof value === "number" || typeof value === "string" ? value : undefined,
              suggested_value: typeof value === "string" && parameter.select_value_mapping && Object.hasOwn(parameter.select_value_mapping, value) ? value : typeof value === "number" || typeof value === "string" ? value : undefined,
              value_status: "selected",
              selection_detail: "Manually edited in the parameter bank.",
              source: "manual",
              detail: "Manually edited in the parameter bank.",
            }
          : parameter,
      ),
    }));
  },

  removeParameter(technicalName) {
    set((state) => ({
      activeParameters: state.activeParameters.filter(
        (parameter) => parameter.technical_name !== technicalName,
      ),
    }));
  },

  clearActiveParameters() {
    set({
      activeParameters: [],
      searchResults: [],
      secondaryResults: [],
      macro: "",
      macroError: null,
    });
  },

  resetWorkspace() {
    set({
      query: "",
      queryB: "",
      searchResults: [],
      secondaryResults: [],
      activeParameters: [],
      searchError: null,
      macro: "",
      macroError: null,
      isSearching: false,
      isGeneratingMacro: false,
      transitionRatio: 50,
    });
  },

  async generateMacro() {
    const parameters = get().activeParameters;
    if (parameters.length === 0) {
      set({ macro: "", macroError: "No active parameters selected." });
      return;
    }

    set({ isGeneratingMacro: true, macroError: null });
    try {
      const response = await fetch("/api/rag-v3/generate-macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parameters: parameters.map((parameter) => ({
            technical_name: parameter.technical_name,
            current_value: parameter.current_value,
          })),
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      const payload = (await response.json()) as { macro: string };
      set({ macro: payload.macro, isGeneratingMacro: false });
    } catch (error) {
      set({
        isGeneratingMacro: false,
        macroError: error instanceof Error ? error.message : String(error),
      });
    }
  },
}), {
  name: "rag-v3-instruction-settings",
  storage: createJSONStorage(() => localStorage),
  partialize: (state) => ({
    instructionSlots: state.instructionSlots,
    instructionSettingsSavedAt: state.instructionSettingsSavedAt,
    topK: state.topK,
    textIndex: state.textIndex,
    sources: state.sources,
    scopes: state.scopes,
    vocalMatrixMode: state.vocalMatrixMode,
  }),
}));


