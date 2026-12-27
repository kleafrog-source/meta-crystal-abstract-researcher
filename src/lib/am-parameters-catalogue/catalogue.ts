import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { GenesisLibraryParameter } from "@/lib/combinatorial-genesis/library";
import { cleanPublishedParameter, DOMAIN_LAYERS } from "@/lib/combinatorial-genesis/parameter-schema";
import { withCatalogueFileLock } from "@/lib/combinatorial-genesis/catalogue-persistence";
import { assessCompleteness } from "./completeness";
import { loadTaxonomyMap } from "./taxonomy";
import { GENESIS_DATA_ROOT, GENESIS_LIBRARY_DIR, GENESIS_LIBRARY_PATH, readGenesisLibrary, sha256 } from "@/lib/combinatorial-genesis/library";

export type QueueOperation = "add" | "update" | "delete";
export interface QueueItem { id: string; operation: QueueOperation; technical_name: string; payload?: GenesisLibraryParameter; previous?: GenesisLibraryParameter; reason?: string; source: string; package_id?: string; package_item_count?: number; created_at: string; status: "pending" | "applying" | "done" | "failed"; error?: string }
export interface QueueFile { items: QueueItem[]; updated_at: string }
export interface CatalogueState { revision: string; indexes_dirty: boolean; last_commit_at: string | null; last_commit_counts: Record<string, number> | null; last_composite_at: string | null; last_anchors_at: string | null; job: { running: boolean; started_at: string | null; finished_at: string | null; step: string | null; current: number; total: number; error: string | null; logs: string[] } }

export const QUEUE_PATH = path.join(GENESIS_LIBRARY_DIR, "catalogue-queue.json");
export const STATE_PATH = path.join(GENESIS_LIBRARY_DIR, "catalogue-state.json");
export const TOMBSTONES_PATH = path.join(GENESIS_LIBRARY_DIR, "catalogue-deleted.json");
export const HISTORY_DIR = path.join(GENESIS_LIBRARY_DIR, "history");
const SPARSE_CATEGORY_LIMIT = 3;

