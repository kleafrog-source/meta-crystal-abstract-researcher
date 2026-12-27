import { readGenesisLibrary, type GenesisLibraryParameter } from "@/lib/combinatorial-genesis/library";
import { randomUUID } from "node:crypto";
import { readExcludedRegistry } from "@/lib/combinatorial-genesis/registry";
import { rankRuntimeAtoms } from "@/lib/combinatorial-genesis/runtime-index";
import { buildEffectiveQuery } from "@/lib/rag-v3/instruction-support";
import type { ActiveParameter, EnrichedParameter, InstructionContextEntry, ProposeParametersResponse, RetrievalScope, UiElement } from "@/lib/rag-v3/types";
import type { ParameterValue } from "@/lib/rag-v3/types";
import { embedTextWithModel, embedTextsWithModel } from "@/lib/ollama-client";
import { classifyDomainLayer } from "@/lib/am-parameters-catalogue/domain-layer-config";
import { ACOUSTIC_DOMAIN_LAYERS, GLOBAL_CONSENSUS_LAYER } from "@/lib/domain-layers";

import { getConfiguredTextIndexModel, getValueSelectionBundle, rankCompositeNamesMulti, type TextIndexId } from "./composite-index";
import { isArtifactManifestAvailable } from "./managed-rebuild";
import { buildRelationAlignment, ensureConceptCoverage } from "./alignment";
import { RAG_V3_CONFIG } from "./config";
import { runV3AnchoringBridge, type V3AnchorValue } from "./python-bridge";
import { decomposeQuery } from "./query-concepts";
import { matchRelations } from "./relation-index";
import { rankSelectOptionNames } from "./value-index";
import { selectDomainFirstMmr } from "./domain-mmr";
import { applyValueSelection } from "./value-selection";

export interface RagV3Sources {
  library?: boolean;
  /** Legacy caller field, ignored: the catalogue is the only parameter authority. */
  frozen?: boolean;
  atoms?: boolean;
  generated?: boolean;
}

export type RagV3Scopes = Record<RetrievalScope, boolean>;

const DEFAULT_SCOPES: RagV3Scopes = { sound: true, structure: true, metadata: false, provenance: false, administrative: false };

const STOPWORDS = new Set(["и", "в", "на", "с", "по", "для", "the", "a", "an", "of", "to", "in", "and", "with"]);

function classifyRetrievalScope(parameter: GenesisLibraryParameter): RetrievalScope {
  const existing = String((parameter as GenesisLibraryParameter & { retrieval_scope?: unknown }).retrieval_scope ?? "").toLowerCase();
  if (["sound", "structure", "metadata", "provenance", "administrative"].includes(existing)) return existing as RetrievalScope;
  const name = String(parameter.technical_name ?? "").toLowerCase();
  const text = [name.replaceAll("_", " "), parameter.category, parameter.sub_category, parameter.description_en].filter(Boolean).join(" ").toLowerCase();
  if (name.startsWith("provenance_") || name.includes("ownership_proof") || name.includes("_hash")) return "provenance";
  if (["smart_contract", "gas_limit", "licensing", "contract_address"].some((term) => name.includes(term))) return "administrative";
  if (["interoperable_asset_", "descriptive_metadata_", "classification_", "semantic_concept_"].some((term) => name.startsWith(term))) return "metadata";
  const structureTerms = ["arrangement", "timeline", "song section", "section transition", "composition structure", "sequencer", "sequence length", "step pattern", "pattern length", "arpeggiator", "tempo", "rhythmic pattern", "rhythm grid", "meter", "time signature"];
  return structureTerms.some((term) => text.includes(term)) ? "structure" : "sound";
}

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

