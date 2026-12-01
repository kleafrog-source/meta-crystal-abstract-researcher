import type { AutomationScenarioDefinition, AutomationStageDefinition } from "./contracts";
import { portsForStage } from "./typed-graph";
import actionMetadata from "./am2-nodeflow-action-metadata.json";

export const SCENARIO_OVERVIEW_FORMAT = "automation-scenarios-overview" as const;
export const SCENARIO_CATALOG_FORMAT = "automation-scenarios-catalog" as const;

const SCENARIO_FIELDS = new Set([
  "id", "version", "title", "description", "goal", "acceptedInputs", "preparationPolicies", "stages",
  "defaultSettings", "requiredResults", "optionalResults", "resultDestinations", "sourceLegacyPresetId", "editorLayout",
]);
const STAGE_FIELDS = new Set([
  "stageId", "actionId", "title", "role", "inputBindings", "outputDefinitions", "settings", "requiredForGoal",
  "failurePolicy", "allowedFallbacks", "available", "unavailableReason",
]);
const BINDING_FIELDS = new Set(["name", "from", "port"]);
const OUTPUT_FIELDS = new Set(["port", "kind", "required"]);
const SECRET_KEY = /(?:secret|password|passwd|token|api[_-]?key|credential|authorization)/i;
const POLICY_FIELDS = ["requiredForGoal", "failurePolicy", "allowedFallbacks"] as const;

/**
 * Overview empty-container rules: keep all definition arrays (including empty
 * inputs/ports/results) and effective settings, because they describe the
 * contract. Omit only empty defaultSettings, extensions, stageDefaults,
 * executionPolicy, and orderDependencies; omit requestedDiff when equal. Values
 * such as false, 0, and "" are retained by presence checks, never truthiness.
 */

export type ScenarioCatalogRow = {
  id: string;
  title: string;
  definition: AutomationScenarioDefinition | null;
};

type ExportWarningCollector = { warnings: Set<string> };
type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function sanitize(value: unknown, path: string, collector: ExportWarningCollector): unknown {
  if (Array.isArray(value)) return value.map((item, index) => sanitize(item, `${path}[${index}]`, collector));
  if (!isRecord(value)) return value;
  const result: JsonRecord = {};
  for (const [key, item] of Object.entries(value)) {
    const itemPath = path ? `${path}.${key}` : key;
    if (SECRET_KEY.test(key)) {
      collector.warnings.add(`Omitted credential-like field: ${itemPath}`);
      continue;
    }
    result[key] = sanitize(item, itemPath, collector);
  }
  return result;
}

function extensionsOf(value: JsonRecord, known: Set<string>, path: string, collector: ExportWarningCollector): JsonRecord | undefined {
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !known.has(key)));
  if (!Object.keys(extra).length) return undefined;
  return sanitize(extra, path, collector) as JsonRecord;
}

function remapReference(value: unknown, refs: Map<string, string>): unknown {
  if (typeof value === "string") {
    if (refs.has(value)) return refs.get(value);
    if (value.startsWith("stage:")) {
      const local = refs.get(value.slice("stage:".length));
      if (local) return local;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => remapReference(item, refs));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapReference(item, refs)]));
  return value;
}

function metadataInputPorts(actionId: string): Array<{ id: string; kind: string; required: boolean; multiple?: boolean; accepts?: string[] }> | null {
  const metadata = (actionMetadata as Array<{ actionId: string; inputs?: Array<{ name: string; kind: string; required: boolean; multiple?: boolean; accepts?: string[] }> }>).find((item) => item.actionId === actionId);
  return metadata?.inputs?.map((input) => ({ id: input.name, kind: input.kind, required: input.required, ...(input.multiple ? { multiple: true } : {}), ...(input.accepts?.length ? { accepts: [...input.accepts] } : {}) })) ?? null;
}

function repeatedStageDefaults(stages: AutomationStageDefinition[]): JsonRecord {
  if (stages.length < 2) return {};
  const defaults: JsonRecord = {};
  for (const field of POLICY_FIELDS) {
    if (!stages.every((stage) => Object.prototype.hasOwnProperty.call(stage, field))) continue;
    const first = (stages[0] as unknown as JsonRecord)[field];
    if (stages.every((stage) => stableJson((stage as unknown as JsonRecord)[field]) === stableJson(first))) defaults[field] = first;
  }
  return defaults;
}