export async function readCatalogueParameters(): Promise<GenesisLibraryParameter[]> {
  const library = await readGenesisLibrary();
  const merged = new Map<string, GenesisLibraryParameter>();
  for (const row of library) if (row?.technical_name) merged.set(row.technical_name, cleanPublishedParameter(row as unknown as Record<string, unknown>) as GenesisLibraryParameter);
  try {
    const stored = JSON.parse(await fs.readFile(TOMBSTONES_PATH, "utf8")) as unknown;
    const deleted = new Set(Array.isArray(stored) ? stored.filter((name): name is string => typeof name === "string") : stored && typeof stored === "object" && Array.isArray((stored as { technical_names?: unknown }).technical_names) ? (stored as { technical_names: unknown[] }).technical_names.filter((name): name is string => typeof name === "string") : []);
    for (const name of deleted) merged.delete(name);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return [...merged.values()];
}

/** Raw union is deliberately limited to migration/diagnostic jobs; never use it for retrieval. */
export async function readRawCatalogueParameters(): Promise<GenesisLibraryParameter[]> {
  const library = await readGenesisLibrary();
  const merged = new Map<string, GenesisLibraryParameter>();
  for (const row of library) if (row?.technical_name) merged.set(row.technical_name, row);
  try {
    const stored = JSON.parse(await fs.readFile(TOMBSTONES_PATH, "utf8")) as unknown;
    const names = Array.isArray(stored) ? stored : stored && typeof stored === "object" && Array.isArray((stored as { technical_names?: unknown }).technical_names) ? (stored as { technical_names: unknown[] }).technical_names : [];
    for (const name of names) if (typeof name === "string") merged.delete(name);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return [...merged.values()];
}

export async function readCatalogueRevision(): Promise<string> {
  return sha256(JSON.stringify(await readCatalogueParameters()));
}

export function validateParameter(value: unknown): { ok: true; parameter: GenesisLibraryParameter } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Параметр должен быть объектом JSON." };
  const parameter = value as Record<string, unknown>;
  if (typeof parameter.technical_name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(parameter.technical_name)) return { ok: false, error: "technical_name обязателен и должен содержать только буквы, цифры, точку, дефис или подчёркивание." };
  if (typeof parameter.ui_element !== "string" || !parameter.ui_element.trim()) return { ok: false, error: "ui_element обязателен согласно схеме RuntimeParameterRecord." };
  for (const field of ["name_ru", "description_en", "description_ru", "category", "sub_category", "unit", "quantity_kind", "domain_layer"] as const) {
    if (parameter[field] !== undefined && parameter[field] !== null && typeof parameter[field] !== "string") return { ok: false, error: `${field} должен быть строкой.` };
  }
  if (parameter.domain_layer !== undefined && parameter.domain_layer !== null && !(DOMAIN_LAYERS as readonly unknown[]).includes(parameter.domain_layer)) return { ok: false, error: "domain_layer не входит в список 9 слоёв." };
  for (const field of ["min_value", "max_value", "step"] as const) if (parameter[field] !== undefined && typeof parameter[field] !== "number") return { ok: false, error: `${field} должен быть числом.` };
  if (parameter.options !== undefined && (!Array.isArray(parameter.options) || !parameter.options.every((item) => typeof item === "string"))) return { ok: false, error: "options должен быть массивом строк." };
  if (parameter.ui_element === "Select" && (!Array.isArray(parameter.options) || parameter.options.length < 2 || new Set(parameter.options).size !== parameter.options.length || parameter.options.some((option) => typeof option !== "string" || !option.trim()) || typeof parameter.default !== "string" || !parameter.options.includes(parameter.default))) return { ok: false, error: "Select должен иметь уникальные непустые options и default, точно входящий в options." };
  if (parameter.select_value_mapping !== undefined) {
    const mapping = parameter.select_value_mapping;
    if (parameter.ui_element !== "Select" || !mapping || typeof mapping !== "object" || Array.isArray(mapping) || !Array.isArray(parameter.options) || Object.keys(mapping).length !== parameter.options.length || parameter.options.some((option) => typeof option !== "string" || !Object.hasOwn(mapping, option))) return { ok: false, error: "select_value_mapping должен точно покрывать options у Select." };
  }
  for (const field of ["semantic_keywords", "lyria_prompt_tags"] as const) if (parameter[field] !== undefined && (!Array.isArray(parameter[field]) || !parameter[field].every((item) => typeof item === "string"))) return { ok: false, error: `${field} должен быть массивом строк.` };
  return { ok: true, parameter: cleanPublishedParameter(parameter) as GenesisLibraryParameter };
}

async function atomicWrite(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  await fs.writeFile(temporary, serialized, "utf8");
  try {
    for (let attempt = 0; ; attempt += 1) {
      try { await fs.rename(temporary, file); break; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if ((code !== "EPERM" && code !== "EACCES") || attempt >= 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES") throw error;
    await fs.copyFile(temporary, file);
    await fs.unlink(temporary).catch(() => undefined);
  }
}

export const withCatalogueLock = withCatalogueFileLock;

export async function readQueue(): Promise<QueueFile> {
  try { return JSON.parse(await fs.readFile(QUEUE_PATH, "utf8")) as QueueFile; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return { items: [], updated_at: new Date().toISOString() }; }
}
export async function writeQueue(queue: QueueFile): Promise<void> { queue.updated_at = new Date().toISOString(); await atomicWrite(QUEUE_PATH, queue); }

export async function readCatalogueState(): Promise<CatalogueState> {
  let state!: CatalogueState;
  let initialize = false;
  try { state = JSON.parse(await fs.readFile(STATE_PATH, "utf8")) as CatalogueState; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    state = { revision: await readCatalogueRevision(), indexes_dirty: true, last_commit_at: null, last_commit_counts: null, last_composite_at: null, last_anchors_at: null, job: { running: false, started_at: null, finished_at: null, step: "Статус ещё не синхронизирован", current: 0, total: 0, error: null, logs: [] } };
    initialize = true;
  }
  const actualRevision = await readCatalogueRevision();
  const changed = actualRevision !== state.revision;
  if (changed) { state.revision = actualRevision; state.indexes_dirty = true; }
  if (initialize || changed) await atomicWrite(STATE_PATH, state);
  return state;
}
export async function writeCatalogueState(state: CatalogueState): Promise<void> { await atomicWrite(STATE_PATH, state); }

export function searchText(parameter: GenesisLibraryParameter): string {
  return [parameter.technical_name, parameter.name_ru, parameter.description_en, parameter.description_ru, parameter.category, parameter.sub_category, parameter.domain, ...(parameter.semantic_keywords ?? []), ...(parameter.lyria_prompt_tags ?? [])].filter(Boolean).join(" ").toLocaleLowerCase();
}
export function getParameterSource(_parameter: GenesisLibraryParameter, _libraryNames?: ReadonlySet<string>, _frozenNames?: ReadonlySet<string>): "published" { return "published"; }

export async function stage(operation: QueueOperation, name: string, payload?: GenesisLibraryParameter, reason?: string, source = "catalogue") {
  return withCatalogueLock(async () => {
    const library = await readGenesisLibrary();
    const existing = (await readCatalogueParameters()).find((item) => item.technical_name === name);
    if (operation === "add" && existing) throw new Error(`Параметр ${name} уже опубликован.`);
    if (operation !== "add" && !existing) throw new Error(`Параметр ${name} не найден в опубликованной библиотеке.`);
    if (operation !== "delete" && (!payload || payload.technical_name !== name)) throw new Error("Имя staged-параметра должно совпадать с technical_name payload.");
    const queue = await readQueue();
    const prior = queue.items.find((item) => item.technical_name === name && item.status === "pending");
    const item: QueueItem = { id: prior?.id ?? randomUUID(), operation, technical_name: name, ...(payload ? { payload } : {}), ...(existing ? { previous: existing } : {}), ...(reason ? { reason } : {}), source, created_at: prior?.created_at ?? new Date().toISOString(), status: "pending" };
    queue.items = [...queue.items.filter((candidate) => candidate.technical_name !== name || candidate.status !== "pending"), item];
    await writeQueue(queue);
    return item;
  });
}

export async function stageUpdatesBatch(payloads: GenesisLibraryParameter[], reason: string, source: string) {
  return withCatalogueLock(async () => {
    const library = new Map((await readCatalogueParameters()).map((row) => [row.technical_name, row]));
    const queue = await readQueue();
    const staged: QueueItem[] = [];
    for (const payload of payloads) {
      const previous = library.get(payload.technical_name);
      if (!previous) continue;
      const existing = queue.items.find((item) => item.technical_name === payload.technical_name && item.status === "pending");
      const item: QueueItem = { id: existing?.id ?? randomUUID(), operation: "update", technical_name: payload.technical_name, payload: cleanPublishedParameter(payload as unknown as Record<string, unknown>) as GenesisLibraryParameter, previous: existing?.previous ?? previous, reason, source, created_at: existing?.created_at ?? new Date().toISOString(), status: "pending" };
      queue.items = [...queue.items.filter((candidate) => candidate.technical_name !== payload.technical_name || candidate.status !== "pending"), item];
      staged.push(item);
    }
    await writeQueue(queue);
    return staged;
  });
}

export async function makeGaps(parameters?: GenesisLibraryParameter[]) {
  const library = parameters ?? await readGenesisLibrary();
  const completionMap = await loadTaxonomyMap();
  const assess = (row: GenesisLibraryParameter) => assessCompleteness(row, completionMap);
  const completionEnrich = (row: GenesisLibraryParameter) => {
    const result = assess(row);
    return { ...row, _catalogue: { source: "library", missing_fields: result.missing_fields, missing_only_fields: result.missing_only_fields, invalid_fields: result.invalid_fields, gaps: result.gaps, completeness: result.completeness } };
  };
  const categoryCounts = new Map<string, number>();
  for (const parameter of library) { const key = parameter.category?.trim(); if (key) categoryCounts.set(key, (categoryCounts.get(key) ?? 0) + 1); }
  const taxonomy = new Map<string, Set<string>>();
  const taxonomyFiles = [path.join(GENESIS_LIBRARY_DIR, "parameters.json"), path.join(GENESIS_DATA_ROOT, "reference", "base_parameters.json")];
  for (const file of taxonomyFiles) {
    try {
      const rows = JSON.parse(await fs.readFile(file, "utf8")) as GenesisLibraryParameter[];
      for (const row of rows) { const category = row.category?.trim(); if (!category) continue; const children = taxonomy.get(category) ?? new Set<string>(); if (row.sub_category?.trim()) children.add(row.sub_category.trim()); taxonomy.set(category, children); }
    } catch { /* optional taxonomy source */ }
  }
  const subCounts = new Map<string, number>();
  for (const row of library) if (row.category?.trim() && row.sub_category?.trim()) { const key = `${row.category}|||${row.sub_category}`; subCounts.set(key, (subCounts.get(key) ?? 0) + 1); }
  const sparse = [...taxonomy].flatMap(([category, children]) => {
    const nodes = [{ category, sub_category: null as string | null, count: categoryCounts.get(category) ?? 0 }];
    for (const child of children) nodes.push({ category, sub_category: child, count: subCounts.get(`${category}|||${child}`) ?? 0 });
    return nodes.filter((node) => node.count < SPARSE_CATEGORY_LIMIT).map((node) => ({ ...node, sparse_limit: SPARSE_CATEGORY_LIMIT }));
  });
  const incomplete = library.filter((row) => assess(row).missing_count > 0);
  const uncategorized = library.filter((row) => !row.category?.trim() || !row.sub_category?.trim());
  return {
    required_fields: ["technical_name", "name_ru", "description_en", "description_ru", "category", "ui_element", "default", "unit", "quantity_kind", "lyria_prompt_tags", "semantic_keywords", "domain"],
    conditional_required_fields: { by_ui_element: { Range: ["min_value", "max_value", "step"], Select: ["options"], Toggle: ["min_value", "max_value", "step"] }, sub_category: "required when category is present" },
    sparse_category_limit: SPARSE_CATEGORY_LIMIT,
    counts: {
      catalogue_records: library.length,
      incomplete_records: incomplete.length,
      incomplete_field_issues: incomplete.reduce((sum, row) => sum + assess(row).missing_count, 0),
      uncategorized_records: uncategorized.length,
      sparse_category_nodes: sparse.length,
    },
    count_semantics: {
      incomplete_records: "Unique published records with one or more missing or invalid applicable fields.",
      incomplete_field_issues: "Count of applicable missing/invalid field occurrences; one record may contribute multiple issues.",
      uncategorized_records: "Unique records missing category or sub_category.",
      sparse_category_nodes: "Taxonomy category/subcategory nodes with fewer than the configured record threshold.",
    },
    incomplete: incomplete.map(completionEnrich),
    uncategorized: uncategorized.map(completionEnrich),
    sparse_categories: sparse,
  };
}