function normalizeParameter(parameter: GenesisLibraryParameter): EnrichedParameter & { _source: string } {
  const name = String(parameter.technical_name ?? "");
  const tokens = name.split("_");
  const ui = String(parameter.ui_element ?? "String") as UiElement;
  const rawDefault = parameter.default;
  return {
    technical_name: name,
    name_ru: typeof parameter.name_ru === "string" ? parameter.name_ru : undefined,
    description_en: typeof parameter.description_en === "string" ? parameter.description_en : undefined,
    description_ru: typeof parameter.description_ru === "string" ? parameter.description_ru : undefined,
    category: String(parameter.category ?? tokens.slice(0, 2).join("_")),
    sub_category: String(parameter.sub_category ?? tokens.slice(0, 4).join("_")),
    ui_element: ui,
    min_value: typeof parameter.min_value === "number" ? parameter.min_value : undefined,
    max_value: typeof parameter.max_value === "number" ? parameter.max_value : undefined,
    step: typeof parameter.step === "number" ? parameter.step : undefined,
    default: rawDefault as ParameterValue | undefined,
    unit: typeof parameter.unit === "string" ? parameter.unit : undefined,
    options: Array.isArray(parameter.options) ? parameter.options as ParameterValue[] : undefined,
    select_value_mapping: parameter.select_value_mapping && typeof parameter.select_value_mapping === "object" ? parameter.select_value_mapping as Record<string, ParameterValue> : undefined,
    value_candidates: Array.isArray(parameter.value_candidates) ? parameter.value_candidates as ParameterValue[] : undefined,
    published_values: Array.isArray(parameter.published_values) ? parameter.published_values as ParameterValue[] : undefined,
    value_schema: parameter.value_schema && typeof parameter.value_schema === "object" ? parameter.value_schema as Record<string, ParameterValue> : undefined,
    item_schema: parameter.item_schema && typeof parameter.item_schema === "object" ? parameter.item_schema as Record<string, ParameterValue> : undefined,
    lyria_prompt_tags: Array.isArray(parameter.lyria_prompt_tags) ? parameter.lyria_prompt_tags.map(String) : [],
    semantic_keywords: Array.isArray(parameter.semantic_keywords) ? parameter.semantic_keywords.map(String) : [],
    domain: typeof parameter.domain === "string" ? parameter.domain : null,
    domain_layer: typeof parameter.domain_layer === "string" && parameter.domain_layer.trim()
      ? parameter.domain_layer.trim()
      : classifyDomainLayer(name, String(parameter.category ?? "")) ?? undefined,
    axes: Array.isArray(parameter.axes) ? parameter.axes.map(String) : [],
    quantity_kind: typeof parameter.quantity_kind === "string" ? parameter.quantity_kind : null,
    polarity_override: typeof parameter.polarity_override === "number" ? parameter.polarity_override : null,
    vibe_id: typeof parameter.vibe_id === "string" ? parameter.vibe_id : null,
    select_typing: parameter.select_typing === "nominal" || parameter.select_typing === "ordinal" ? parameter.select_typing : null,
    option_positions: Array.isArray(parameter.option_positions)
      ? parameter.option_positions.filter((item): item is { value: string; position: number } => Boolean(item) && typeof item === "object" && typeof (item as { value?: unknown }).value === "string" && typeof (item as { position?: unknown }).position === "number")
      : null,
    option_aliases: parameter.option_aliases && typeof parameter.option_aliases === "object"
      ? Object.fromEntries(Object.entries(parameter.option_aliases).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((item) => typeof item === "string")))
      : null,
    retrieval_scope: classifyRetrievalScope(parameter),
    _source: "catalogue",
  };
}

function parameterDomainLayer(parameter: EnrichedParameter): string | null {
  if (parameter.domain_layer === GLOBAL_CONSENSUS_LAYER.id) return null;
  return parameter.domain_layer ?? classifyDomainLayer(parameter.technical_name, parameter.category);
}

function retrievalText(parameter: EnrichedParameter): string {
  return [
    parameter.technical_name,
    parameter.technical_name.replaceAll("_", " "),
    parameter.name_ru ?? "",
    parameter.description_en ?? "",
    parameter.description_ru ?? "",
    parameter.category,
    parameter.sub_category,
    parameter.domain ?? "",
    parameter.quantity_kind ?? "",
    parameter.unit ?? "",
    ...(parameter.options ?? []),
    ...parameter.semantic_keywords,
    ...parameter.lyria_prompt_tags,
  ].filter(Boolean).join(" | ");
}

function lexicalScore(query: string, parameter: EnrichedParameter): number {
  const text = retrievalText(parameter).toLowerCase();
  const parameterTokens = new Set(tokenize(text));
  const queryTokens = tokenize(query);
  let score = queryTokens.reduce((total, token) => total + (parameter.technical_name.includes(token) ? 5 : 0) + (parameterTokens.has(token) ? 3 : 0) + (text.includes(token) ? 1 : 0), 0);
  for (const size of [2, 3]) {
    for (let index = 0; index <= queryTokens.length - size; index += 1) {
      if (text.includes(queryTokens.slice(index, index + size).join(" "))) score += size * 4;
    }
  }
  return score;
}