function settingDiff(requested: JsonRecord, effective: JsonRecord, path: string, collector: ExportWarningCollector) {
  const keys = [...new Set([...Object.keys(requested), ...Object.keys(effective)])].sort();
  const diff = keys.flatMap((key) => {
    const requestedPresent = Object.prototype.hasOwnProperty.call(requested, key);
    const effectivePresent = Object.prototype.hasOwnProperty.call(effective, key);
    if (SECRET_KEY.test(key)) {
      collector.warnings.add(`Omitted credential-like field: ${path}.${key}`);
      return [];
    }
    if (requestedPresent === effectivePresent && (!requestedPresent || stableJson(requested[key]) === stableJson(effective[key]))) return [];
    return [{
      key,
      requested: requestedPresent ? { present: true, value: sanitize(requested[key], `${path}.requested.${key}`, collector) } : { present: false },
      effective: effectivePresent ? { present: true, value: sanitize(effective[key], `${path}.effective.${key}`, collector) } : { present: false },
    }];
  });
  return diff.length ? diff : undefined;
}

function localRefs(stages: AutomationStageDefinition[]) {
  const refs = new Map<string, string>();
  stages.forEach((stage, index) => {
    if (refs.has(stage.stageId)) return;
    refs.set(stage.stageId, `s${index + 1}`);
  });
  return refs;
}

function scenarioOverview(definition: AutomationScenarioDefinition, collector: ExportWarningCollector) {
  const stages = definition.stages;
  const refs = localRefs(stages);
  const seenStageIds = new Set<string>();
  for (const stage of stages) {
    if (seenStageIds.has(stage.stageId)) collector.warnings.add(`Duplicate stageId in ${definition.id}: ${stage.stageId}; references map to its first occurrence.`);
    seenStageIds.add(stage.stageId);
  }
  const stageDefaults = repeatedStageDefaults(stages);
  const orderDependencies: Array<{ from: string; to: string; extensions?: JsonRecord }> = [];
  const scenarioKnown = Object.fromEntries(Object.entries(definition as unknown as JsonRecord).filter(([key]) => SCENARIO_FIELDS.has(key) && !["editorLayout", "stages", "defaultSettings"].includes(key)));
  const scenarioExtensions = extensionsOf(definition as unknown as JsonRecord, SCENARIO_FIELDS, `scenarios.${definition.id}.extensions`, collector);

  const exportedStages = stages.map((stage, index) => {
    const stageRecord = stage as unknown as JsonRecord;
    const stageRef = refs.get(stage.stageId) ?? `s${index + 1}`;
    const bindings = Array.isArray(stage.inputBindings) ? stage.inputBindings : [];
    const inputs = bindings.filter((binding) => binding.port !== "order").map((binding, bindingIndex) => {
      const source = remapReference(binding.from, refs);
      const item: JsonRecord = { name: binding.name, from: source };
      if (binding.port !== undefined) item.port = binding.port;
      const extra = extensionsOf(binding as unknown as JsonRecord, BINDING_FIELDS, `scenarios.${definition.id}.stages.${stageRef}.inputs[${bindingIndex}].extensions`, collector);
      if (extra) item.extensions = remapReference(extra, refs);
      return remapReference(item, refs);
    });
    bindings.filter((binding) => binding.port === "order").forEach((binding) => {
      const dependency: { from: string; to: string; extensions?: JsonRecord } = { from: String(remapReference(binding.from, refs)), to: stageRef };
      const extra = extensionsOf(binding as unknown as JsonRecord, BINDING_FIELDS, `scenarios.${definition.id}.orderDependencies.extensions`, collector);
      if (extra) dependency.extensions = remapReference(extra, refs) as JsonRecord;
      orderDependencies.push(dependency);
    });

    const requested = isRecord(stage.settings?.requested) ? stage.settings.requested : {};
    const effective = isRecord(stage.settings?.effective) ? stage.settings.effective : {};
    const settings = sanitize(effective, `scenarios.${definition.id}.stages.${stageRef}.settings`, collector) as JsonRecord;
    const diff = settingDiff(requested, effective, `scenarios.${definition.id}.stages.${stageRef}`, collector);
    const settingsExtensions = extensionsOf(stage.settings as unknown as JsonRecord, new Set(["requested", "effective", "origin"]), `scenarios.${definition.id}.stages.${stageRef}.settings.extensions`, collector);
    const portSpec = portsForStage(stage, stages);
    const registeredInputs = portSpec?.inputs ?? metadataInputPorts(stage.actionId);
    if (!registeredInputs) collector.warnings.add(`Input port contract unavailable for ${definition.id}/${stage.actionId}; bound inputs are still preserved.`);
    const inferredInputs = registeredInputs ?? bindings.filter((binding) => binding.port !== "order").map((binding) => {
      const sourceId = binding.from.startsWith("stage:") ? binding.from.slice("stage:".length) : binding.from;
      const source = stages.find((candidate) => candidate.stageId === sourceId);
      const output = source?.outputDefinitions.find((candidate) => candidate.port === binding.port) ?? source?.outputDefinitions[0];
      return { id: binding.name, kind: output?.kind ?? "unknown", required: null as null };
    });
    const inputPorts = inferredInputs.map((port) => ({
      name: "id" in port ? port.id : port.name,
      kind: port.kind,
      required: port.required,
      ...(port.multiple ? { multiple: true } : {}),
      ...(port.accepts?.length ? { accepts: [...port.accepts] } : {}),
    }));
    const outputPorts = (stage.outputDefinitions ?? []).map((output, outputIndex) => {
      const item: JsonRecord = { port: output.port, kind: output.kind, required: output.required };
      const extra = extensionsOf(output as unknown as JsonRecord, OUTPUT_FIELDS, `scenarios.${definition.id}.stages.${stageRef}.outputPorts[${outputIndex}].extensions`, collector);
      if (extra) item.extensions = extra;
      return item;
    });
    const policy: JsonRecord = {};
    for (const field of POLICY_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(stageRecord, field)) continue;
      if (Object.prototype.hasOwnProperty.call(stageDefaults, field) && stableJson(stageRecord[field]) === stableJson(stageDefaults[field])) continue;
      policy[field] = sanitize(stageRecord[field], `scenarios.${definition.id}.stages.${stageRef}.executionPolicy.${field}`, collector);
    }
    const stageExtensions = extensionsOf(stageRecord, STAGE_FIELDS, `scenarios.${definition.id}.stages.${stageRef}.extensions`, collector);
    const combinedExtensions = { ...(stageExtensions ?? {}), ...(settingsExtensions ? { settings: settingsExtensions } : {}) };
    const exported: JsonRecord = {
      ref: stageRef,
      actionId: stage.actionId,
      ...(stage.title !== stage.actionId ? { title: stage.title } : {}),
      role: stage.role,
      inputs,
      inputPorts,
      outputPorts,
      settings,
      origin: stage.settings?.origin,
      ...(diff ? { requestedDiff: diff } : {}),
      ...(Object.keys(policy).length ? { executionPolicy: policy } : {}),
      available: stage.available,
      ...(stage.unavailableReason ? { unavailableReason: sanitize(stage.unavailableReason, `scenarios.${definition.id}.stages.${stageRef}.unavailableReason`, collector) } : {}),
      ...(Object.keys(combinedExtensions).length ? { extensions: remapReference(combinedExtensions, refs) } : {}),
    };
    return exported;
  });

  const defaultSettings = isRecord(definition.defaultSettings) ? definition.defaultSettings : {};
  const output: JsonRecord = {
    ...remapReference(sanitize(scenarioKnown, `scenarios.${definition.id}`, collector), refs) as JsonRecord,
    stages: exportedStages,
    ...(Object.keys(stageDefaults).length ? { stageDefaults: sanitize(stageDefaults, `scenarios.${definition.id}.stageDefaults`, collector) } : {}),
    ...(orderDependencies.length ? { orderDependencies } : {}),
    ...(Object.keys(defaultSettings).length ? { defaultSettings: sanitize(defaultSettings, `scenarios.${definition.id}.defaultSettings`, collector) } : {}),
    ...(scenarioExtensions ? { extensions: remapReference(scenarioExtensions, refs) } : {}),
  };
  if (!orderDependencies.length) delete output.orderDependencies;
  return output;
}

