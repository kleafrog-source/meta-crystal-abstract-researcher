import { createHash, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { ACTION_SUPPORTED, AUTOMATION_SCENARIOS } from "./catalog";
import { validateScenarioDefinition } from "./planning";
import { validateUserScenarioDefinition } from "./scenario-editor";
import { AUTOMATION_SCENARIO_PACKAGE_FORMAT, type AutomationScenarioDefinition, type AutomationScenarioPackage } from "./contracts";
import type { AutomationActionId } from "./contracts";
import { applyScenarioExportPolicy } from "./scenario-export-policy";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const parseDefinition = (value: string) => JSON.parse(value) as AutomationScenarioDefinition;
const globalSeed = globalThis as typeof globalThis & { __amStageAutomationSeed?: Promise<void> };

export async function seedBuiltInScenarios() {
  if (!globalSeed.__amStageAutomationSeed) {
    globalSeed.__amStageAutomationSeed = seedBuiltInScenariosImpl().catch((error) => { globalSeed.__amStageAutomationSeed = undefined; throw error; });
  }
  return globalSeed.__amStageAutomationSeed;
}

async function seedBuiltInScenariosImpl() {
  for (const definition of AUTOMATION_SCENARIOS) {
    const issues = validateScenarioDefinition(definition);
    if (issues.length) throw new Error(`Invalid built-in scenario ${definition.id}: ${issues.join(" ")}`);
    const definitionHash = hash(definition);
    await db.$transaction(async (tx) => {
      const existing = await tx.automationScenario.findUnique({ where: { id: definition.id }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
      if (!existing) {
        const versionId = randomUUID();
        await tx.automationScenario.create({ data: { id: definition.id, origin: "builtin", title: definition.title, description: definition.description, currentVersionId: versionId, versions: { create: { id: versionId, version: definition.version, definitionJson: JSON.stringify(definition), definitionHash } } } });
        return;
      }
      if (existing.origin !== "builtin") throw new Error(`Scenario id collision: ${definition.id}`);
      if (existing.versions[0]?.definitionHash === definitionHash) return;
      const nextVersion = Math.max(existing.versions[0]?.version ?? 0, definition.version - 1) + 1;
      const nextDefinition = { ...definition, version: nextVersion };
      const versionId = randomUUID();
      await tx.automationScenarioVersion.create({ data: { id: versionId, scenarioId: definition.id, version: nextVersion, definitionJson: JSON.stringify(nextDefinition), definitionHash: hash(nextDefinition), sourceVersion: existing.versions[0]?.version ?? null } });
      await tx.automationScenario.update({ where: { id: definition.id }, data: { title: definition.title, description: definition.description, currentVersionId: versionId } });
    }, { timeout: 30_000 });
  }
  const userScenarios = await db.automationScenario.findMany({ where: { origin: "user", archivedAt: null }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  for (const scenario of userScenarios) {
    const current = scenario.versions[0];
    if (!current) continue;
    const source = parseDefinition(current.definitionJson);
    const updated = applyScenarioExportPolicy(source);
    if (JSON.stringify(source) === JSON.stringify(updated)) continue;
    const definition = { ...updated, id: scenario.id, version: current.version + 1 };
    const priorIssues = [...validateScenarioDefinition(source), ...validateUserScenarioDefinition(source)];
    const issues = [...validateScenarioDefinition(definition), ...validateUserScenarioDefinition(definition)];
    const introducedIssues = issues.filter((issue) => !priorIssues.includes(issue));
    if (introducedIssues.length) {
      console.warn(`[automation] skipped result export migration for ${scenario.id}; it would add validation errors: ${introducedIssues.join(" ")}`);
      continue;
    }
    const versionId = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.automationScenarioVersion.create({ data: { id: versionId, scenarioId: scenario.id, version: definition.version, definitionJson: JSON.stringify(definition), definitionHash: hash(definition), sourceVersion: current.version } });
      await tx.automationScenario.update({ where: { id: scenario.id }, data: { currentVersionId: versionId, title: definition.title, description: definition.description } });
    }, { timeout: 30_000 });
  }
  await db.automationExecutorLock.upsert({ where: { id: "application" }, create: { id: "application" }, update: {} });
}

export async function listAutomationScenarios(includeArchived = false) {
  await seedBuiltInScenarios();
  const scenarios = await db.automationScenario.findMany({ where: includeArchived ? {} : { archivedAt: null }, orderBy: [{ origin: "asc" }, { updatedAt: "desc" }], include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  return scenarios.map((scenario) => ({ id: scenario.id, origin: scenario.origin, title: scenario.title, description: scenario.description, version: scenario.versions[0]?.version ?? 0, archived: Boolean(scenario.archivedAt), definition: scenario.versions[0] ? parseDefinition(scenario.versions[0].definitionJson) : null }));
}

export async function getAutomationScenario(id: string, version?: number) {
  await seedBuiltInScenarios();
  const scenario = await db.automationScenario.findUnique({ where: { id }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!scenario || scenario.archivedAt) return null;
  const selected = version === undefined ? scenario.versions.find((item) => item.id === scenario.currentVersionId) ?? scenario.versions[0] : scenario.versions.find((item) => item.version === version);
  return selected ? { scenario, version: selected, definition: parseDefinition(selected.definitionJson) } : null;
}

export async function createUserScenario(input: { id?: string; title: string; description?: string; definition: AutomationScenarioDefinition; importOrigin?: string }) {
  const title = input.title.trim().slice(0, 160);
  if (!title) throw new Error("Scenario title is required.");
  const id = input.id?.trim() || `scenario-${randomUUID()}`;
  if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(id)) throw new Error("Scenario id contains unsupported characters.");
  const definition = { ...input.definition, id, version: 1, title };
  const issues = validateScenarioDefinition(definition);
  if (issues.length) throw new Error(issues.join(" "));
  const executableIssues = validateUserScenarioDefinition(definition);
  if (executableIssues.length) throw new Error(executableIssues.join(" "));
  const definitionHash = hash(definition), versionId = randomUUID();
  const existing = await db.automationScenario.findUnique({ where: { id } });
  if (existing) return { created: false, scenario: existing };
  const scenario = await db.automationScenario.create({ data: { id, origin: "user", title, description: input.description ?? definition.description, currentVersionId: versionId, versions: { create: { id: versionId, version: 1, definitionJson: JSON.stringify(definition), definitionHash } } } });
  return { created: true, scenario };
}

export class ScenarioPackageImportError extends Error {
  constructor(message: string, readonly code: "INVALID_PACKAGE" | "SCENARIO_ID_CONFLICT", readonly status: 409 | 422) {
    super(message);
    this.name = "ScenarioPackageImportError";
  }
}

type ScenarioImportMode = "single" | "multiple";
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const isFinitePointMap = (value: unknown) => isRecord(value) && Object.values(value).every((point) => isRecord(point) && typeof point.x === "number" && Number.isFinite(point.x) && typeof point.y === "number" && Number.isFinite(point.y));

function scenarioDefinitionShapeIssues(value: unknown): string[] {
  if (!isRecord(value)) return ["A scenario definition must be an object."];
  const definition = value;
  const issues: string[] = [];
  for (const key of ["id", "title", "description", "goal"] as const) if (typeof definition[key] !== "string" || !definition[key].trim()) issues.push(`Definition field '${key}' must be a non-empty string.`);
  if (typeof definition.id === "string" && !/^[a-zA-Z0-9_-]{1,100}$/u.test(definition.id)) issues.push("Scenario ID contains unsupported characters.");
  if (!Number.isInteger(definition.version) || Number(definition.version) < 1) issues.push("Definition version must be a positive integer.");
  if (!isStringArray(definition.acceptedInputs) || !isStringArray(definition.requiredResults) || !isStringArray(definition.optionalResults) || !isStringArray(definition.resultDestinations)) issues.push("Definition input and result lists must be string arrays.");
  if (!isRecord(definition.preparationPolicies) || !isRecord(definition.defaultSettings)) issues.push("Definition policies and defaults must be objects.");
  if (!Array.isArray(definition.stages) || definition.stages.length < 1 || definition.stages.length > 100) issues.push("A scenario must contain between 1 and 100 stages.");
  else for (const [index, rawStage] of definition.stages.entries()) {
    const stage = rawStage;
    if (!isRecord(stage)) { issues.push(`Stage ${index + 1} must be an object.`); continue; }
    for (const key of ["stageId", "actionId", "title", "role"] as const) if (typeof stage[key] !== "string" || !stage[key].trim()) issues.push(`Stage ${index + 1} field '${key}' must be a non-empty string.`);
    if (typeof stage.actionId === "string" && !ACTION_SUPPORTED.has(stage.actionId as AutomationActionId)) issues.push(`Stage ${String(stage.stageId ?? index + 1)} has no registered executor handler for ${stage.actionId}.`);
    if (!Array.isArray(stage.inputBindings) || stage.inputBindings.some((binding) => !isRecord(binding) || typeof binding.name !== "string" || typeof binding.from !== "string" || (binding.port !== undefined && typeof binding.port !== "string"))) issues.push(`Stage ${String(stage.stageId ?? index + 1)} has invalid input bindings.`);
    if (!Array.isArray(stage.outputDefinitions) || stage.outputDefinitions.some((output) => !isRecord(output) || typeof output.port !== "string" || typeof output.kind !== "string" || typeof output.required !== "boolean")) issues.push(`Stage ${String(stage.stageId ?? index + 1)} has invalid output definitions.`);
    if (!isRecord(stage.settings) || !isRecord(stage.settings.requested) || !isRecord(stage.settings.effective) || !["scenario_default", "automatic", "manual"].includes(String(stage.settings.origin))) issues.push(`Stage ${String(stage.stageId ?? index + 1)} has invalid settings.`);
    if (typeof stage.requiredForGoal !== "boolean" || !["fail_run", "continue"].includes(String(stage.failurePolicy)) || !isStringArray(stage.allowedFallbacks) || typeof stage.available !== "boolean") issues.push(`Stage ${String(stage.stageId ?? index + 1)} has invalid execution policies.`);
    if (stage.unavailableReason !== undefined && typeof stage.unavailableReason !== "string") issues.push(`Stage ${String(stage.stageId ?? index + 1)} has an invalid unavailableReason.`);
  }
  if (definition.editorLayout !== undefined) {
    const layout = definition.editorLayout;
    if (!isRecord(layout) || layout.schemaVersion !== 1 || !isFinitePointMap(layout.positions)) issues.push("Editor layout must use schema version 1 and finite x/y positions.");
  }
  return issues;
}

function validateScenarioPackage(value: unknown, mode: ScenarioImportMode): AutomationScenarioDefinition[] {
  if (!isRecord(value) || value.format !== AUTOMATION_SCENARIO_PACKAGE_FORMAT || value.schemaVersion !== 1 || !Array.isArray(value.scenarios)) {
    throw new ScenarioPackageImportError("Unsupported or malformed Automation scenario JSON package.", "INVALID_PACKAGE", 422);
  }
  const packageKeys = Object.keys(value);
  if (packageKeys.some((key) => !["format", "schemaVersion", "scenarios"].includes(key))) throw new ScenarioPackageImportError("The package contains fields outside the scenario-definition format.", "INVALID_PACKAGE", 422);
  const definitions = value.scenarios as unknown[];
  if (definitions.length < (mode === "single" ? 1 : 2) || (mode === "single" && definitions.length !== 1) || definitions.length > 100) {
    throw new ScenarioPackageImportError(mode === "single" ? "Single-scenario import requires exactly one definition." : "Multiple-scenario import requires 2 to 100 definitions.", "INVALID_PACKAGE", 422);
  }
  const ids = new Set<string>();
  for (const [index, definition] of definitions.entries()) {
    const issues = scenarioDefinitionShapeIssues(definition);
    if (!issues.length && isRecord(definition)) {
      if (ids.has(String(definition.id))) issues.push(`Duplicate scenario ID in package: ${String(definition.id)}.`);
      ids.add(String(definition.id));
      issues.push(...validateScenarioDefinition(definition as unknown as AutomationScenarioDefinition));
      issues.push(...validateUserScenarioDefinition(definition as unknown as AutomationScenarioDefinition));
    }
    if (issues.length) throw new ScenarioPackageImportError(`Scenario ${index + 1}: ${issues.join(" ")}`, "INVALID_PACKAGE", 422);
  }
  return definitions as AutomationScenarioDefinition[];
}

/**
 * Imports only current scenario definitions. The whole package is validated before one
 * transaction creates any user scenarios; collisions never overwrite built-ins or users.
 */
export async function importScenarioPackage(value: unknown, mode: ScenarioImportMode) {
  const sourceDefinitions = validateScenarioPackage(value, mode);
  await seedBuiltInScenarios();
  try {
    return await db.$transaction(async (tx) => {
      const ids = sourceDefinitions.map((definition) => definition.id);
      const conflicts = await tx.automationScenario.findMany({ where: { id: { in: ids } }, select: { id: true } });
      if (conflicts.length) throw new ScenarioPackageImportError(`Scenario ID conflict: ${conflicts.map((item) => item.id).join(", ")}. Nothing was imported.`, "SCENARIO_ID_CONFLICT", 409);
      const imported: string[] = [];
      for (const source of sourceDefinitions) {
        const definition = { ...source, version: 1 };
        const versionId = randomUUID();
        await tx.automationScenario.create({ data: {
          id: definition.id,
          origin: "user",
          title: definition.title,
          description: definition.description,
          currentVersionId: versionId,
          versions: { create: { id: versionId, version: 1, sourceVersion: source.version, definitionJson: JSON.stringify(definition), definitionHash: hash(definition) } },
        } });
        imported.push(definition.id);
      }
      return { imported };
    }, { timeout: 30_000 });
  } catch (error) {
    if (error instanceof ScenarioPackageImportError) throw error;
    if (isRecord(error) && error.code === "P2002") throw new ScenarioPackageImportError("A scenario ID was created concurrently. Nothing was imported; reload the list and retry.", "SCENARIO_ID_CONFLICT", 409);
    throw error;
  }
}

export async function saveScenarioVersion(input: { id: string; expectedVersion: number; definition: AutomationScenarioDefinition; title?: string }) {
  const scenario = await db.automationScenario.findUnique({ where: { id: input.id }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (!scenario || scenario.origin !== "user" || scenario.archivedAt) throw new Error("Only an active user scenario can be edited.");
  const current = scenario.versions[0];
  if (!current || current.version !== input.expectedVersion) throw new Error("SCENARIO_VERSION_CONFLICT");
  const title = (input.title ?? input.definition.title).trim().slice(0, 160);
  const definition = { ...input.definition, id: scenario.id, version: current.version + 1, title };
  const issues = validateScenarioDefinition(definition);
  if (issues.length) throw new Error(issues.join(" "));
  const executableIssues = validateUserScenarioDefinition(definition);
  if (executableIssues.length) throw new Error(executableIssues.join(" "));
  const definitionHash = hash(definition), versionId = randomUUID();
  await db.$transaction(async (tx) => {
    const changed = await tx.automationScenario.updateMany({ where: { id: scenario.id, currentVersionId: current.id }, data: { title, description: definition.description, currentVersionId: versionId } });
    if (!changed.count) throw new Error("SCENARIO_VERSION_CONFLICT");
    await tx.automationScenarioVersion.create({ data: { id: versionId, scenarioId: scenario.id, version: definition.version, definitionJson: JSON.stringify(definition), definitionHash, sourceVersion: current.version } });
  });
  return { scenarioId: scenario.id, version: definition.version, definition };
}

export async function archiveScenario(id: string) {
  const scenario = await db.automationScenario.findUnique({ where: { id } });
  if (!scenario || scenario.origin !== "user") throw new Error("Built-in scenarios cannot be archived.");
  return db.automationScenario.update({ where: { id }, data: { archivedAt: new Date() } });
}

export async function importLegacyAutomations(items: unknown[]) {
  const results: Array<{ id: string; status: "imported" | "exists" | "incompatible"; reason?: string }> = [];
  for (const [index, raw] of items.entries()) {
    if (!raw || typeof raw !== "object") { results.push({ id: `legacy-item-${index + 1}`, status: "incompatible", reason: "The stored entry is not an object." }); continue; }
    const item = raw as { id?: unknown; name?: unknown; steps?: unknown; updatedAt?: unknown };
    const legacyId = typeof item.id === "string" && item.id.trim() ? item.id : `legacy-item-${index + 1}`;
    if (typeof item.id !== "string" || typeof item.name !== "string" || !Array.isArray(item.steps)) { results.push({ id: legacyId, status: "incompatible", reason: "Expected id, name and a steps array; source entry was left untouched." }); continue; }
    const existing = await db.automationScenario.findUnique({ where: { id: item.id } });
    if (existing) { results.push({ id: item.id, status: "exists" }); continue; }
    const supportedSteps = item.steps.filter((step): step is AutomationActionId => typeof step === "string" && ["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.server"].includes(step));
    const unsupportedSteps = item.steps.filter((step) => typeof step !== "string" || !["text.qwen.resolved", "text.gemma.awtd", "text.gemma.resolved", "audio.clap.resolved", "spec.siglip.resolved", "audio.gemma.awtd", "audio.gemma.resolved", "stage2.server"].includes(step));
    if (!supportedSteps.length && item.steps.length) { results.push({ id: item.id, status: "incompatible", reason: `No legacy action IDs can be mapped (${unsupportedSteps.map(String).join(", ")}). Source entry was left untouched.` }); continue; }
    if (unsupportedSteps.length) { results.push({ id: item.id, status: "incompatible", reason: `This chain contains unsupported actions (${unsupportedSteps.map(String).join(", ")}); the full chain was not partially imported. Source entry was left untouched.` }); continue; }
    const stages = supportedSteps.map((actionId, index) => ({
      stageId: `${item.id}:${String(index + 1).padStart(2, "0")}:${actionId.replaceAll(".", "-")}`,
      actionId, title: actionId, role: actionId.split(".")[0], inputBindings: index ? [{ name: "previousStage", from: `stage:${item.id}:${String(index).padStart(2, "0")}:${supportedSteps[index - 1].replaceAll(".", "-")}`, port: "order" }] : [],
      outputDefinitions: [{ port: "result", kind: "parameter-bank", required: true }], settings: { requested: {}, effective: {}, origin: "scenario_default" as const }, requiredForGoal: true, failurePolicy: "fail_run" as const, allowedFallbacks: [], available: true,
    }));
    const definition: AutomationScenarioDefinition = { id: item.id, version: 1, title: item.name.trim().slice(0, 160) || "Imported automation", description: "Imported from the previous browser automation library.", goal: "legacy_custom", acceptedInputs: ["audio_only", "brief_only", "audio_and_brief", "empty"], preparationPolicies: { importedFrom: "localStorage" }, stages, defaultSettings: {}, requiredResults: stages.flatMap((stage) => stage.outputDefinitions.map((output) => output.kind)), optionalResults: [], resultDestinations: ["automation-history", "tri-modal-stage"] };
    try { await createUserScenario({ id: item.id, title: definition.title, definition, importOrigin: "am-stage-automation-library-v1" }); results.push({ id: item.id, status: "imported" }); }
    catch (error) { results.push({ id: item.id, status: "incompatible", reason: error instanceof Error ? error.message : String(error) }); }
  }
  return results;
}