function toActive(parameter: EnrichedParameter & { _source: string }, similarity: number, currentValues: Record<string, ParameterValue>, anchored?: V3AnchorValue): ActiveParameter {
  const inputValue = currentValues[parameter.technical_name];
  const { default: catalogueDefault, options: catalogueOptions, ...parameterFields } = parameter;
  const selection = anchored ?? {
    status: "artifacts_required" as const,
    detail: "Value-selection artifact is missing or incompatible; no value was selected.",
  };
  return {
    ...parameterFields,
    ...applyValueSelection({
      ...parameterFields,
      default: typeof catalogueDefault === "number" || typeof catalogueDefault === "string" ? catalogueDefault : undefined,
      catalogue_default: catalogueDefault,
      options: Array.isArray(catalogueOptions) ? catalogueOptions.filter((option): option is string => typeof option === "string") : undefined,
      value_candidates: parameter.value_candidates ?? catalogueOptions,
      suggested_value: undefined,
      current_value: undefined,
      source: "unselected",
      detail: "Value selection has not run.",
      similarity,
      lyria_prompt_tags: parameter.lyria_prompt_tags,
      semantic_keywords: parameter.semantic_keywords,
      axes: parameter.axes,
      retrieval_scope: parameter.retrieval_scope,
    } as ActiveParameter, inputValue, selection),
    selection_detail: selection.detail,
    similarity,
  };
}