export function buildScenarioOverviewPackage(definitions: AutomationScenarioDefinition[]) {
  const collector: ExportWarningCollector = { warnings: new Set() };
  const scenarios = definitions.map((definition) => scenarioOverview(definition, collector));
  return {
    format: SCENARIO_OVERVIEW_FORMAT,
    formatVersion: 1 as const,
    scenarioCount: scenarios.length,
    scenarios,
    ...(collector.warnings.size ? { exportWarnings: [...collector.warnings].sort() } : {}),
  };
}

export function buildScenarioCatalogPackage(rows: ScenarioCatalogRow[]) {
  const scenarios = rows.map((row) => ({
    id: row.id,
    title: row.definition?.title ?? row.title,
    steps: row.definition?.stages.map((stage) => stage.actionId) ?? [],
  }));
  return { format: SCENARIO_CATALOG_FORMAT, formatVersion: 1 as const, scenarioCount: scenarios.length, scenarios };
}

export function stringifyScenarioCatalogPackage(rows: ScenarioCatalogRow[]) {
  const pkg = buildScenarioCatalogPackage(rows);
  return `{"format":${JSON.stringify(pkg.format)},"formatVersion":${pkg.formatVersion},"scenarioCount":${pkg.scenarioCount},"scenarios":[\n${pkg.scenarios.map((scenario) => JSON.stringify(scenario)).join(",\n")}\n]}`;
}