export async function searchV3(params: {
  query: string;
  topK: number;
  currentValues: Record<string, ParameterValue>;
  instructionContext: InstructionContextEntry[];
  sources: RagV3Sources;
  scopes?: Partial<RagV3Scopes>;
  selectedDomainLayers?: string[];
  domainLayerWeights?: Record<string, number>;
  candidateNames?: string[];
  excludedNames?: string[];
  textIndex?: TextIndexId;
  modelSlotOwner?: string;
  queryEmbedding?: number[];
  externalQueryText?: string;
  diagnosticContext?: Partial<Record<"run_id" | "stage_id" | "attempt_id" | "window_id", string>>;
}): Promise<ProposeParametersResponse> {
  const query = params.query.trim();
  const hasExternalEmbedding = Array.isArray(params.queryEmbedding) && params.queryEmbedding.length > 0;
  if (!query && !hasExternalEmbedding) return { query: "", effective_query: "", results: [], total_candidates: 0, total_scoped: 0, retrieval_cache_size: 0 };
  const enabled = { library: true, atoms: true, generated: true, ...params.sources, frozen: false };
  const scopes = { ...DEFAULT_SCOPES, ...params.scopes };
  const manifestChecks = new Map<string, Promise<boolean>>();
  const isReady = (kind: string) => {
    let check = manifestChecks.get(kind);
    if (!check) { check = isArtifactManifestAvailable(kind as import("./managed-rebuild").ArtifactKind); manifestChecks.set(kind, check); }
    return check;
  };
  const [library, excludedRegistry] = await Promise.all([
    enabled.library || enabled.generated ? readGenesisLibrary() : Promise.resolve([]),
    readExcludedRegistry(),
  ]);
  const excludedNames = new Set(excludedRegistry.entries.map((entry) => entry.technical_name));
  const records = new Map<string, EnrichedParameter & { _source: string }>();
  if (enabled.library || enabled.generated) {
    for (const item of library) {
      const generated = item.domain === "experimental_combinatorial_genesis";
      if ((generated && enabled.generated) || (!generated && enabled.library)) records.set(item.technical_name, normalizeParameter(item));
    }
  }
  for (const [name, parameter] of records) if (!scopes[parameter.retrieval_scope]) records.delete(name);
  if (params.candidateNames) {
    const allowedNames = new Set(params.candidateNames);
    for (const name of records.keys()) if (!allowedNames.has(name)) records.delete(name);
  }
  if (params.excludedNames?.length) {
    const excludedNames = new Set(params.excludedNames);
    for (const name of excludedNames) records.delete(name);
  }

  const baseQuery = hasExternalEmbedding
    ? params.externalQueryText?.trim() || "Audio input"
    : buildEffectiveQuery(query, params.instructionContext);
  const textIndex = params.textIndex === "embeddinggemma2" ? "embeddinggemma2" : "qwen3";
  const selectedModel = await getConfiguredTextIndexModel(textIndex);
  const selectionBundle = await getValueSelectionBundle(textIndex, selectedModel);
  const textArtifactKind = textIndex === "qwen3" ? "composite" : "embeddinggemma2_text";
  if (!(await isArtifactManifestAvailable(textArtifactKind, selectedModel))) throw new Error(`Selected ${textIndex} index is missing or was built with a different model. Refresh status in Service Bay.`);
  const selectedQueryVector = params.queryEmbedding ?? await embedTextWithModel(baseQuery, selectedModel, params.modelSlotOwner);
  const atomKind = textIndex === "qwen3" ? "atoms" : "gemma2_atoms";
  const atomRanking = enabled.atoms && await isReady(atomKind) ? await rankRuntimeAtoms(selectedQueryVector, 20, textIndex).catch(() => null) : null;
  const atomExpansion = atomRanking?.atoms.filter((atom) => atom.role !== "unit").slice(0, 12).map((atom) => atom.atom).join(" ") ?? "";
  const effectiveQuery = baseQuery;
  const concepts = hasExternalEmbedding
    ? [{ text: baseQuery, weight: 1 }]
    : decomposeQuery(baseQuery, Array.from(records.values(), retrievalText));
  const extraConceptVectors = concepts.length > 1
    ? await embedTextsWithModel(concepts.slice(1).map((concept) => concept.text), selectedModel, params.modelSlotOwner)
    : [];
  const conceptVectors = concepts.map((concept, index) => ({
    ...concept,
    vector: index === 0 ? selectedQueryVector : extraConceptVectors[index - 1],
  }));
  const atomExpansionVector = atomExpansion
    ? await embedTextWithModel(`Combinatorial atoms: ${atomExpansion}`, selectedModel, params.modelSlotOwner)
    : null;
  const retrievalVectors = [
    ...conceptVectors.map((concept) => ({ vector: concept.vector, weight: concept.weight })),
    ...(atomExpansionVector ? [{ vector: atomExpansionVector, weight: 0.65 }] : []),
  ];
  const relationKind = textIndex === "qwen3" ? "relations" : "gemma2_relations";
  const activeRelations = await isReady(relationKind) ? await matchRelations(baseQuery, conceptVectors.map((concept) => concept.vector), textIndex).catch(() => []) : [];
  const relationAlignment = buildRelationAlignment(activeRelations, new Set(records.keys()));
  const queryVector = selectedQueryVector;
  const topK = Math.max(1, Math.min(700, Math.round(params.topK)));
  const selectedDomainLayers = (params.selectedDomainLayers ?? []).filter((layer) => ACOUSTIC_DOMAIN_LAYERS.some((item) => item.id === layer));
  const layerWeights = Object.fromEntries(ACOUSTIC_DOMAIN_LAYERS.map((layer) => {
    const configured = params.domainLayerWeights?.[layer.id];
    return [layer.id, typeof configured === "number" && Number.isFinite(configured) && configured >= 0
      ? configured
      : (params.selectedDomainLayers === undefined ? 1 : Number(selectedDomainLayers.includes(layer.id)))];
  })) as Record<string, number>;
  const selectedLayerSet = new Set(selectedDomainLayers);
  const layerBiasApplied = selectedLayerSet.size > 0 && selectedLayerSet.size < ACOUSTIC_DOMAIN_LAYERS.length;
  const lexicalCandidates = Array.from(records.values())
    .map((parameter) => ({ parameter, lexical: hasExternalEmbedding ? 0 : lexicalScore(effectiveQuery, parameter) }))
    .sort((left, right) => right.lexical - left.lexical || left.parameter.technical_name.localeCompare(right.parameter.technical_name))
    .slice(0, hasExternalEmbedding ? records.size : Math.min(records.size, Math.max(256, topK * 4)));
  const optionMatchesQuery = (option: ParameterValue) => {
    if (option === null || typeof option === "object") return false;
    const normalizedOption = String(option).toLowerCase().replaceAll("_", " ").trim();
    if (!normalizedOption) return false;
    const normalizedQuery = effectiveQuery.toLowerCase();
    if (normalizedOption.length >= 3) return normalizedQuery.includes(normalizedOption);
    return /\b(?:mode|option|режим|вариант)\b/u.test(normalizedQuery)
      && new RegExp(`(?<![\\p{L}\\p{N}_/.:])${normalizedOption.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_/.:])`, "u").test(normalizedQuery);
  };
  const hasOptionCommand = /\b(?:mode|option|режим|вариант)\b/u.test(baseQuery.toLowerCase());
  const selectKind = textIndex === "qwen3" ? "select" : "gemma2_select";
  const selectMatches = hasOptionCommand && await isReady(selectKind)
    ? (await rankSelectOptionNames(queryVector, new Set(records.keys()), Math.max(32, topK * 2), textIndex))
      .filter((match) => optionMatchesQuery(match.option))
    : [];
  const selectByName = new Map(selectMatches.map((match) => [match.name, match]));
  const optionOnlyQuery = hasOptionCommand && tokenize(baseQuery).filter((token) => !new Set([
    "use", "set", "mode", "option", "sound", "this", "режим", "вариант", "звук", "используй", "установи",
  ]).has(token)).length <= 2;
  const candidateMap = new Map(lexicalCandidates.map(({ parameter, lexical }) => [parameter.technical_name, { parameter, lexical }]));
  if (layerBiasApplied) {
    const selectedLexicalCandidates = Array.from(records.values())
      .filter((parameter) => {
        const layer = parameterDomainLayer(parameter);
        return layer !== null && selectedLayerSet.has(layer);
      })
      .map((parameter) => ({ parameter, lexical: lexicalScore(effectiveQuery, parameter) }))
      .sort((left, right) => right.lexical - left.lexical || left.parameter.technical_name.localeCompare(right.parameter.technical_name))
      .slice(0, Math.max(256, topK * 2));
    for (const { parameter, lexical } of selectedLexicalCandidates) {
      if (!candidateMap.has(parameter.technical_name)) candidateMap.set(parameter.technical_name, { parameter, lexical });
    }
  }
  for (const parameter of records.values()) {
    if (hasOptionCommand && parameter.ui_element === "Select" && (parameter.options ?? []).some(optionMatchesQuery)) {
      candidateMap.set(parameter.technical_name, { parameter, lexical: lexicalScore(effectiveQuery, parameter) });
    }
  }
  for (const match of selectMatches) {
    const parameter = records.get(match.name);
    if (parameter && !candidateMap.has(match.name)) candidateMap.set(match.name, { parameter, lexical: lexicalScore(effectiveQuery, parameter) });
  }
  for (const name of relationAlignment.names) {
    const parameter = records.get(name);
    if (parameter && !candidateMap.has(name)) candidateMap.set(name, { parameter, lexical: lexicalScore(effectiveQuery, parameter) });
  }
  const semanticRanked = await rankCompositeNamesMulti(
    retrievalVectors,
    [...candidateMap.keys()],
    candidateMap.size,
    textIndex,
  );
  const rankedPool = semanticRanked
    .map((item) => {
      const parameter = candidateMap.get(item.name)?.parameter;
      const exactOption = hasOptionCommand
        && (parameter?.options ?? []).some(optionMatchesQuery);
      const exactTechnicalName = effectiveQuery.toLowerCase().includes(item.name.toLowerCase());
      return {
        ...item,
        exactOption,
        exactTechnicalName,
        combined:
          item.similarity
          + Math.min(60, candidateMap.get(item.name)?.lexical ?? 0) * 0.02
          + Math.max(0, selectByName.get(item.name)?.similarity ?? 0) * 0.25
          + (relationAlignment.biasByName.get(item.name) ?? 0)
          + (exactOption ? 0.75 : 0)
          + (exactTechnicalName ? 4 : 0),
      };
    })
    .sort((left, right) => {
      if (left.exactTechnicalName !== right.exactTechnicalName) return left.exactTechnicalName ? -1 : 1;
      if (optionOnlyQuery && left.exactOption !== right.exactOption) return left.exactOption ? -1 : 1;
      if (optionOnlyQuery && left.exactOption && right.exactOption) return left.name.localeCompare(right.name);
      return right.combined - left.combined || right.similarity - left.similarity || left.name.localeCompare(right.name);
    });
  const conceptIndexes = concepts.length > 1
    ? concepts.slice(1).map((_concept, index) => index + 1)
    : [0];
  const candidatePoolSize = Math.min(rankedPool.length, Math.max(256, topK * 2));
  const baseCandidatePool = optionOnlyQuery
    ? rankedPool.slice(0, candidatePoolSize)
    : ensureConceptCoverage(rankedPool, candidatePoolSize, conceptIndexes, relationAlignment.coverageGroups);
  let candidatePool = baseCandidatePool;
  if (layerBiasApplied) {
    const isPreferred = (item: (typeof rankedPool)[number]) => {
      const parameter = candidateMap.get(item.name)!.parameter;
      const layer = parameterDomainLayer(parameter);
      return layer !== null && selectedLayerSet.has(layer);
    };
    const allPreferred = rankedPool.filter(isPreferred);
    const preferredPoolSize = Math.min(
      allPreferred.length,
      Math.max(Math.round(candidatePoolSize * 0.7), Math.max(1, Math.round(topK * 0.7))),
    );
    const unique = (items: typeof rankedPool) => Array.from(new Map(items.map((item) => [item.name, item])).values());
    const preferredPool = unique([
      ...baseCandidatePool.filter(isPreferred),
      ...allPreferred,
    ]).slice(0, preferredPoolSize);
    const preferredNames = new Set(preferredPool.map((item) => item.name));
    const outsidePoolSize = Math.max(0, candidatePoolSize - preferredPool.length);
    const outsidePool = unique([
      ...baseCandidatePool.filter((item) => !isPreferred(item) && !preferredNames.has(item.name)),
      ...rankedPool.filter((item) => !isPreferred(item) && !preferredNames.has(item.name)),
    ]).slice(0, outsidePoolSize);
    candidatePool = [...preferredPool, ...outsidePool];
  }
  const mmrCandidates = candidatePool.map((item) => {
    const parameter = candidateMap.get(item.name)!.parameter;
    const layer = parameterDomainLayer(parameter);
    return { ...item, layer, relevance: item.combined, vector: item.vector };
  });
  const ranked = selectDomainFirstMmr(mmrCandidates, topK, selectedDomainLayers, layerWeights, RAG_V3_CONFIG.mmrLambda);
  const selectedTarget = layerBiasApplied ? Math.min(topK, Math.max(1, Math.round(topK * 0.7))) : 0;
  const selectedAvailable = rankedPool.filter((item) => {
    const layer = parameterDomainLayer(candidateMap.get(item.name)!.parameter);
    return layer !== null && selectedLayerSet.has(layer);
  }).length;
  const selectedReturned = layerBiasApplied
    ? ranked.filter((item) => item.layer !== null && selectedLayerSet.has(item.layer)).length
    : 0;
  const globalFillReturned = layerBiasApplied ? ranked.length - selectedReturned : 0;
  const selectedLayerCandidateCounts = Object.fromEntries(selectedDomainLayers.map((layer) => [
    layer,
    rankedPool.filter((item) => parameterDomainLayer(candidateMap.get(item.name)!.parameter) === layer).length,
  ]));
  const requestId = randomUUID();
  const anchored = await runV3AnchoringBridge({
    query: effectiveQuery,
    concepts: conceptVectors.map((concept) => concept.text),
    query_embeddings: conceptVectors.map((concept) => concept.vector),
    relation_hints: relationAlignment.hints,
    scoped_params: ranked.map(({ name, similarity }, index) => ({
      ...(candidateMap.get(name)!.parameter as unknown as Record<string, unknown>),
      _retrieval_rank: index + 1,
      _retrieval_similarity: similarity,
    })),
    current_values: params.currentValues,
    bundle: selectionBundle,
    diagnostic_context: {
      request_id: requestId,
      text_index: textIndex,
      model_id: selectedModel,
      ...(params.diagnosticContext?.run_id ? { run_id: params.diagnosticContext.run_id } : {}),
      ...(params.diagnosticContext?.stage_id ? { stage_id: params.diagnosticContext.stage_id } : {}),
      ...(params.diagnosticContext?.attempt_id ? { attempt_id: params.diagnosticContext.attempt_id } : {}),
      ...(params.diagnosticContext?.window_id ? { window_id: params.diagnosticContext.window_id } : {}),
    },
  });
  const results = ranked.map(({ name, similarity, layer }) => ({
    ...toActive(candidateMap.get(name)!.parameter, similarity, params.currentValues, anchored[name]),
    excluded: excludedNames.has(name),
    ...(layerBiasApplied ? { retrieval_group: layer !== null && selectedLayerSet.has(layer) ? "selected_layer" as const : "global_fill" as const } : {}),
  }));
  return {
    query,
    effective_query: effectiveQuery,
    results,
    total_candidates: records.size,
    total_scoped: results.length,
    retrieval_cache_size: 5043,
    domain_retrieval: {
      layer_bias_applied: layerBiasApplied,
      mmr_lambda: RAG_V3_CONFIG.mmrLambda,
      selected_layers: selectedDomainLayers,
      selected_target: selectedTarget,
      selected_available: selectedAvailable,
      selected_returned: selectedReturned,
      global_fill_returned: globalFillReturned,
      selected_shortfall: Math.max(0, selectedTarget - selectedReturned),
      selected_layer_candidate_counts: selectedLayerCandidateCounts,
    },
  };
}
